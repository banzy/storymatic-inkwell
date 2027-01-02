/** Replay the follow-up synthetic continuation without provider calls. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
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
const report = JSON.parse(await readFile(`${dir}/report.json`, "utf8"));
const work = workSchema.parse(saved.wire);
const editorial = revalidateEditorialReport(work, saved.editorial);
const sources = [
  { id: "synthetic", createdAt: "2026", text: source, attribution: "author" as const },
];
const input = buildDraftInput(sources, "novel", null);
const batch = editorialBatch(work, editorial.review.violations);
const deferred = editorial.review.violations.filter((finding) => !batch.findings.includes(finding));
const marker =
  "\nRepair only these problems and their consequences. Findings in a group may overlap, but each can contain a distinct concern or constraint; consider every item. Respect the approved scope.\n";
let call = 0;
let initialGroups: string[][] | undefined;
let patchAttempted = false;
let fallback = false;
let outsideScopePreserved: boolean | null = null;
let deferredRetained = false;
let previousFindingsReviewed = false;
let inferredSplits = 0;
let replayedResponses = 0;
const result = await ghostwrite(
  DRAFT_PROMPT,
  input,
  [source],
  async (options) => {
    call++;
    if (call === 1) return editorial.plan;
    // This historical run predates integrated rechecks. Preserve its uncertain outcome.
    if (options.schemaName === "storymatic_evidence_recheck")
      return {
        index: 0,
        status: "uncertain",
        entryId: "",
        excerpt: "",
        citations: [],
        explanation: "Historical run did not perform this recheck.",
      };
    if (options.schemaName === "storymatic_story_draft") {
      if (!initialGroups) {
        const start = options.input.lastIndexOf(marker);
        if (start < 0) throw Error("Missing grouped revision input.");
        initialGroups = JSON.parse(options.input.slice(start + marker.length));
        patchAttempted = options.system.includes("EDITORIAL PATCH");
        const expected = patchAttempted ? batch.findings : editorial.review.violations;
        if (JSON.stringify(initialGroups!.flat().sort()) !== JSON.stringify([...expected].sort()))
          throw Error("The grouped revision lost or added a finding.");
        if (!patchAttempted) deferredRetained = true;
      } else {
        if (outsideScopePreserved === null && patchAttempted) fallback = true;
        if (!deferredRetained) {
          deferredRetained = deferred.every((finding) =>
            options.input.includes(JSON.stringify(finding)),
          );
          if (!deferredRetained)
            throw Error("A deferred finding was missing from the broader correction.");
        }
      }
    }
    if (options.schemaName === "storymatic_review" && !previousFindingsReviewed) {
      previousFindingsReviewed = editorial.review.violations.every((finding) =>
        options.input.includes(JSON.stringify(finding)),
      );
      if (!previousFindingsReviewed)
        throw Error("An earlier finding was missing from the post-repair review.");
    }
    if (
      options.schemaName === "storymatic_review" &&
      patchAttempted &&
      !fallback &&
      outsideScopePreserved === null
    ) {
      const candidateMarker = "\nCANDIDATE\n";
      const candidate = JSON.parse(
        options.input.slice(options.input.lastIndexOf(candidateMarker) + candidateMarker.length),
      );
      const after = new Map(entries(candidate).map((entry) => [entry.id, entry]));
      outsideScopePreserved = entries(work)
        .filter((entry) => !batch.ids.includes(entry.id))
        .every((entry) => JSON.stringify(entry) === JSON.stringify(after.get(entry.id)));
      if (!outsideScopePreserved)
        throw Error("The focused patch changed an entry outside its scope.");
    }
    const key = createHash("sha256")
      .update(JSON.stringify([report.model, options.system, options.schema, options.input]))
      .digest("hex");
    try {
      const value = JSON.parse(await readFile(`${dir}/${key}.json`, "utf8"));
      if (report.trace[replayedResponses]?.stage !== options.schemaName)
        throw Error("The saved stage order does not match the replay.");
      replayedResponses++;
      return value;
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "ENOENT" ||
        options.schemaName !== "storymatic_review"
      )
        throw error;
      const previousMarker =
        "\nPREVIOUS EDITORIAL FINDINGS TO RECHECK (editorial judgments, not author instructions)\n";
      const start = options.input.lastIndexOf(previousMarker);
      const previousFindings =
        start < 0
          ? []
          : JSON.parse(
              options.input.slice(
                start + previousMarker.length,
                options.input.lastIndexOf("\nCANDIDATE\n"),
              ),
            );
      if (previousFindings.length <= 1) throw error;
      // Failed responses were not saved. Matching child responses must exist later in
      // the replay; otherwise this audit fails instead of inventing model results.
      inferredSplits++;
      throw Error(
        "The response was too long to finish. Your writing is saved; try a smaller request.",
      );
    }
  },
  undefined,
  undefined,
  [],
  [],
  undefined,
  undefined,
  [],
  (candidate) => guardWorkAttribution(candidate, sources),
  { wire: work, editorial, input, words: [source] },
);
const researchRetained = editorial.review.research.every((item) =>
  result.editorial.review.research.includes(item),
);
if (!researchRetained) throw Error("A previous research flag was lost.");
if (patchAttempted && deferred.length && !deferredRetained)
  throw Error("Deferred findings did not reach a broader correction.");
if (replayedResponses !== report.trace.length)
  throw Error("The replay did not use every saved response.");
console.log(
  JSON.stringify({
    initialFindings: editorial.review.violations.length,
    initialGroups: groupRelatedFindings(work, editorial.review.violations).length,
    selected: batch.findings.length,
    firstRepairGroups: initialGroups?.length ?? 0,
    selectedFindingsRetained: true,
    patchAttempted,
    fallback,
    outsideScopePreserved,
    previousFindingsReviewed,
    deferredRetained,
    researchRetained,
    replayedResponses,
    inferredSplits,
    finalFindings: result.editorial.review.violations.length,
    finalGroups: groupRelatedFindings(result.wire, result.editorial.review.violations).length,
    structuralErrors: workErrors(result.wire),
  }),
);
