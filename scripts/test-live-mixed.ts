/** Resume a synthetic complete-book test at its recorded editorial review. */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { ghostwrite, editorialBatch } from "../src/lib/draft/ghostwriter.server";
import { DRAFT_PROMPT, buildDraftInput } from "../src/lib/draft/build.server";
import { generateStructuredResponse, activeModel } from "../src/lib/engine/provider.server";
import { entries } from "../src/lib/draft/work";
const reusePatch = process.argv.includes("--reuse-patch");
const resumeThrough = Number(process.env["STORYMATIC_RESUME_THROUGH"] ?? "0");
const dir =
  process.env["STORYMATIC_MIXED_DIR"] ??
  (reusePatch ? ".mixed-verified.local" : ".mixed-eval.local");
await mkdir(dir, { recursive: true, mode: 0o700 });
const version = JSON.parse(
  await readFile(
    process.env["STORYMATIC_BASE_VERSION"] ?? ".haiku-scifi.local/version.json",
    "utf8",
  ),
);
const source = await readFile(
  process.env["STORYMATIC_BASE_INPUT"] ?? ".haiku-scifi.local/input.txt",
  "utf8",
);
const before = version.draft.work,
  plan = version.draft.editorial.plan,
  review = structuredClone(version.draft.editorial.review);
if (process.env["STORYMATIC_TEST_FINDING"])
  review.violations.unshift(process.env["STORYMATIC_TEST_FINDING"]);
const batch = editorialBatch(before, review.violations);
if (!batch.findings.length || batch.findings.length === review.violations.length)
  throw Error("The saved evaluation does not have mixed findings");
const input = buildDraftInput(
  [{ id: "synthetic", createdAt: "2026", text: source, attribution: "author" }],
  "novel",
  null,
);
let count = 0;
const trace: Array<{ stage: string; mode: string; ms: number; source: string }> = [];
const result = await ghostwrite(DRAFT_PROMPT, input, [source], async (options) => {
  count++;
  if (count === 1) return plan;
  if (count === 2) return before;
  if (count === 3) return review;
  const start = Date.now();
  const mode = options.system.includes("EDITORIAL PATCH")
    ? "patch"
    : options.schemaName === "storymatic_review"
      ? "review"
      : "full-correction";
  const cached = (reusePatch && count === 4) || (count >= 4 && count <= resumeThrough);
  console.log(
    cached ? "Replaying saved Haiku response for" : "Running",
    mode,
    cached ? "" : `with ${activeModel()}`,
  );
  const value = cached
    ? JSON.parse(
        await readFile(
          (process.env["STORYMATIC_RESUME_DIR"] ?? ".mixed-eval.local") +
            "/response-" +
            count +
            ".json",
          "utf8",
        ),
      )
    : await generateStructuredResponse(options);
  trace.push({
    stage: options.schemaName,
    mode,
    ms: Date.now() - start,
    source: cached ? "saved Haiku response" : activeModel(),
  });
  await writeFile(dir + "/response-" + count + ".json", JSON.stringify(value, null, 2), {
    mode: 0o600,
  });
  return value;
});
const resultMap = new Map(entries(result.wire).map((e) => [e.id, e]));
await writeFile(
  dir + "/report.json",
  JSON.stringify(
    {
      model: activeModel(),
      firstStages: resumeThrough
        ? `saved Haiku plan, draft, review and responses through ${resumeThrough}`
        : reusePatch
          ? "saved Haiku plan, draft, review and live patch"
          : "saved Haiku plan, draft and review",
      initialFindings: review.violations.length,
      selectedFindings: batch.findings,
      selectedIds: batch.ids,
      deferred: review.violations.filter((x: string) => !batch.findings.includes(x)),
      finalFindings: result.editorial.review.violations,
      trace,
      entries: resultMap.size,
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
await writeFile(dir + "/result.json", JSON.stringify(result, null, 2), { mode: 0o600 });
console.log(
  "Complete",
  result.wire.scenes.length,
  "scenes,",
  result.editorial.review.violations.length,
  "review findings",
);
