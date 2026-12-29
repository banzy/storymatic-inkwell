import { address, affected, targets } from "./work";
import { randomUUID } from "node:crypto";
import { activeModel, generateStructuredResponse } from "../engine/provider.server";
import { IMPACT_JSON_SCHEMA, impactSchema, type ChangeProposal } from "./change";
import { DraftConflict, type DraftStore } from "./store.server";

export const IMPACT_PROMPT = `You are Storymatic. The author has a complete draft of their story and now wants to change
something fundamental (a motive, an identity, the ending, a relationship, the structure). The change is the
author's decision and is final; never argue with it or soften it.

For each impact include placeAfter. For adding or moving a scene or structure unit, use the stable id of the entry it follows, ^ for the beginning, or empty string for end. For all other impacts use empty string. Mark pure reorder as move. A moved scene retains its unit; to change unit include a rework and list dependent updates.
Trace dependencies via links, participants, plot threads, awareness and reveal ids. Include every reference affected by a rename. List the consequences so the author can approve them before anything is rebuilt:
- impacts: only elements that must be reworked, removed or added because of the change. Do NOT list elements
  that still hold. Keep the list as short as honesty allows; do not rewrite things that merely could be better.
- section is one of: Premise, Ending, Themes, Characters, Relationships, World, Plots, Secrets, Structure, Scenes.
- label is the exact title of the element in the draft (a character's name, a plot or secret title, a unit title).
  For a scene use "<unit title> · <scene title>". For "add", use the title the new element should have.
- why: one plain sentence saying what breaks or what is needed. Mention secrets, who-knows-what and reveal timing
  where the change touches them.
- summary: two or three sentences on what the change does to the story as a whole.
- keeps: one or two sentences naming the most important things that stay exactly as they are.
Write in the language of the draft.`;

export const LEARN_PROMPT = `You are Storymatic. The author has a complete draft of their story, and some scenes have now
been written as real pages. Written pages are more detailed than the draft, and they show who the characters
really are through what they do and say. Your job is to say what the draft should learn from them.

Report, as impacts:
- rework: an element of the draft that the written pages refine or contradict in a way that reads as
  deliberate growth (a character who keeps behaving a certain way, a relationship that has turned, a plot that
  has moved). why = what the pages show, with a short concrete example from them.
- add: something the pages establish that the draft lacks (a new person who matters, a new thread, a secret).
- remove: only if the pages clearly make an element impossible.
- diverges: a single moment that goes against the draft and could be either growth or a mistake in the text.
  why = what the draft says, what the page does, and the question to ask the author.
Do not report style, prose quality or tiny details. Do not report anything the pages simply confirm.
section is one of: Premise, Ending, Themes, Characters, Relationships, World, Plots, Secrets, Structure, Scenes.
label is the exact title of the element in the draft (a character's name, a plot or secret title, a unit title);
for "add", the title the new element should have.
summary: two or three sentences on what the written pages teach about the story.
keeps: one or two sentences on what the pages confirm.
Write in the language of the draft.`;

/** Upper bound on written pages read in one learning pass. */
export const MAX_WRITTEN_CHARACTERS = 600_000;

export type ImpactGenerator = (system: string, input: string) => Promise<unknown>;

export const generateImpact: ImpactGenerator = (system, input) =>
  generateStructuredResponse({
    system,
    input,
    schemaName: "storymatic_change_impact",
    schema: IMPACT_JSON_SCHEMA,
    maxTokens: 16000,
    effort: "medium",
    timeoutMs: 5 * 60 * 1000,
  });

export class ChangePlanner {
  constructor(
    readonly store: DraftStore,
    readonly generate: ImpactGenerator = generateImpact,
  ) {}

  /** Analyses a requested change against the latest complete draft. Nothing is rebuilt yet. */
  async propose(projectId: string, text: string): Promise<ChangeProposal> {
    await this.store.project(projectId);
    const latest = await this.store.latestComplete(projectId);
    if (!latest?.draft) throw new DraftConflict("Build a draft first, then you can change it.");
    const raw = await this.generate(
      IMPACT_PROMPT,
      `THE CHANGE THE AUTHOR WANTS:\n${text}\n\nCURRENT DRAFT (version ${latest.version}):\n${JSON.stringify(latest.draft.work ?? { ...latest.draft, editorial: undefined })}`,
    );
    const parsed = impactSchema.safeParse(raw);
    if (!parsed.success)
      throw new Error("The analysis came back incomplete. Nothing changed; try again.");
    const proposal: ChangeProposal = {
      id: randomUUID(),
      projectId,
      text,
      status: "proposed",
      basedOnVersion: latest.version,
      model: activeModel(),
      createdAt: new Date().toISOString(),
      impact: parsed.data,
    };
    if (latest.draft.work) {
      const ids = targets(latest.draft.work, proposal);
      if (ids.length)
        proposal.dependencies = affected(latest.draft.work, ids)
          .filter((e) => !ids.includes(e.id))
          .map((e) => address(e).label);
    }
    await this.store.saveChange(proposal);
    return proposal;
  }

  /** Reads the written scenes and proposes what the draft should learn. Nothing is rebuilt yet. */
  async learn(projectId: string): Promise<ChangeProposal> {
    await this.store.project(projectId);
    const latest = await this.store.latestComplete(projectId);
    if (!latest?.draft)
      throw new DraftConflict("Build a draft first, then it can learn from pages.");
    const scenes = await this.store.writtenScenes(projectId);
    const characters = scenes.reduce((sum, scene) => sum + scene.text.length, 0);
    if (!characters)
      throw new DraftConflict(
        "Nothing is written in Manuscript yet, so there is nothing to learn.",
      );
    if (characters > MAX_WRITTEN_CHARACTERS)
      throw new DraftConflict("The written pages are longer than one learning pass can read yet.");
    const pages = scenes
      .map((scene) => `--- ${scene.chapter} · ${scene.title} ---\n${scene.text}`)
      .join("\n\n");
    const raw = await this.generate(
      LEARN_PROMPT,
      `CURRENT DRAFT (version ${latest.version}):\n${JSON.stringify(latest.draft.work ?? { ...latest.draft, editorial: undefined })}\n\nWRITTEN SCENES (all of them, in order):\n${pages}`,
    );
    const parsed = impactSchema.safeParse(raw);
    if (!parsed.success)
      throw new Error("The reading came back incomplete. Nothing changed; try again.");
    const proposal: ChangeProposal = {
      id: randomUUID(),
      projectId,
      kind: "learned",
      text: `Read ${scenes.length} written ${scenes.length === 1 ? "scene" : "scenes"} (${characters.toLocaleString("en")} characters, all of them) from Manuscript.`,
      status: "proposed",
      basedOnVersion: latest.version,
      model: activeModel(),
      createdAt: new Date().toISOString(),
      impact: parsed.data,
    };
    await this.store.saveChange(proposal);
    return proposal;
  }

  async discard(projectId: string, id: string) {
    const change = await this.store.getChange(projectId, id);
    if (!change) throw new Error("Change not found.");
    await this.store.settleChange(id, "discarded");
  }
}
