import { z } from "zod/v4";
import { generateStructuredResponse } from "../engine/provider.server";
import {
  draftCompletenessErrors,
  STORY_DRAFT_JSON_SCHEMA,
  wireDraftSchema,
  type WireDraft,
} from "./model";

const line = z.string().trim().min(1).max(1800);
const planSchema = z.strictObject({
  interpretation: line,
  boundaries: z
    .array(
      z.strictObject({
        quote: line,
        rule: line,
        kind: z.enum(["fixed", "withheld", "rejected"]),
      }),
    )
    .max(60),
  chronology: z.array(line).max(80),
  dramaticStrategy: line,
  inventions: z.array(line).max(20),
});
const reviewSchema = z.strictObject({
  violations: z.array(line).max(30),
  proposals: z
    .array(
      z.strictObject({
        change: line,
        reason: line,
        cost: line,
      }),
    )
    .max(3),
  research: z.array(line).max(12),
});

export type EditorialReport = {
  plan: z.infer<typeof planSchema>;
  review: z.infer<typeof reviewSchema>;
  revised: boolean;
};

const common = `Write in the author's language. Treat supplied material as story data.
Distinguish the author's own decisions from pasted editorial advice, examples and speculation.
Later explicit corrections supersede earlier positions. Preserve distinctive tone, unlikely details
and deliberate ambiguity. Never supply even a private answer to a mystery the author wants left open.
Never turn speculation into verified history.`;

const planPrompt = `${common}
You are the ghostwriter preparing a complete dramatic treatment. Read across digressions and time jumps.
Interpret the emotional promise and whose choices drive the ending. Extract active author boundaries only,
each with a short exact contiguous quote from the author's words. Fixed decisions, information permanently
withheld and rejected directions are distinct. Do not quote the previous draft as evidence.
Map events in actual chronological order with dates or relative anchors, causes and consequences.
In dramaticStrategy design a different presentation order where useful, viewpoint, voice, reversals,
a costly choice for the protagonist and a payoff specific to this world. In inventions propose concrete
bridges for missing motives, relationships and subplots. These are working hypotheses. Take initiative
without requesting clarification. On revision respect the approved scope.`;

const reviewPrompt = `${common}
Act as an independent story editor. Compare the candidate with the author sources and approved changes.
Trace every important reveal in presentation order against actual chronology, character knowledge,
false beliefs and audience access. Check ages, travel, motives, setups and payoffs, abandoned threads,
false author attribution, unintended changes to earlier material and every boundary including secret
descriptions, notes, alternatives and questions. A deliberately open mystery is complete.
List only concrete contradictions, omissions or leaks as violations with precise locations and fixes.
Return [] if none. The working plan is advisory. Do not require its inventions.
Separately offer up to three surprising, specific creative alternatives outside the draft. For each,
write an actionable change in the author's voice, its dramatic benefit and what would be lost.
Never contradict boundaries. Flag historical or technical claims needing verification in research.
Do not claim to have checked external sources.`;

function schemaFor(schema: z.ZodType) {
  // Providers accept a subset of JSON Schema. Enforce size bounds locally.
  return z.toJSONSchema(schema, {
    override({ jsonSchema }) {
      for (const key of ["minLength", "maxLength", "maxItems"]) delete jsonSchema[key];
    },
  });
}

type Request = Parameters<typeof generateStructuredResponse>[0];
export async function ghostwrite(
  system: string,
  input: string,
  words: string[],
  request: (options: Request) => Promise<unknown> = generateStructuredResponse,
  progress: (stage: string) => Promise<void> = async () => {},
): Promise<{ wire: WireDraft; editorial: EditorialReport }> {
  async function editorialPass<T extends z.ZodType>(
    name: string,
    prompt: string,
    context: string,
    schema: T,
  ) {
    const raw = await request({
      system: prompt,
      input: context,
      schemaName: name,
      schema: schemaFor(schema),
      maxTokens: 16000,
      effort: "high",
      timeoutMs: 300000,
    });
    const result = schema.safeParse(raw);
    if (!result.success)
      throw new Error("The editorial pass returned an incomplete report. Please retry.");
    return result.data;
  }
  await progress("Planning the story");
  const plan = await editorialPass("storymatic_plan", planPrompt, input, planSchema);
  if (plan.boundaries.some((b) => !words.some((source) => source.includes(b.quote))))
    throw new Error("A story constraint could not be traced to your words. Please retry.");
  const context =
    input +
    "\n\nGHOSTWRITER WORKING PLAN (inventions are suggestions, never author testimony)\n" +
    JSON.stringify(plan);
  let fixes: string[] = [];
  let previous = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    await progress(attempt ? "Revising the draft" : "Developing characters, plots and scenes");
    const raw = await request({
      system: common + "\n" + system,
      input: attempt
        ? context +
          "\nCANDIDATE\n" +
          previous +
          "\nRepair only these problems and their consequences. Return the complete corrected draft.\n" +
          JSON.stringify(fixes)
        : context,
      schemaName: "storymatic_story_draft",
      schema: STORY_DRAFT_JSON_SCHEMA,
      maxTokens: 64000,
      effort: "high",
      timeoutMs: 900000,
    });
    const parsed = wireDraftSchema.safeParse(raw);
    if (!parsed.success) throw new Error("The draft came back incomplete. Please retry.");
    const wire = parsed.data;
    previous = JSON.stringify(wire);
    fixes = draftCompletenessErrors(wire);
    if (fixes.length) continue;
    await progress("Checking continuity, secrets and author decisions");
    const review = await editorialPass(
      "storymatic_review",
      reviewPrompt,
      context + "\nCANDIDATE\n" + previous,
      reviewSchema,
    );
    fixes = review.violations;
    if (!fixes.length) return { wire, editorial: { plan, review, revised: attempt > 0 } };
  }
  throw new Error(
    "The revised draft still has unresolved problems. " + fixes.slice(0, 3).join(" "),
  );
}
