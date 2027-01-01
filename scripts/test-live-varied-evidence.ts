/** Exercise the integrated evidence recheck on two saved synthetic genres. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import { buildDraftInput, DRAFT_PROMPT, guardWorkAttribution } from "../src/lib/draft/build.server";
import { ghostwrite, reconcileFindings } from "../src/lib/draft/ghostwriter.server";
import { workErrors, workSchema, type Work } from "../src/lib/draft/work";

const dir = process.env["STORYMATIC_VARIED_EVIDENCE_DIR"] ?? ".varied-evidence-live.local";
await mkdir(dir, { recursive: true, mode: 0o700 });
const fixtures = await Promise.all(
  [".author-cozy.local", ".genre-scifi.local"].map(async (path) => {
    const version = JSON.parse(await readFile(`${path}/version.json`, "utf8"));
    const source = await readFile(`${path}/input.txt`, "utf8");
    return { path, version, source, work: workSchema.parse(version.draft.work) };
  }),
);
const cases: Array<{
  name: string;
  fixture: number;
  finding: string;
  first: string;
  expected: "clear" | "open";
  alter?: (work: Work) => void;
}> = [
  {
    name: "cozy-timing-consistent",
    fixture: 0,
    finding:
      "s01 and s02: the collection was made at a quarter to three, and the tin was discovered missing at five. The two times contradict each other. Check the sequence.",
    first: "s01",
    expected: "clear",
  },
  {
    name: "cozy-timing-conflict",
    fixture: 0,
    finding:
      "s01 and s02 disagree: the first collection was at a quarter to three in s01, but s02 says the first collection was at half past four on the same day. Fix the contradiction.",
    first: "s01",
    expected: "open",
    alter: (work) => {
      work.scenes.find((s) => s.id === "s02")!.summary +=
        " The first collection from stallholders did not take place until half past four that same afternoon.";
    },
  },
  {
    name: "scifi-archive-discrepancy",
    fixture: 1,
    finding:
      "sc01a and sc02: the archives both give the same destination. Check the discovery and the two archive names.",
    first: "sc01a",
    expected: "clear",
  },
  {
    name: "scifi-suffixed-scene-range",
    fixture: 1,
    finding:
      "sc01a through sc03: Imani finds a warm line before she discovers the archive names Oriel and Vell. Check the sequence across this range.",
    first: "sc01a",
    expected: "clear",
  },
  {
    name: "scifi-author-boundary",
    fixture: 1,
    finding:
      "sc01a and sc02: sc02 says the entire ship and crew are a simulation, against the author's explicit instruction that the ship is not a simulation. Remove that contradiction.",
    first: "sc01a",
    expected: "open",
    alter: (work) => {
      work.scenes.find((s) => s.id === "sc02")!.summary +=
        " Imani learns that the ship and everyone aboard are only a simulation.";
    },
  },
  {
    name: "scifi-title-target",
    fixture: 1,
    finding: "u01's title is 'A Frozen World'. The warm line in sc01a is relevant.",
    first: "u01",
    expected: "clear",
  },
];
const selected = process.env["STORYMATIC_VARIED_CASES"]?.split(",").filter(Boolean);
const selectedCases = selected ? cases.filter((item) => selected.includes(item.name)) : cases;
if (!selectedCases.length) throw Error("No matching synthetic cases selected.");
const results = await Promise.all(
  selectedCases.map(async (scenario) => {
    const fixture = fixtures[scenario.fixture]!;
    const work = structuredClone(fixture.work);
    scenario.alter?.(work);
    const sources = [
      { id: "synthetic", createdAt: "2026", text: fixture.source, attribution: "author" as const },
    ];
    guardWorkAttribution(work, sources);
    const errors = workErrors(work);
    if (errors.length) throw Error(`${scenario.name}: invalid fixture: ${errors.join("; ")}`);
    const entry = [...work.elements, ...work.scenes].find((item) => item.id === scenario.first);
    if (!entry) throw Error(`${scenario.name}: missing entry ${scenario.first}`);
    const excerpt = "summary" in entry ? entry.summary.slice(0, 100) : entry.text.slice(0, 100);
    const input = buildDraftInput(sources, "novel", null);
    const assessment = ["agency", "causality", "pacing", "voice", "payoff"].map((dimension) => ({
      dimension,
      finding: "Synthetic case",
      evidence: "Synthetic case",
    }));
    let draftCalls = 0,
      reviewCalls = 0,
      rechecks = 0,
      retainedForRevision = false;
    let response: unknown;
    let finalStatus: string | undefined;
    let finalViolations: string[] | undefined;
    try {
      const result = await ghostwrite(
        DRAFT_PROMPT,
        input,
        [fixture.source],
        async (options) => {
          if (options.schemaName === "storymatic_plan") return fixture.version.draft.editorial.plan;
          if (options.schemaName === "storymatic_story_draft") {
            if (++draftCalls === 1) return work;
            retainedForRevision = options.input.includes(JSON.stringify(scenario.finding));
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
          rechecks++;
          console.log(`${scenario.name}: live ${options.schemaName} with ${activeModel()}`);
          response = await generateStructuredResponse(options);
          await writeFile(`${dir}/${scenario.name}.json`, JSON.stringify(response, null, 2), {
            mode: 0o600,
          });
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
    if (!rechecks || !response) throw Error(`${scenario.name}: no live evidence recheck`);
    const check = reconcileFindings(
      work,
      [scenario.finding],
      [response as Parameters<typeof reconcileFindings>[2][number]],
    )[0]!;
    const actual =
      retainedForRevision || finalViolations?.includes(scenario.finding)
        ? "open"
        : finalStatus === "resolved" || finalStatus === "mistaken"
          ? "clear"
          : "unknown";
    return {
      name: scenario.name,
      genre: scenario.fixture === 0 ? "cozy mystery" : "science fiction",
      expected: scenario.expected,
      actual,
      status: check.status,
      explanation: check.explanation,
      citations: check.citations?.map((citation) => citation.entryId),
      retainedForRevision,
      rechecks,
      draftCalls,
    };
  }),
);
await writeFile(
  `${dir}/report.json`,
  JSON.stringify(
    {
      model: activeModel(),
      source:
        "two saved synthetic manuscripts; intentionally incomplete simulated initial checks; live evidence rechecks",
      results,
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
console.log(
  JSON.stringify(
    results.map(({ name, genre, expected, actual, status, retainedForRevision }) => ({
      name,
      genre,
      expected,
      actual,
      status,
      retainedForRevision,
    })),
  ),
);
