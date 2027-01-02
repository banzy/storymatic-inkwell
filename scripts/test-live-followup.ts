/** Continue the saved synthetic grouped revision through another live cycle. */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import { buildDraftInput, DRAFT_PROMPT, guardWorkAttribution } from "../src/lib/draft/build.server";
import {
  editorialBatch,
  ghostwrite,
  revalidateEditorialReport,
} from "../src/lib/draft/ghostwriter.server";
import { groupRelatedFindings } from "../src/lib/draft/findings";
import { entries, workErrors, workSchema } from "../src/lib/draft/work";

const base = process.env["STORYMATIC_GROUP_BASE"] ?? ".worker-multicite.local";
const dir = process.env["STORYMATIC_FOLLOWUP_EVAL_DIR"] ?? ".finding-followup-live.local";
const previousDir = process.env["STORYMATIC_PREVIOUS_EVAL_DIR"] ?? ".finding-groups-live.local";
const saved = JSON.parse(await readFile(`${previousDir}/result.json`, "utf8"));
const source = await readFile(`${base}/input.txt`, "utf8");
const work = workSchema.parse(saved.wire);
const editorial = revalidateEditorialReport(work, saved.editorial);
const findings = editorial.review.violations;
const groups = groupRelatedFindings(work, findings);
const batch = editorialBatch(work, findings);
const sources = [
  { id: "synthetic", createdAt: "2026", text: source, attribution: "author" as const },
];
const input = buildDraftInput(sources, "novel", null);
const model = activeModel();
await mkdir(dir, { recursive: true, mode: 0o700 });
let call = 0;
let firstRepairGroups: string[][] | undefined;
const trace: Array<{ stage: string; cached: boolean; seconds: number }> = [];
const result = await ghostwrite(
  DRAFT_PROMPT,
  input,
  [source],
  async (options) => {
    call++;
    if (call === 1) return editorial.plan;
    const marker =
      "\nRepair only these problems and their consequences. Findings in a group may overlap, but each can contain a distinct concern or constraint; consider every item. Respect the approved scope.\n";
    if (!firstRepairGroups && options.schemaName === "storymatic_story_draft") {
      const start = options.input.lastIndexOf(marker);
      if (start < 0) throw Error("The grouped repair instructions are missing.");
      firstRepairGroups = JSON.parse(options.input.slice(start + marker.length));
      const expected = options.system.includes("EDITORIAL PATCH") ? batch.findings : findings;
      if (JSON.stringify(firstRepairGroups!.flat().sort()) !== JSON.stringify([...expected].sort()))
        throw Error("A selected finding was lost or added in the grouped repair input.");
    }
    const key = createHash("sha256")
      .update(JSON.stringify([model, options.system, options.schema, options.input]))
      .digest("hex");
    const path = `${dir}/${key}.json`;
    const start = Date.now();
    let value: unknown;
    let cached = false;
    try {
      value = JSON.parse(await readFile(path, "utf8"));
      cached = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      console.log("Running", options.schemaName, "with", model);
      value = await generateStructuredResponse(options);
      await writeFile(path, JSON.stringify(value, null, 2), { mode: 0o600 });
    }
    trace.push({
      stage: options.schemaName,
      cached,
      seconds: Math.round((Date.now() - start) / 1000),
    });
    console.log(options.schemaName, cached ? "reused" : "received");
    return value;
  },
  async (stage) => console.log(stage),
  undefined,
  [],
  [],
  undefined,
  undefined,
  [],
  (candidate) => guardWorkAttribution(candidate, sources),
  { wire: work, editorial, input, words: [source] },
);
if (!firstRepairGroups) throw Error("The evaluation did not exercise a revision.");
const report = {
  model,
  source: "saved synthetic grouped-revision result; revision stages live unless marked cached",
  initialFindings: findings.length,
  initialGroups: groups.map((group) => group.findings.length),
  selected: batch.findings.length,
  deferred: findings.length - batch.findings.length,
  firstRepairGroups: firstRepairGroups.map((group) => group.length),
  allSelectedFindingsRetained: true,
  finalFindings: result.editorial.review.violations,
  finalGroups: groupRelatedFindings(result.wire, result.editorial.review.violations).map(
    (group) => group.findings.length,
  ),
  scenes: result.wire.scenes.length,
  entries: entries(result.wire).length,
  structuralErrors: workErrors(result.wire),
  trace,
};
await writeFile(`${dir}/report.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
await writeFile(`${dir}/result.json`, JSON.stringify(result, null, 2), { mode: 0o600 });
console.log(
  "Completed",
  report.scenes,
  "scenes,",
  report.finalFindings.length,
  "findings in",
  report.finalGroups.length,
  "groups.",
);
