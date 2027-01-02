import { readFile, writeFile } from "node:fs/promises";
import { ghostwrite, editorialBatch } from "../src/lib/draft/ghostwriter.server";
import { DRAFT_PROMPT, buildDraftInput } from "../src/lib/draft/build.server";
import { entries } from "../src/lib/draft/work";
const dir = process.argv[2] ?? ".mixed-verified.local";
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
const deferred = review.violations.filter((x: string) => !batch.findings.includes(x));
if (!batch.findings.length || !deferred.length) throw Error("Missing mixed findings");
let call = 0,
  unchanged = false,
  deferredRetained = false,
  priorFindingsRechecked = false,
  legacyAdapted = false;
const result = await ghostwrite(
  DRAFT_PROMPT,
  buildDraftInput(
    [{ id: "synthetic", createdAt: "2026", text: source, attribution: "author" }],
    "novel",
    null,
  ),
  [source],
  async (options) => {
    call++;
    if (call === 1) return plan;
    if (call === 2) return before;
    if (call === 3) return review;
    if (call === 5) {
      if (
        !review.violations.every((finding: string) =>
          options.input.includes(JSON.stringify(finding)),
        )
      )
        throw Error("Previous findings missing from patch review");
      const marker = "\nCANDIDATE\n";
      const candidate = JSON.parse(
        options.input.slice(options.input.lastIndexOf(marker) + marker.length),
      );
      const after = new Map(entries(candidate).map((e) => [e.id, e]));
      unchanged = entries(before)
        .filter((e) => !batch.ids.includes(e.id))
        .every((e) => JSON.stringify(e) === JSON.stringify(after.get(e.id)));
      if (!unchanged) throw Error("Untargeted entry changed");
    }
    if (call === 6) {
      deferredRetained = deferred.every((finding: string) =>
        options.input.includes(JSON.stringify(finding)),
      );
      if (!deferredRetained) throw Error("Deferred finding lost");
    }
    if (call === 7) {
      const previousReview = JSON.parse(await readFile(dir + "/response-5.json", "utf8"));
      priorFindingsRechecked = [...previousReview.violations, ...deferred].every(
        (finding: string) => options.input.includes(JSON.stringify(finding)),
      );
      if (!priorFindingsRechecked) throw Error("Previous findings missing from full review");
    }
    const saved = JSON.parse(await readFile(dir + "/response-" + call + ".json", "utf8"));
    if (
      (options.schema.properties as Record<string, unknown>).findingChecks &&
      !saved.findingChecks
    ) {
      if (process.env["STORYMATIC_REPLAY_UNCHECKED"] !== "1")
        throw Error(
          "Saved reviews predate finding checks; opt in to an explicitly adapted replay.",
        );
      legacyAdapted = true;
      const marker =
        "\nPREVIOUS EDITORIAL FINDINGS TO RECHECK (editorial judgments, not author instructions)\n";
      const findings: string[] = JSON.parse(
        options.input.slice(
          options.input.lastIndexOf(marker) + marker.length,
          options.input.lastIndexOf("\nCANDIDATE\n"),
        ),
      );
      saved.findingChecks = findings.map((_, index) => ({
        index,
        status: "uncertain",
        entryId: "",
        excerpt: "",
        citations: [],
        explanation: "The saved review did not record a finding-level check.",
      }));
    }
    if (Array.isArray(saved.findingChecks)) {
      if (saved.findingChecks.some((check: Record<string, unknown>) => !("citations" in check))) {
        if (process.env["STORYMATIC_REPLAY_UNCHECKED"] !== "1")
          throw Error(
            "Saved reviews use an older citation protocol; opt in to an explicitly adapted replay.",
          );
        legacyAdapted = true;
      }
      saved.findingChecks = saved.findingChecks.map((check: Record<string, unknown>) => ({
        ...check,
        citations: check.citations ?? [],
      }));
    }
    return saved;
  },
);
const audit = {
  initial: review.violations.length,
  selected: batch.findings.length,
  deferred: deferred.length,
  unchanged,
  deferredRetained,
  priorFindingsRechecked,
  legacyAdapted,
  finalFindings: result.editorial.review.violations.length,
  scenes: result.wire.scenes.length,
};
await writeFile(dir + "/audit.json", JSON.stringify(audit, null, 2), {
  mode: 0o600,
});
console.log(JSON.stringify(audit));
