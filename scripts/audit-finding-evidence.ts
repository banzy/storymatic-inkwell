/** Check saved editorial decisions against the current evidence rules without model calls. */
import { readFile } from "node:fs/promises";
import { reconcileFindings, type EditorialReport } from "../src/lib/draft/ghostwriter.server";
import { workErrors, workSchema } from "../src/lib/draft/work";

const file = process.argv[2];
if (!file) throw new Error("Supply a saved version.json or ghostwriter result.json");
const saved = JSON.parse(await readFile(file, "utf8"));
const work = workSchema.parse(saved.draft?.work ?? saved.wire);
const editorial: EditorialReport = saved.draft?.editorial ?? saved.editorial;
const previous = editorial?.findingChecks ?? [];
const checks = reconcileFindings(
  work,
  previous.map((item) => item.finding),
  previous.map((item, index) => ({ ...item, index })),
);
const counts = (items: typeof checks) =>
  items.reduce<Record<string, number>>((acc, item) => {
    acc[item.status] = (acc[item.status] ?? 0) + 1;
    return acc;
  }, {});
console.log(
  JSON.stringify({
    entries: work.elements.length,
    scenes: work.scenes.length,
    structuralErrors: workErrors(work),
    reported: counts(previous),
    rechecked: counts(checks),
    newlyUncertain: checks.filter(
      (check, index) =>
        ["resolved", "mistaken"].includes(previous[index]!.status) && check.status === "uncertain",
    ).length,
    outstanding: editorial.review.violations.length,
  }),
);
