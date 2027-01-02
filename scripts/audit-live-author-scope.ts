/** Replay the first completed live scoped review under the current scheduling rules. */
import { readFile, writeFile } from "node:fs/promises";
import { buildDraftInput, DRAFT_PROMPT, guardWorkAttribution } from "../src/lib/draft/build.server";
import { ghostwrite } from "../src/lib/draft/ghostwriter.server";
import { entries, workSchema } from "../src/lib/draft/work";

const dir = process.env["STORYMATIC_AUTHOR_JOURNEY_DIR"] ?? ".author-journey-live.local";
const saved = JSON.parse(await readFile(".author-cozy.local/version.json", "utf8"));
const source = await readFile(".author-cozy.local/input.txt", "utf8");
const report = JSON.parse(await readFile(`${dir}/report.json`, "utf8"));
const old = workSchema.parse(saved.draft.work);
const decision =
  "Add to Jo Mercer's character description that she once taught apprentices at the bakery. Keep every other element and every scene unchanged.";
const change = {
  id: "synthetic-change",
  projectId: "synthetic-project",
  text: decision,
  status: "applied" as const,
  basedOnVersion: 1,
  model: report.model,
  createdAt: "2027-01-01T00:00:00.000Z",
  impact: report.proposal,
};
const sources = [
  {
    id: "initial",
    text: source,
    createdAt: "2026-01-01T00:00:00.000Z",
    attribution: "author" as const,
  },
  { id: change.id, text: decision, createdAt: change.createdAt, attribution: "author" as const },
];
const input = buildDraftInput(sources, "novel", saved.draft, change);
const stages = ["storymatic_plan", "storymatic_story_draft", "storymatic_review"];
let count = 0;
const result = await ghostwrite(
  DRAFT_PROMPT,
  input,
  sources.map((item) => item.text),
  async (options) => {
    const expected = stages[count];
    if (options.schemaName !== expected)
      throw Error(
        `Unexpected extra stage ${options.schemaName}; expected ${expected ?? "completion"}.`,
      );
    count++;
    return JSON.parse(await readFile(`${dir}/${count}-${expected}.json`, "utf8"));
  },
  undefined,
  old,
  ["c_jo"],
  saved.draft.editorial.plan.boundaries,
  undefined,
  change,
  saved.draft.editorial.review.violations,
  (candidate) => guardWorkAttribution(candidate, sources, new Set(["c_jo"])),
);
const before = new Map(entries(old).map((entry) => [entry.id, entry]));
const after = new Map(entries(result.wire).map((entry) => [entry.id, entry]));
const outsideUnchanged =
  before.size === after.size &&
  [...before]
    .filter(([id]) => id !== "c_jo")
    .every(([id, entry]) => JSON.stringify(entry) === JSON.stringify(after.get(id)));
if (!outsideUnchanged || count !== 3)
  throw Error("Scoped replay did not preserve the approved boundary.");
const audit = {
  model: report.model,
  source: "saved live impact, draft and first review; offline replay",
  stages: count,
  outsideUnchanged,
  remainingFindings: result.editorial.review.violations.length,
  previousRunFindings: report.remainingFindings,
};
await writeFile(`${dir}/scope-replay.json`, JSON.stringify(audit, null, 2), { mode: 0o600 });
console.log(JSON.stringify(audit));
