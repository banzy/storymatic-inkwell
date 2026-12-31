/** Replay a saved complete-book evaluation and audit its mixed-finding handoffs. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ghostwrite, editorialBatch } from "../src/lib/draft/ghostwriter.server";
import { buildDraftInput, DRAFT_PROMPT, guardWorkAttribution } from "../src/lib/draft/build.server";
import { entries, workErrors, type Work } from "../src/lib/draft/work";

const [sourcePath, dir] = process.argv.slice(2);
if (!sourcePath || !dir) throw Error("Supply the source file and saved evaluation folder");
const source = await readFile(sourcePath, "utf8");
const sources = [
  { id: "synthetic", createdAt: "2026", text: source, attribution: "author" as const },
];
const report = JSON.parse(await readFile(join(dir, "report.json"), "utf8"));
if (createHash("sha256").update(source).digest("hex") !== report.sourceDigest)
  throw Error("The source does not match the saved evaluation");
const responses = await Promise.all(
  report.runs.map(async (run: { path: string }) => {
    if (!/^[a-f0-9]{64}\.json$/.test(run.path)) throw Error("Invalid saved response path");
    return JSON.parse(await readFile(join(dir, run.path), "utf8"));
  }),
);
let index = 0;
let initial: Work | undefined;
let initialFindings: string[] = [];
let selected: string[] = [];
let ids: string[] = [];
let deferred: string[] = [];
let unchanged = false;
let deferredRetained = false;
let priorRechecked = false;
const result = await ghostwrite(
  DRAFT_PROMPT,
  buildDraftInput(sources, "novel", null),
  [source],
  async (options) => {
    const position = index++;
    const recorded = report.runs[position];
    if (!recorded || recorded.stage !== options.schemaName)
      throw Error("Saved stage does not match replay");
    const response = responses[position];
    if (
      Array.isArray(response?.findingChecks) &&
      response.findingChecks.some((check: Record<string, unknown>) => !("citations" in check))
    )
      throw Error(
        "This run used the older single-citation protocol; use audit-finding-evidence.ts to recheck its saved decisions.",
      );
    if (position === 1) initial = guardWorkAttribution(structuredClone(response), sources);
    if (position === 2) {
      initialFindings = response.violations;
      const batch = editorialBatch(initial!, initialFindings);
      selected = batch.findings;
      ids = batch.ids;
      deferred = initialFindings.filter((finding) => !selected.includes(finding));
    }
    if (position === 3 && !options.system.includes("EDITORIAL PATCH"))
      throw Error("Expected a focused patch");
    if (position === 4) {
      const marker = "\nCANDIDATE\n";
      const candidate = JSON.parse(
        options.input.slice(options.input.lastIndexOf(marker) + marker.length),
      );
      const after = new Map(entries(candidate).map((entry) => [entry.id, entry]));
      unchanged = entries(initial!)
        .filter((entry) => !ids.includes(entry.id))
        .every((entry) => JSON.stringify(entry) === JSON.stringify(after.get(entry.id)));
      if (!unchanged) throw Error("A patch changed an entry outside its scope");
      if (!initialFindings.every((finding) => options.input.includes(JSON.stringify(finding))))
        throw Error("A finding was missing from the patch review");
    }
    if (position === 5) {
      deferredRetained = deferred.every((finding) =>
        options.input.includes(JSON.stringify(finding)),
      );
      if (!deferredRetained) throw Error("A deferred finding was missing from the full correction");
    }
    if (position === 6) {
      priorRechecked = [...responses[4].violations, ...deferred].every((finding: string) =>
        options.input.includes(JSON.stringify(finding)),
      );
      if (!priorRechecked) throw Error("A prior finding was missing from the final review");
    }
    return response;
  },
  undefined,
  undefined,
  [],
  [],
  undefined,
  undefined,
  [],
  (work) => guardWorkAttribution(work, sources),
);
if (index !== responses.length) throw Error("Replay did not use every saved response");
console.log(
  JSON.stringify({
    stages: index,
    scenes: result.wire.scenes.length,
    initialFindings: initialFindings.length,
    selected: selected.length,
    deferred: deferred.length,
    untouchedEntriesPreserved: unchanged,
    deferredRetained,
    priorRechecked,
    finalFindings: result.editorial.review.violations.length,
    findingChecks: result.editorial.findingChecks?.length ?? 0,
    structuralErrors: workErrors(result.wire),
  }),
);
