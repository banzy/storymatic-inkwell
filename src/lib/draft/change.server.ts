import { randomUUID } from "node:crypto";
import { activeModel, generateStructuredResponse } from "../engine/provider.server";
import { IMPACT_JSON_SCHEMA, impactSchema, type ChangeProposal } from "./change";
import { DraftConflict, type DraftStore } from "./store.server";

export const IMPACT_PROMPT = `You are Storymatic. The author has a complete draft of their story and now wants to change
something fundamental (a motive, an identity, the ending, a relationship, the structure). The change is the
author's decision and is final; never argue with it or soften it.

List the consequences so the author can approve them before anything is rebuilt:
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
      `THE CHANGE THE AUTHOR WANTS:\n${text}\n\nCURRENT DRAFT (version ${latest.version}):\n${JSON.stringify(latest.draft)}`,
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
    await this.store.saveChange(proposal);
    return proposal;
  }

  async discard(projectId: string, id: string) {
    const change = await this.store.getChange(projectId, id);
    if (!change) throw new Error("Change not found.");
    await this.store.settleChange(id, "discarded");
  }
}
