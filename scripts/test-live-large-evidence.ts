/** Live multi-batch evidence check on a synthetic 41-entry finding. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import { buildDraftInput, DRAFT_PROMPT, guardWorkAttribution } from "../src/lib/draft/build.server";
import { ghostwrite } from "../src/lib/draft/ghostwriter.server";
import { workErrors, workSchema } from "../src/lib/draft/work";

const base = process.env["STORYMATIC_GROUP_BASE"] ?? ".worker-multicite.local";
const previous = process.env["STORYMATIC_FOLLOWUP_EVAL_DIR"] ?? ".finding-followup-live.local";
const dir = process.env["STORYMATIC_LARGE_EVIDENCE_DIR"] ?? ".large-evidence-live.local";
const saved = JSON.parse(await readFile(`${previous}/result.json`, "utf8"));
const work = workSchema.parse(saved.wire);
const source = await readFile(`${base}/input.txt`, "utf8");
const sources = [
  { id: "synthetic", createdAt: "2026", text: source, attribution: "author" as const },
];
const input = buildDraftInput(sources, "novel", null);
const template = work.scenes.at(-1)!;
for (let index = 1; index <= 41; index++) {
  const number = String(index).padStart(2, "0");
  work.scenes.push({
    ...template,
    id: `t${number}`,
    title: `Synthetic interval ${number}`,
    links: [],
    summary: `The signal stayed steady during interval ${number}.`,
    turn: "The interval ends with the signal still steady.",
    chronology: 100 + index,
    awareness: [],
  });
}
guardWorkAttribution(work, sources);
const errors = workErrors(work);
if (errors.length) throw Error(`Synthetic fixture is invalid: ${errors.join("; ")}`);
await mkdir(dir, { recursive: true, mode: 0o700 });
const finding = "t01 through t41: verify that the signal stayed steady in every numbered interval.";
const assessment = ["agency", "causality", "pacing", "voice", "payoff"].map((dimension) => ({
  dimension,
  finding: "Synthetic case",
  evidence: "Synthetic case",
}));
let draftCalls = 0,
  reviewCalls = 0,
  liveCalls = 0;
let retainedForRevision = false;
let result: Awaited<ReturnType<typeof ghostwrite>> | undefined;
try {
  result = await ghostwrite(
    DRAFT_PROMPT,
    input,
    [source],
    async (options) => {
      if (options.schemaName === "storymatic_plan") return saved.editorial.plan;
      if (options.schemaName === "storymatic_story_draft") {
        if (++draftCalls === 1) return work;
        retainedForRevision = options.input.includes(JSON.stringify(finding));
        throw Error("Synthetic case stopped before another revision");
      }
      if (options.schemaName === "storymatic_review") {
        reviewCalls++;
        if ((options.schema.properties as Record<string, unknown>).findingChecks)
          throw Error("Oversize finding unexpectedly entered the ordinary review.");
        return {
          violations: [],
          proposals: [],
          research: [],
          assessment,
          nextPass: "Check the finding.",
        };
      }
      if (options.schemaName !== "storymatic_evidence_recheck")
        throw Error(`Unexpected ${options.schemaName}`);
      liveCalls++;
      console.log(`Live evidence batch ${liveCalls} with ${activeModel()}`);
      const response = await generateStructuredResponse(options);
      await writeFile(`${dir}/batch-${liveCalls}.json`, JSON.stringify(response, null, 2), {
        mode: 0o600,
      });
      return response;
    },
    async (stage) => console.log(stage),
    undefined,
    [],
    [],
    undefined,
    undefined,
    [finding],
    (candidate) => guardWorkAttribution(candidate, sources),
  );
} catch (error) {
  if (
    !(error instanceof Error) ||
    error.message !== "Synthetic case stopped before another revision"
  )
    throw error;
}
const check = result?.editorial.findingChecks?.find((item) => item.finding === finding);
const report = {
  model: activeModel(),
  source: "synthetic 41-entry fixture; ordinary draft and review simulated; evidence batches live",
  liveCalls,
  reviewCalls,
  draftCalls,
  retainedForRevision,
  check,
  remaining: result?.editorial.review.violations,
  manuscriptUnchanged: result ? JSON.stringify(result.wire) === JSON.stringify(work) : undefined,
};
await writeFile(`${dir}/report.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
console.log(
  JSON.stringify({
    liveCalls,
    retainedForRevision,
    status: check?.status,
    citations: check?.citations?.length,
    remaining: report.remaining?.length,
    manuscriptUnchanged: report.manuscriptUnchanged,
  }),
);
if (!liveCalls) throw Error("No live evidence batches were exercised.");
