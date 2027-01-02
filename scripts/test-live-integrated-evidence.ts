/** Exercise the real workflow against a saved synthetic review; only the evidence retry is live. */
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import { buildDraftInput, DRAFT_PROMPT, guardWorkAttribution } from "../src/lib/draft/build.server";
import { ghostwrite } from "../src/lib/draft/ghostwriter.server";
import { workErrors, workSchema } from "../src/lib/draft/work";

const dir = process.env["STORYMATIC_FOLLOWUP_EVAL_DIR"] ?? ".finding-followup-live.local";
const base = process.env["STORYMATIC_GROUP_BASE"] ?? ".worker-multicite.local";
const saved = JSON.parse(await readFile(`${dir}/result.json`, "utf8"));
const work = workSchema.parse(saved.wire);
const source = await readFile(`${base}/input.txt`, "utf8");
const sources = [
  { id: "synthetic", createdAt: "2026", text: source, attribution: "author" as const },
];
const input = buildDraftInput(sources, "novel", null);
const findings: string[] = saved.editorial.findingChecks.map(
  (check: { finding: string }) => check.finding,
);
const names = (await readdir(dir)).filter((name) => /^[a-f0-9]{64}\.json$/.test(name));
const dated = await Promise.all(
  names.map(async (name) => ({ name, time: (await stat(`${dir}/${name}`)).mtimeMs })),
);
dated.sort((a, b) => b.time - a.time);
let previousReview: unknown;
for (const { name } of dated) {
  const value = JSON.parse(await readFile(`${dir}/${name}`, "utf8"));
  if (
    Array.isArray(value.findingChecks) &&
    value.findingChecks.length === findings.length &&
    value.violations?.length === 0
  ) {
    previousReview = value;
    break;
  }
}
if (!previousReview) throw Error("Saved final review could not be located.");
let plans = 0,
  drafts = 0,
  reviews = 0,
  rechecks = 0;
const live: string[] = [];
const result = await ghostwrite(
  DRAFT_PROMPT,
  input,
  [source],
  async (options) => {
    if (options.schemaName === "storymatic_plan" && plans++ === 0) return saved.editorial.plan;
    if (options.schemaName === "storymatic_story_draft" && drafts++ === 0) return work;
    if (options.schemaName === "storymatic_review" && reviews++ === 0) return previousReview;
    if (options.schemaName === "storymatic_evidence_recheck") rechecks++;
    live.push(options.schemaName);
    console.log("Live", options.schemaName, "with", activeModel());
    return generateStructuredResponse(options);
  },
  async (stage) => console.log(stage),
  undefined,
  [],
  [],
  undefined,
  undefined,
  findings,
  (candidate) => guardWorkAttribution(candidate, sources),
);
const savedFinding = saved.editorial.review.violations[0];
const checked = result.editorial.findingChecks?.find((check) => check.finding === savedFinding);
const report = {
  model: activeModel(),
  source: "synthetic saved manuscript and final review; evidence recheck is live",
  originalUncertain: savedFinding,
  rechecks,
  live,
  drafts,
  reviews,
  manuscriptUnchanged: JSON.stringify(work) === JSON.stringify(result.wire),
  check: checked,
  remainingFindings: result.editorial.review.violations,
  structuralErrors: workErrors(result.wire),
};
await writeFile(`${dir}/integrated-evidence.json`, JSON.stringify(report, null, 2), {
  mode: 0o600,
});
if (!rechecks) throw Error("The workflow did not exercise the evidence recheck.");
console.log(
  JSON.stringify({
    rechecks,
    live,
    manuscriptUnchanged: report.manuscriptUnchanged,
    status: checked?.status,
    remaining: report.remainingFindings.length,
    structuralErrors: report.structuralErrors,
  }),
);
