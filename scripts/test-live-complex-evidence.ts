/** Test integrated evidence checks with independent synthetic cases. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import { buildDraftInput, DRAFT_PROMPT, guardWorkAttribution } from "../src/lib/draft/build.server";
import { ghostwrite, reconcileFindings } from "../src/lib/draft/ghostwriter.server";
import { workErrors, workSchema, type Work } from "../src/lib/draft/work";

const base = process.env["STORYMATIC_GROUP_BASE"] ?? ".worker-multicite.local";
const previous = process.env["STORYMATIC_FOLLOWUP_EVAL_DIR"] ?? ".finding-followup-live.local";
const dir = process.env["STORYMATIC_COMPLEX_EVAL_DIR"] ?? ".complex-evidence-live.local";
const replay = process.env["STORYMATIC_COMPLEX_REPLAY"] === "1";
const saved = JSON.parse(await readFile(`${previous}/result.json`, "utf8"));
const original = workSchema.parse(saved.wire);
const source = await readFile(`${base}/input.txt`, "utf8");
const sources = [
  { id: "synthetic", createdAt: "2026", text: source, attribution: "author" as const },
];
const input = buildDraftInput(sources, "novel", null);
await mkdir(dir, { recursive: true, mode: 0o700 });
const cases: Array<{
  name: string;
  finding: string;
  first: string;
  expected: "clear" | "open";
  alter?: (work: Work) => void;
}> = [
  {
    name: "cross-entry",
    finding:
      "ch_priya, sec_taker, s06: Benet is indoors with Priya when she takes the photograph. Priya would be expected to name him, but does not. Fix: have Benet see the camera through the window from the path, unnoticed by Priya. His remark in s03 remains the clue.",
    first: "ch_priya",
    expected: "clear",
  },
  {
    name: "title-and-scene",
    finding:
      'u1 and s01: u1 is titled "The Lost Ledger". Fix: call it "Chapter 1: Dead Air" and keep it consistent with the opening in s01.',
    first: "u1",
    expected: "clear",
  },
  {
    name: "single-metadata-target",
    finding: "u1's title is 'The Lost Ledger'. The events in s01 are relevant.",
    first: "u1",
    expected: "clear",
  },
  {
    name: "attribution-and-scene",
    finding:
      "th_together and s04: th_together is labelled deduced without an author decision establishing it. Fix: mark the theme invented and check its relation to s04.",
    first: "th_together",
    expected: "clear",
  },
  {
    name: "conflicting-chronology",
    finding:
      "s01 and s02 disagree: Ines first turns the dial at 02:10 in s01, but first turns it at 03:10 that same night in s02 and it was untouched before then. Fix: reconcile the time.",
    first: "s01",
    expected: "open",
    alter: (work) => {
      work.scenes.find((scene) => scene.id === "s02")!.summary +=
        " Earlier that same night Ines first turned the dial at 03:10; nobody had touched it before then.";
    },
  },
];
const selected = process.env["STORYMATIC_COMPLEX_CASES"]?.split(",").filter(Boolean);
const selectedCases = selected ? cases.filter((item) => selected.includes(item.name)) : cases;
if (!selectedCases.length) throw Error("No matching synthetic cases selected.");
const results = await Promise.all(
  selectedCases.map(async (scenario) => {
    const work = structuredClone(original);
    scenario.alter?.(work);
    guardWorkAttribution(work, sources);
    if (workErrors(work).length) throw Error(`${scenario.name}: invalid fixture`);
    const entry = [...work.elements, ...work.scenes].find((item) => item.id === scenario.first)!;
    const excerpt = "summary" in entry ? entry.summary.slice(0, 100) : entry.text.slice(0, 100);
    const assessment = ["agency", "causality", "pacing", "voice", "payoff"].map((dimension) => ({
      dimension,
      finding: "Synthetic case",
      evidence: "Synthetic case",
    }));
    let draftCalls = 0,
      reviewCalls = 0,
      recheckCalls = 0;
    let followupKept = false;
    let response: unknown;
    let finalStatus: string | undefined;
    let finalViolations: string[] | undefined;
    try {
      const result = await ghostwrite(
        DRAFT_PROMPT,
        input,
        [source],
        async (options) => {
          if (options.schemaName === "storymatic_plan") return saved.editorial.plan;
          if (options.schemaName === "storymatic_story_draft") {
            if (++draftCalls === 1) return work;
            followupKept = options.input.includes(JSON.stringify(scenario.finding));
            throw Error("Synthetic case stopped before another revision");
          }
          if (options.schemaName === "storymatic_review") {
            if (++reviewCalls !== 1) throw Error("Unexpected additional review");
            return {
              violations: [],
              proposals: [],
              research: [],
              assessment,
              nextPass: "Check the finding.",
              findingChecks: [
                {
                  index: 0,
                  status: "resolved",
                  entryId: scenario.first,
                  excerpt,
                  citations: [],
                  explanation: "Deliberately incomplete synthetic check.",
                },
              ],
            };
          }
          if (options.schemaName !== "storymatic_evidence_recheck")
            throw Error(`Unexpected ${options.schemaName}`);
          recheckCalls++;
          if (replay) response = JSON.parse(await readFile(`${dir}/${scenario.name}.json`, "utf8"));
          else {
            console.log(`${scenario.name}: live ${options.schemaName} with ${activeModel()}`);
            response = await generateStructuredResponse(options);
            await writeFile(`${dir}/${scenario.name}.json`, JSON.stringify(response, null, 2), {
              mode: 0o600,
            });
          }
          return response;
        },
        undefined,
        undefined,
        [],
        [],
        undefined,
        undefined,
        [scenario.finding],
        (candidate) => guardWorkAttribution(candidate, sources),
      );
      finalStatus = result.editorial.findingChecks?.[0]?.status;
      finalViolations = result.editorial.review.violations;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== "Synthetic case stopped before another revision"
      )
        throw error;
    }
    if (!recheckCalls || !response) throw Error(`${scenario.name}: no evidence recheck`);
    const checked = reconcileFindings(
      work,
      [scenario.finding],
      [response as Parameters<typeof reconcileFindings>[2][number]],
    )[0]!;
    const actual = followupKept
      ? "open"
      : finalViolations?.includes(scenario.finding)
        ? "open"
        : finalStatus === "resolved" || finalStatus === "mistaken"
          ? "clear"
          : "unknown";
    return {
      name: scenario.name,
      expected: scenario.expected,
      actual,
      status: checked.status,
      citations: checked.citations?.map((item) => item.entryId),
      explanation: checked.explanation,
      followupKept,
      recheckCalls,
      draftCalls,
      finalStatus,
    };
  }),
);
await writeFile(
  `${dir}/${replay ? "replay-report.json" : "report.json"}`,
  JSON.stringify(
    {
      model: activeModel(),
      source: replay
        ? "synthetic saved manuscript; replay of saved live evidence responses under current code"
        : "synthetic saved manuscript; deliberately incomplete prior checks; live evidence rechecks",
      results,
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
console.log(
  JSON.stringify(
    results.map(({ name, expected, actual, status, followupKept }) => ({
      name,
      expected,
      actual,
      status,
      followupKept,
    })),
  ),
);
