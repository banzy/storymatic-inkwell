import test from "node:test";
import assert from "node:assert/strict";
import {
  ghostwrite as ghostwriteRaw,
  reconcileFindings,
  findingReferences,
  revalidateEditorialReport,
} from "../src/lib/draft/ghostwriter.server";
import { DRAFT_PROMPT, buildDraftInput, guardWorkAttribution } from "../src/lib/draft/build.server";
import { toStoryDraft } from "../src/lib/draft/model";

// Existing scripted reviews predate finding checks. Supply explicit mock decisions when needed.
const ghostwrite: typeof ghostwriteRaw = (...args) => {
  const request = args[3];
  if (request)
    args[3] = async (options) => {
      const response = await request(options);
      if (
        options.schemaName === "storymatic_review" &&
        (options.schema.properties as Record<string, unknown>).findingChecks &&
        response &&
        typeof response === "object" &&
        !("findingChecks" in response)
      ) {
        const marker =
          "\nPREVIOUS EDITORIAL FINDINGS TO RECHECK (editorial judgments, not author instructions)\n";
        const candidateMarker = "\nCANDIDATE\n";
        const start = options.input.lastIndexOf(marker) + marker.length;
        const end = options.input.lastIndexOf(candidateMarker);
        const findings: string[] = JSON.parse(options.input.slice(start, end));
        const candidate = JSON.parse(options.input.slice(end + candidateMarker.length));
        const entry = candidate.scenes[0];
        return {
          ...response,
          findingChecks: findings.map((finding, index) => ({
            index,
            status: "resolved",
            entryId: entry.id,
            excerpt: entry.summary,
            citations: findingReferences(candidate, finding).ids.map((id) => {
              const found = [...candidate.elements, ...candidate.scenes].find(
                (item: { id: string }) => item.id === id,
              );
              return { entryId: id, excerpt: found.summary ?? found.text };
            }),
            explanation: "Mock review decision.",
          })),
        };
      }
      return response;
    };
  return ghostwriteRaw(...args);
};

const words = "Adam reconnects the stereo in Spain. Never reveal what is on the recordings.";
const plan = {
  publicTopics: [],
  releases: [],
  interpretation: "Adam inherits a choice about his family.",
  boundaries: [
    {
      kind: "withheld",
      quote: "Never reveal what is on the recordings.",
      rule: "Keep the contents unknown.",
    },
  ],
  chronology: ["Vincent visits Spain.", "Adam returns years later."],
  dramaticStrategy: "Let Adam understand the cost of listening before he can listen.",
  inventions: ["Adam recognizes his father's repair."],
};
const source = { origin: "invented", quote: "", people: [] };
const draft = {
  voice: "Close third person",
  title: "HappyVille",
  logline: "An inheritance tests Adam.",
  notes: "A proposed ending.",
  elements: ["premise", "main_plot", "character", "ending", "unit", "secret"].map((kind, i) => ({
    ...source,
    id: "n" + i,
    links: [],
    desire: "truth",
    fear: "loss",
    contradiction: "avoids proof",
    reveal: kind === "secret" ? "never" : "",
    withheld: kind === "secret" ? plan.boundaries[0].quote : "",
    kind,
    title: ["Legacy", "Inheritance", "Adam", "Silence", "Spain", "Contents"][i],
    text: "Adam finds a reel.",
    detail: "",
  })),
  scenes: [
    {
      ...source,
      id: "stereo",
      links: [],
      when: "2025",
      chronology: 1,
      turn: "Adam chooses silence.",
      awareness: [],
      unit: "Spain",
      title: "Stereo",
      summary: "Adam connects the stereo.",
      pov: "Adam",
      threads: ["Inheritance"],
      knowledge: "We see only the reel.",
    },
  ],
  openQuestions: [],
};
const review = {
  assessment: ["agency", "causality", "pacing", "voice", "payoff"].map((dimension) => ({
    dimension,
    finding: "Adam acts",
    evidence: "Stereo",
  })),
  nextPass: "Review the opening",
  violations: [],
  proposals: [
    {
      change: "Let Maria inherit the hotel.",
      reason: "Adam must ask to stay.",
      cost: "Less control for Adam.",
    },
  ],
  research: [],
};
const leak = { ...review, violations: ["Spain reveals the tape. Cut the transcript."] };

test("prior findings require unique checks with evidence from the cited entry", () => {
  const findings = ["first", "second", "third", "fourth", "fifth"];
  const base = {
    entryId: "stereo",
    excerpt: "Adam connects the stereo.",
    explanation: "A model judgment.",
  };
  const checks = reconcileFindings(draft as Parameters<typeof reconcileFindings>[0], findings, [
    { ...base, index: 0, status: "resolved" },
    { ...base, index: 1, status: "mistaken", excerpt: "invented evidence" },
    { ...base, index: 2, status: "resolved" },
    { ...base, index: 2, status: "resolved" },
    { ...base, index: 3, status: "unresolved" },
  ]);
  assert.deepEqual(
    checks.map((check) => check.status),
    ["resolved", "uncertain", "uncertain", "unresolved", "uncertain"],
  );
});

test("source attribution and metadata cannot stand in for story evidence", () => {
  const work = structuredClone(draft) as Parameters<typeof reconcileFindings>[0];
  work.scenes[0]!.quote = "A source quotation about the stereo.";
  work.scenes[0]!.title = "An unrelated metadata title";
  const decisions = reconcileFindings(
    work,
    ["source", "metadata", "scene"],
    [
      {
        index: 0,
        status: "resolved",
        entryId: "stereo",
        excerpt: "A source quotation about the stereo.",
        explanation: "A model judgment.",
      },
      {
        index: 1,
        status: "resolved",
        entryId: "stereo",
        excerpt: "An unrelated metadata title",
        explanation: "A model judgment.",
      },
      {
        index: 2,
        status: "resolved",
        entryId: "stereo",
        excerpt: "Adam connects the stereo.",
        explanation: "A model judgment.",
      },
    ],
  );
  assert.deepEqual(
    decisions.map((decision) => decision.status),
    ["uncertain", "uncertain", "resolved"],
  );
});

test("cross-entry resolutions require valid citations for every identified entry", () => {
  const work = structuredClone(draft) as Parameters<typeof reconcileFindings>[0];
  work.scenes = ["s01", "s02", "s03"].map((id, index) => ({
    ...work.scenes[0]!,
    id,
    title: `Scene ${index}`,
    summary: `The relevant scene content ${index}.`,
  }));
  const first = { entryId: "s01", excerpt: "The relevant scene content 0." };
  const second = { entryId: "s02", excerpt: "The relevant scene content 1." };
  const third = { entryId: "s03", excerpt: "The relevant scene content 2." };
  const decision = { status: "resolved" as const, ...first, explanation: "Model judgment." };
  const checks = reconcileFindings(
    work,
    [
      "Reconcile s01 with s02.",
      "Reconcile s01 with s02.",
      "Reconcile s01 with s02.",
      "Reconcile s01 with s99.",
      "Check s01–s03.",
      "Check s01–s03.",
    ],
    [
      { ...decision, index: 0, citations: [] },
      { ...decision, index: 1, citations: [second] },
      { ...decision, index: 2, citations: [{ ...second, excerpt: "fabricated citation" }] },
      { ...decision, index: 3, citations: [second] },
      { ...decision, index: 4, citations: [third] },
      { ...decision, index: 5, citations: [second, third] },
    ],
  );
  assert.deepEqual(
    checks.map((check) => check.status),
    ["uncertain", "resolved", "uncertain", "uncertain", "uncertain", "resolved"],
  );
  assert.deepEqual(checks[0]?.citations, [first]);
  assert.deepEqual(checks[2]?.citations, [first]);
  assert.deepEqual(checks[5]?.citations, [first, second, third]);
});

test("story-text quotations do not certify title or attribution changes", () => {
  const work = structuredClone(draft) as Parameters<typeof reconcileFindings>[0];
  work.scenes[0]!.id = "scene_1";
  const base = {
    status: "resolved" as const,
    entryId: "scene_1",
    excerpt: "Adam connects the stereo.",
    citations: [],
    explanation: "Model judgment.",
  };
  const checks = reconcileFindings(
    work,
    ["Change the scene_1 title.", "Correct scene_1's attribution.", "Clarify scene_1's action."],
    [
      { ...base, index: 0 },
      { ...base, index: 1 },
      { ...base, index: 2 },
    ],
  );
  assert.deepEqual(
    checks.map((check) => check.status),
    ["uncertain", "uncertain", "resolved"],
  );
});

test("ambiguous prefixes and missing range members cannot be certified", () => {
  const work = structuredClone(draft) as Parameters<typeof reconcileFindings>[0];
  work.scenes = ["s01", "s03", "s22_a", "s22_b"].map((id) => ({ ...work.scenes[0]!, id }));
  assert.equal(findingReferences(work, "Compare s01 through s03.").ambiguous, true);
  assert.equal(findingReferences(work, "Compare s01 with s22.").ambiguous, true);
  assert.deepEqual(findingReferences(work, "Compare s01 with s03.").ids, ["s01", "s03"]);
  work.scenes = Array.from({ length: 10 }, (_, index) => ({
    ...work.scenes[0]!,
    id: `s${index + 1}`,
  }));
  assert.equal(findingReferences(work, "Compare s1 through s10.").ids.length, 10);
  assert.equal(findingReferences(work, "Compare s1 through s10.").ambiguous, false);
});

test("older single-citation reports are rechecked without changing the saved report", () => {
  const work = structuredClone(draft) as Parameters<typeof reconcileFindings>[0];
  work.scenes = ["s01", "s02"].map((id, index) => ({
    ...work.scenes[0]!,
    id,
    title: `Scene ${index}`,
    summary: `The relevant scene content ${index}.`,
  }));
  const finding = "Reconcile s01 with s02.";
  const report = {
    plan: plan as Parameters<typeof revalidateEditorialReport>[1]["plan"],
    review: review as Parameters<typeof revalidateEditorialReport>[1]["review"],
    revised: true,
    findingChecks: [
      {
        finding,
        status: "resolved" as const,
        entryId: "s01",
        excerpt: "The relevant scene content 0.",
        explanation: "Old model judgment.",
      },
    ],
  };
  const checked = revalidateEditorialReport(work, report);
  assert.equal(checked.findingChecks?.[0]?.status, "uncertain");
  assert.deepEqual(checked.review.violations, [finding]);
  assert.deepEqual(revalidateEditorialReport(work, checked), checked);
  assert.equal(report.findingChecks[0]!.status, "resolved");
  assert.deepEqual(report.review.violations, []);
});

test("unverified prior concerns stay visible even when the new review omits them", async () => {
  const issue = { ...review, violations: ["The stereo connection is unclear."] };
  const noChecks = { ...review, findingChecks: [] };
  const answers = [plan, draft, issue, draft, noChecks, draft, noChecks];
  const result = await ghostwriteRaw(DRAFT_PROMPT, words, [words], async ({ schema }) => {
    const properties = schema.properties as {
      findingChecks?: {
        items: { properties: { index: { type: string; minimum?: number; maximum?: number } } };
      };
    };
    const index = properties.findingChecks?.items.properties.index;
    if (index) {
      assert.equal(index.type, "integer");
      assert.equal(index.minimum, undefined);
      assert.equal(index.maximum, undefined);
    }
    return answers.shift();
  });
  assert.deepEqual(result.editorial.review.violations, issue.violations);
  assert.equal(result.editorial.findingChecks?.[0]?.status, "uncertain");
});

test("a new version rechecks earlier findings without turning them into author instructions", async () => {
  const finding = "The previous draft has an unresolved stereo problem.";
  const unresolved = {
    ...review,
    findingChecks: [
      {
        index: 0,
        status: "uncertain",
        entryId: "",
        excerpt: "",
        citations: [],
        explanation: "Not confirmed.",
      },
    ],
  };
  const answers = [plan, draft, unresolved, draft, unresolved, draft, unresolved];
  let firstReview = false;
  const result = await ghostwriteRaw(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, input }) => {
      if (schemaName === "storymatic_story_draft" && !firstReview)
        assert.doesNotMatch(input, /previous draft has an unresolved stereo problem/);
      if (schemaName === "storymatic_review" && !firstReview) {
        firstReview = true;
        assert.match(input, /editorial judgments, not author instructions/);
        assert.match(input, /previous draft has an unresolved stereo problem/);
      }
      return answers.shift();
    },
    undefined,
    undefined,
    [],
    [],
    undefined,
    undefined,
    [finding],
  );
  assert.equal(firstReview, true);
  assert.deepEqual(result.editorial.review.violations, [finding]);
});

test("large finding backlogs rotate through bounded reviews without losing overflow", async () => {
  const findings = Array.from({ length: 101 }, (_, index) => `Potential concern ${index}.`);
  const batches: string[][] = [];
  const stages: string[] = [];
  const result = await ghostwriteRaw(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, input }) => {
      if (schemaName === "storymatic_plan") return plan;
      if (schemaName === "storymatic_story_draft") return draft;
      const marker =
        "\nPREVIOUS EDITORIAL FINDINGS TO RECHECK (editorial judgments, not author instructions)\n";
      const batch: string[] = JSON.parse(
        input.slice(input.lastIndexOf(marker) + marker.length, input.lastIndexOf("\nCANDIDATE\n")),
      );
      batches.push(batch);
      return {
        ...review,
        findingChecks: batch.map((_, index) => ({
          index,
          status: "uncertain",
          entryId: "",
          excerpt: "",
          citations: [],
          explanation: "Still uncertain.",
        })),
      };
    },
    async (stage) => {
      stages.push(stage);
    },
    undefined,
    [],
    [],
    undefined,
    undefined,
    findings,
  );
  assert.equal(batches.length, 30);
  assert.ok(batches.every((batch) => batch.length === 10));
  assert.ok(!batches.slice(0, 10).flat().includes(findings[100]!));
  assert.ok(batches.slice(10, 20).flat().includes(findings[100]!));
  assert.ok(stages.includes("Checking editorial findings (10 of 10)"));
  assert.deepEqual(new Set(result.editorial.review.violations), new Set(findings));
});

test("an overlong review is split and each local finding index is reconciled", async () => {
  const findings = ["Concern one.", "Concern two.", "Concern three.", "Concern four."];
  const sizes: number[] = [];
  const result = await ghostwriteRaw(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, input }) => {
      if (schemaName === "storymatic_plan") return plan;
      if (schemaName === "storymatic_story_draft") return draft;
      const marker =
        "\nPREVIOUS EDITORIAL FINDINGS TO RECHECK (editorial judgments, not author instructions)\n";
      const batch: string[] = JSON.parse(
        input.slice(input.lastIndexOf(marker) + marker.length, input.lastIndexOf("\nCANDIDATE\n")),
      );
      sizes.push(batch.length);
      if (batch.length > 2)
        throw Error(
          "The response was too long to finish. Your writing is saved; try a smaller request.",
        );
      return {
        ...review,
        findingChecks: batch.map((_, index) => ({
          index,
          status: "resolved",
          entryId: "stereo",
          excerpt: "Adam connects the stereo.",
          citations: [],
          explanation: "Mock review decision.",
        })),
      };
    },
    undefined,
    undefined,
    [],
    [],
    undefined,
    undefined,
    findings,
  );
  assert.deepEqual(sizes, [4, 2, 2]);
  assert.deepEqual(result.editorial.review.violations, []);
  assert.deepEqual(
    result.editorial.findingChecks?.map((check) => check.status),
    ["resolved", "resolved", "resolved", "resolved"],
  );
});

test("a single overlong finding gets one larger bounded retry", async () => {
  const limits: number[] = [];
  const result = await ghostwriteRaw(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, maxTokens }) => {
      if (schemaName === "storymatic_plan") return plan;
      if (schemaName === "storymatic_story_draft") return draft;
      limits.push(maxTokens!);
      if (maxTokens === 32000)
        throw Error(
          "The response was too long to finish. Your writing is saved; try a smaller request.",
        );
      return {
        ...review,
        findingChecks: [
          {
            index: 0,
            status: "resolved",
            entryId: "stereo",
            excerpt: "Adam connects the stereo.",
            citations: [],
            explanation: "Mock review decision.",
          },
        ],
      };
    },
    undefined,
    undefined,
    [],
    [],
    undefined,
    undefined,
    ["A potential concern."],
  );
  assert.deepEqual(limits, [32000, 64000]);
  assert.deepEqual(result.editorial.review.violations, []);
});

test("an out-of-range batch index cannot certify a finding in a later batch", async () => {
  const findings = Array.from({ length: 25 }, (_, index) => `Concern ${index}.`);
  const result = await ghostwriteRaw(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, input }) => {
      if (schemaName === "storymatic_plan") return plan;
      if (schemaName === "storymatic_story_draft") return draft;
      const marker =
        "\nPREVIOUS EDITORIAL FINDINGS TO RECHECK (editorial judgments, not author instructions)\n";
      const batch: string[] = JSON.parse(
        input.slice(input.lastIndexOf(marker) + marker.length, input.lastIndexOf("\nCANDIDATE\n")),
      );
      const indexes = batch.includes(findings[0]!)
        ? [batch.length]
        : batch.map((_, index) => index);
      return {
        ...review,
        findingChecks: indexes.map((index) => ({
          index,
          status: "resolved",
          entryId: "stereo",
          excerpt: "Adam connects the stereo.",
          citations: [],
          explanation: "Mock review decision.",
        })),
      };
    },
    undefined,
    undefined,
    [],
    [],
    undefined,
    undefined,
    findings,
  );
  assert.deepEqual(result.editorial.review.violations, findings.slice(0, 10));
});

test("a finding exceeding the citation limit remains visible without breaking the review", async () => {
  const work = structuredClone(draft);
  work.scenes = Array.from({ length: 41 }, (_, index) => ({
    ...work.scenes[0]!,
    id: `s${String(index + 1).padStart(2, "0")}`,
    title: `Scene ${index + 1}`,
    chronology: index + 1,
  }));
  const finding = "Check continuity from s01 through s41.";
  let reviews = 0;
  const result = await ghostwriteRaw(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, schema }) => {
      if (schemaName === "storymatic_plan") return plan;
      if (schemaName === "storymatic_story_draft") return work;
      reviews++;
      assert.equal((schema.properties as Record<string, unknown>).findingChecks, undefined);
      return review;
    },
    undefined,
    undefined,
    [],
    [],
    undefined,
    undefined,
    [finding],
  );
  assert.equal(reviews, 3);
  assert.deepEqual(result.editorial.review.violations, [finding]);
  assert.match(result.editorial.findingChecks?.[0]?.explanation ?? "", /more entries/);
});

test("HappyVille receives a second editorial check after a leak and proposals stay outside the next draft", async () => {
  const answers = [plan, { ...draft, notes: "Transcript" }, leak, draft, review];
  const stages: string[] = [];
  const result = await ghostwrite(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, input, schema }) => {
      assert.equal(schema.type, "object");
      stages.push(schemaName);
      if (stages.length === 4) assert.match(input, /Cut the transcript/);
      return answers.shift();
    },
  );
  assert.deepEqual(stages, [
    "storymatic_plan",
    "storymatic_story_draft",
    "storymatic_review",
    "storymatic_story_draft",
    "storymatic_review",
  ]);
  assert.equal(result.editorial.revised, true);
  assert.equal(result.wire.notes, draft.notes);
  const next = buildDraftInput([], "novel", {
    ...toStoryDraft(result.wire),
    editorial: result.editorial,
  });
  assert.doesNotMatch(next, /Maria inherit/);
});

test("a model cannot attribute an invented restriction to the author", async () => {
  await assert.rejects(
    ghostwrite(DRAFT_PROMPT, words, ["Adam reconnects the stereo."], async () => plan),
    /traced to your words/,
  );
});

test("persistent editorial findings remain visible after bounded revisions", async () => {
  const answers = [plan, draft, leak, draft, leak, draft, leak];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift());
  assert.deepEqual(result.editorial.review.violations, leak.violations);
  assert.equal(answers.length, 0);
});

test("missing scenes are repaired before editorial review", async () => {
  const answers = [plan, { ...draft, scenes: [] }, draft, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift());
  assert.equal(result.wire.scenes.length, 1);
  assert.equal(answers.length, 0);
});

import {
  affected,
  knowledgeAt,
  mergeRevision,
  workErrors,
  workSchema,
  targets,
} from "../src/lib/draft/work";
import { diffDrafts } from "../src/lib/draft/diff";

function happyVille() {
  const w = workSchema.parse(draft);
  const hero = w.elements.find((e) => e.kind === "character")!;
  const end = w.scenes[0]!;
  w.elements.push(
    {
      ...hero,
      id: "hermann",
      title: "Hermann",
      desire: "Keep Roger out of the operation.",
      fear: "Being exposed by John.",
      contradiction: "He keeps visiting even after the assignment ends.",
    },
    { ...hero, id: "roger", title: "Roger", desire: "Keep the hotel solvent." },
    {
      ...hero,
      id: "friendship",
      kind: "relationship",
      title: "Two friends",
      people: ["Roger", "Hermann"],
      text: "Roger trusts Hermann with the keys.",
    },
    {
      ...hero,
      id: "copy",
      kind: "secret",
      title: "The second reel",
      text: "A duplicate exists.",
      reveal: "archive",
    },
  );
  w.scenes.unshift(
    {
      ...end,
      id: "archive",
      title: "The police photograph",
      when: "2025",
      chronology: 3,
      awareness: [
        {
          who: "audience",
          secret: "copy",
          state: "knows",
          evidence: "A handwritten B appears next to the number.",
        },
      ],
    },
    {
      ...end,
      id: "return",
      title: "The return visit",
      when: "1979",
      chronology: 2,
      pov: "Roger",
      links: ["friendship"],
      awareness: [],
    },
    {
      ...end,
      id: "dinner",
      title: "The terrace",
      when: "1974",
      chronology: 1,
      pov: "Roger",
      people: ["Hermann", "Roger"],
      awareness: [
        {
          who: "roger",
          secret: "copy",
          state: "misled",
          evidence: "Hermann says there is just one reel.",
        },
      ],
    },
  );
  end.chronology = 4;
  return w;
}

test("character knowledge crosses a flashback in event order, audience knowledge follows presentation", () => {
  const w = happyVille();
  assert.deepEqual(workErrors(w), []);
  assert.equal(knowledgeAt(w, "return", "roger")[0]?.state, "misled");
  assert.equal(knowledgeAt(w, "dinner", "audience")[0]?.state, "knows");
  assert.ok(affected(w, ["hermann"]).some((e) => e.id === "return"));
  assert.ok(!affected(w, ["hermann"]).some((e) => e.id === "stereo"));
});

test("permanent mysteries cannot be omitted or disclosed and a later scheduled reveal cannot leak early", () => {
  const w = happyVille();
  const quote = plan.boundaries[0].quote;
  assert.deepEqual(workErrors(w, undefined, [quote]), []);
  const reveal = w.scenes[0]!.awareness[0]!;
  w.scenes[0]!.awareness.push({ ...reveal, secret: "n5" });
  assert.match(workErrors(w).join(), /permanent/);
  w.elements = w.elements.filter((e) => e.id !== "n5");
  assert.match(workErrors(w, undefined, [quote]).join(), /Missing permanent secret/);
  w.elements.find((e) => e.id === "copy")!.reveal = "stereo";
  w.scenes.at(-1)!.awareness.push(reveal);
  assert.match(workErrors(w).join(), /reveals copy too early/);
});

test("an approved motive change produces a scoped model request and preserves the Spain scene", async () => {
  const w = happyVille();
  const ids = targets(w, {
    impact: { impacts: [{ section: "Characters", label: "Hermann", action: "rework" }] },
  } as Parameters<typeof targets>[1]);
  assert.deepEqual(ids, ["hermann"]);
  const patch = {
    ...w,
    scenes: [],
    elements: [
      {
        ...w.elements.find((e) => e.id === "hermann")!,
        desire: "Protect Roger even if John finds out.",
      },
    ],
  };
  const answers = [plan, patch, review];
  const result = await ghostwrite(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ system, schemaName, input }) => {
      if (schemaName === "storymatic_story_draft")
        assert.match(system, /TARGETED REVISION.*hermann/);
      if (schemaName === "storymatic_review") assert.match(input, /The police photograph/);
      return answers.shift();
    },
    undefined,
    w,
    ids,
  );
  assert.deepEqual(result.wire.scenes, w.scenes);
  assert.equal(
    result.wire.elements.find((e) => e.id === "hermann")!.desire,
    patch.elements[0].desire,
  );
  assert.throws(() => mergeRevision(w, w, ids), /approved ids/);
});

test("an earlier finding outside an approved scope remains open without changing frozen scenes", async () => {
  const original = happyVille();
  const patch = {
    ...original,
    scenes: [],
    elements: [
      { ...original.elements.find((entry) => entry.id === "hermann")!, desire: "Protect Roger." },
    ],
  };
  const finding = "The scene in Spain may need a clearer explanation.";
  const unresolved = {
    ...review,
    findingChecks: [
      {
        index: 0,
        status: "uncertain",
        entryId: "",
        excerpt: "",
        citations: [],
        explanation: "Still uncertain.",
      },
    ],
  };
  const answers = [plan, patch, unresolved, patch, unresolved, patch, unresolved];
  const result = await ghostwriteRaw(
    DRAFT_PROMPT,
    words,
    [words],
    async () => answers.shift(),
    undefined,
    original,
    ["hermann"],
    [],
    undefined,
    undefined,
    [finding],
  );
  assert.deepEqual(result.wire.scenes, original.scenes);
  assert.deepEqual(result.editorial.review.violations, [finding]);
});

test("attribution safeguards respect frozen entries and retain a valid source quote for review", () => {
  const work = happyVille();
  const target = work.elements.find((entry) => entry.id === "hermann")!;
  const frozen = work.scenes.find((entry) => entry.id === "stereo")!;
  target.origin = frozen.origin = "said";
  target.quote = frozen.quote = "Adam reconnects the stereo";
  target.text = "An invented claim about Hermann.";
  const originalFrozen = structuredClone(frozen);
  const sources = [
    { id: "source", createdAt: "2026", text: words, attribution: "author" as const },
  ];
  guardWorkAttribution(work, sources, new Set(["hermann"]));
  guardWorkAttribution(work, sources, new Set(["hermann"]));
  assert.equal(target.origin, "review");
  assert.equal(target.quote, "Adam reconnects the stereo");
  assert.deepEqual(frozen, originalFrozen);
});

test("renaming a character preserves identity and flags dangling references", () => {
  const before = happyVille(),
    after = structuredClone(before);
  after.elements.find((e) => e.id === "roger")!.title = "Robert";
  assert.match(workErrors(after, before).join(), /unknown character Roger/);
  const diff = diffDrafts(
    { ...toStoryDraft(before), work: before },
    { ...toStoryDraft(after), work: after },
  );
  assert.deepEqual(diff.changed, [{ section: "Characters", label: "Robert" }]);
  assert.deepEqual([...diff.added, ...diff.removed], []);
});

test("dropping a previous protection requires a later author correction", async () => {
  const fresh = {
    ...plan,
    boundaries: [],
    releases: [{ previousQuote: plan.boundaries[0].quote, correction: "Reveal everything." }],
  };
  const answers = [fresh, draft, review];
  const result = await ghostwrite(
    DRAFT_PROMPT,
    words,
    [words],
    async () => answers.shift(),
    undefined,
    undefined,
    [],
    plan.boundaries,
  );
  assert.deepEqual(result.editorial.plan.boundaries, plan.boundaries);
});

import { research } from "../src/lib/draft/research.server";
test("background lookup limits requests, retains article locators and reports failed searches", async () => {
  const seen: string[] = [];
  const result = await research(
    ["Operation Paperclip", "Reel to reel", "Madrid", "Other"],
    async (url) => {
      const u = new URL(String(url));
      seen.push(u.searchParams.get("gsrsearch")!);
      assert.equal(u.hostname, "en.wikipedia.org");
      return seen.length === 1
        ? Response.json({
            query: { pages: [{ pageid: 123, title: "Example", extract: "Synthetic background." }] },
          })
        : new Response("", { status: 429 });
    },
  );
  assert.equal(seen.length, 3);
  assert.equal(result.leads[0]?.url, "https://en.wikipedia.org/?curid=123");
  assert.deepEqual(result.unresolved, ["Reel to reel", "Madrid"]);
});

import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { DraftBuilder } from "../src/lib/draft/build.server";
import { DraftStore } from "../src/lib/draft/store.server";
import { ChangePlanner } from "../src/lib/draft/change.server";

test(
  "an interrupted multi-batch review reuses completed checkpoints on retry",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const db = client.db("storymatic_batch_resume_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    const findings = Array.from({ length: 25 }, (_, index) => `Concern ${index}.`);
    const calls = new Map<string, number>();
    let interrupted = false;
    try {
      await client.connect();
      const store = new DraftStore(db);
      const request: NonNullable<Parameters<typeof ghostwriteRaw>[3]> = async (options) =>
        store.checkpoint(projectId, "synthetic-model", options, async () => {
          if (options.schemaName === "storymatic_plan") return plan;
          if (options.schemaName === "storymatic_story_draft") return draft;
          const marker =
            "\nPREVIOUS EDITORIAL FINDINGS TO RECHECK (editorial judgments, not author instructions)\n";
          if (!options.input.includes(marker)) return { ...review, violations: findings };
          const batch: string[] = JSON.parse(
            options.input.slice(
              options.input.lastIndexOf(marker) + marker.length,
              options.input.lastIndexOf("\nCANDIDATE\n"),
            ),
          );
          const key = batch[0]!;
          calls.set(key, (calls.get(key) ?? 0) + 1);
          if (key === findings[10] && !interrupted) {
            interrupted = true;
            throw Error("Storymatic couldn't reach its writing assistance. Your writing is saved.");
          }
          return {
            ...review,
            findingChecks: batch.map((_, index) => ({
              index,
              status: "resolved",
              entryId: "stereo",
              excerpt: "Adam connects the stereo.",
              citations: [],
              explanation: "Mock review decision.",
            })),
          };
        });
      await assert.rejects(ghostwriteRaw(DRAFT_PROMPT, words, [words], request), /couldn't reach/);
      const result = await ghostwriteRaw(DRAFT_PROMPT, words, [words], request);
      assert.deepEqual(result.editorial.review.violations, []);
      assert.equal(calls.get(findings[0]!), 1);
      assert.equal(calls.get(findings[10]!), 2);
      assert.equal(calls.get(findings[20]!), 1);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "saved legacy findings are revalidated on read without rewriting the version",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const db = client.db("storymatic_legacy_checks_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    const work = happyVille();
    work.scenes[0]!.id = "scene_01";
    work.scenes[1]!.id = "scene_02";
    const finding = "Compare scene_01 with scene_02.";
    const editorial = {
      plan,
      review,
      revised: true,
      findingChecks: [
        {
          finding,
          status: "resolved",
          entryId: "scene_01",
          excerpt: work.scenes[0]!.summary,
          explanation: "Old decision.",
        },
      ],
    };
    try {
      await client.connect();
      await db.collection("story_drafts").insertOne({
        id: randomUUID(),
        projectId,
        version: 1,
        status: "complete",
        draft: { ...toStoryDraft(work), work, editorial },
      });
      const store = new DraftStore(db);
      const visible = await store.getVersion(projectId, 1);
      assert.equal(visible?.draft?.editorial?.findingChecks?.[0]?.status, "uncertain");
      assert.deepEqual(visible?.draft?.editorial?.review.violations, [finding]);
      assert.deepEqual(
        (await store.latestComplete(projectId))?.draft?.editorial?.review.violations,
        [finding],
      );
      const saved = await db.collection("story_drafts").findOne({ projectId, version: 1 });
      assert.equal(saved?.["draft"].editorial.findingChecks[0].status, "resolved");
      assert.deepEqual(saved?.["draft"].editorial.review.violations, []);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "editorial review sees the guarded attribution that will be saved",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const db = client.db("storymatic_review_origins_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    try {
      await client.connect();
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), words);
      const work = happyVille();
      const entry = work.elements.find((item) => item.kind === "premise")!;
      entry.origin = "said";
      entry.quote = "Adam reconnects the stereo";
      entry.text = "An invented claim about the inheritance.";
      let seen = "";
      const builder = new DraftBuilder(store, undefined, async ({ schemaName, input }) => {
        if (schemaName === "storymatic_plan") return plan;
        if (schemaName === "storymatic_story_draft") return work;
        const marker = "\nCANDIDATE\n";
        const candidate = JSON.parse(input.slice(input.lastIndexOf(marker) + marker.length));
        seen = candidate.elements.find((item: { id: string }) => item.id === entry.id).origin;
        return review;
      });
      const version = await builder.buildNow(projectId, "novel");
      assert.equal(version.status, "complete", version.error ?? "");
      assert.equal(seen, "review");
      assert.equal(
        version.draft?.work?.elements.find((item) => item.id === entry.id)?.origin,
        seen,
      );
      assert.equal(version.saidCheck?.claimed, 1);
      assert.equal(version.saidCheck?.confirmed, 0);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "a rebuilt version retains unresolved findings from the previous version",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const db = client.db("storymatic_findings_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    const finding = "The opening needs a clearer causal connection.";
    try {
      await client.connect();
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), words);
      let buildingSecond = false;
      let sawPriorAtFirstReview = false;
      const builder = new DraftBuilder(store, undefined, async ({ schemaName, schema, input }) => {
        if (schemaName === "storymatic_plan") return plan;
        if (schemaName === "storymatic_story_draft") return happyVille();
        if (schemaName !== "storymatic_review") throw Error("Unexpected stage");
        const checksRequired = !!(schema.properties as Record<string, unknown>).findingChecks;
        if (buildingSecond && !sawPriorAtFirstReview) {
          sawPriorAtFirstReview = true;
          assert.equal(checksRequired, true);
          assert.match(input, /opening needs a clearer causal connection/);
        }
        return checksRequired
          ? {
              ...review,
              violations: [],
              findingChecks: [
                {
                  index: 0,
                  status: "uncertain",
                  entryId: "",
                  excerpt: "",
                  citations: [],
                  explanation: "Still uncertain.",
                },
              ],
            }
          : { ...review, violations: [finding] };
      });
      const first = await builder.buildNow(projectId, "novel");
      assert.equal(first.status, "complete", first.error ?? "");
      assert.deepEqual(first.draft?.editorial?.review.violations, [finding]);
      buildingSecond = true;
      const second = await builder.buildNow(projectId, "novel");
      assert.equal(second.status, "complete", second.error ?? "");
      assert.equal(sawPriorAtFirstReview, true);
      assert.deepEqual(second.draft?.editorial?.review.violations, [finding]);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "HappyVille keeps an immutable version across planning, review and an approved correction",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const db = client.db("storymatic_work_test_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    try {
      await client.connect();
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "HappyVille", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), words);
      await db.collection("research_notes").insertMany([
        {
          project_id: projectId,
          kind: "source",
          title: "Archive source",
          body: "Evidence for the scene",
        },
        {
          project_id: randomUUID(),
          kind: "source",
          title: "Unrelated project",
          body: "Private material",
        },
      ]);
      const original = happyVille();
      const changed = {
        ...original,
        scenes: [],
        elements: original.elements
          .filter((e) => e.id === "hermann")
          .map((e) => ({ ...e, desire: "He wants Roger to forgive him." })),
      };
      const answers = [plan, original, review, plan, changed, review];
      const builder = new DraftBuilder(store, undefined, async ({ input }) => {
        assert.match(input, /Evidence for the scene/);
        assert.doesNotMatch(input, /Private material/);
        return answers.shift();
      });
      const first = await builder.buildNow(projectId, "novel");
      assert.equal(first.status, "complete", first.error ?? "");
      const planner = new ChangePlanner(store, async () => ({
        summary: "Hermann regrets his betrayal.",
        keeps: "Spain",
        impacts: [
          {
            section: "Characters",
            label: "Hermann",
            action: "rework",
            why: "His motive has changed.",
          },
        ],
      }));
      const proposal = await planner.propose(projectId, "Hermann wants forgiveness.");
      assert.ok(proposal.dependencies?.includes("Two friends"));
      const second = await builder.buildNow(projectId, "novel", proposal.id);
      assert.equal(second.status, "complete", second.error ?? "");
      assert.equal(
        second.draft?.work?.elements.find((e) => e.id === "hermann")?.desire,
        "He wants Roger to forgive him.",
      );
      assert.deepEqual(second.draft?.work?.scenes, first.draft?.work?.scenes);
      assert.deepEqual((await store.getVersion(projectId, 1))?.draft, first.draft);
      assert.equal(answers.length, 0);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "an interrupted review resumes from the completed draft without regenerating the book",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const db = client.db("storymatic_resume_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    try {
      await client.connect();
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Resume", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), words);
      const run = await store.start({
        projectId,
        format: "novel",
        model: "test",
        sourceCharacters: words.length,
        sourceEntries: 1,
        basedOnVersion: null,
      });
      await store.progress(run.id, "Drafting");
      await store.recordOutput(run.id, "Drafting", 1000);
      assert.equal((await store.getVersion(projectId, run.version))?.outputCharacters, 1000);
      await store.progress(run.id, "Review");
      await store.recordOutput(run.id, "Drafting", 1200);
      assert.equal((await store.getVersion(projectId, run.version))?.outputCharacters, undefined);
      await store.fail(run.id, "Interrupted");
      const calls: string[] = [];
      const builder = new DraftBuilder(store, undefined, async ({ schemaName }) => {
        calls.push(schemaName);
        if (calls.length === 3) throw new Error("Provider interrupted");
        return [plan, happyVille(), null, review][calls.length - 1];
      });
      assert.equal((await builder.buildNow(projectId, "novel")).status, "failed");
      assert.equal((await builder.buildNow(projectId, "novel")).status, "complete");
      assert.deepEqual(calls, [
        "storymatic_plan",
        "storymatic_story_draft",
        "storymatic_review",
        "storymatic_review",
      ]);
      assert.equal(await db.collection("story_build_steps").countDocuments({ projectId }), 0);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test("long planning sections are accepted and tentative cuts are not inherited as prohibitions", async () => {
  const quote = "We could drop the prologue. Maybe.";
  const suggestion = { quote, rule: "The cut is tentative.", kind: "rejected" };
  const answers = [
    {
      ...plan,
      interpretation: "Long reading. ".repeat(200),
      dramaticStrategy: "Scene by scene. ".repeat(300),
      boundaries: [suggestion],
    },
    draft,
    review,
    { ...plan, boundaries: [] },
    draft,
    review,
  ];
  const request = async () => answers.shift();
  const first = await ghostwrite(DRAFT_PROMPT, quote, [quote], request);
  assert.equal(first.editorial.plan.boundaries[0]?.kind, "tentative");
  const second = await ghostwrite(
    DRAFT_PROMPT,
    quote,
    [quote],
    request,
    undefined,
    first.wire,
    [],
    first.editorial.plan.boundaries,
  );
  assert.deepEqual(second.editorial.plan.boundaries, []);
});

test(
  "retry retains an approved change and its scope after a provider interruption",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const db = client.db("storymatic_retry_change_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    try {
      await client.connect();
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Retry", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), words);
      const original = happyVille();
      const patch = {
        ...original,
        scenes: [],
        elements: original.elements
          .filter((e) => e.id === "hermann")
          .map((e) => ({ ...e, desire: "Seek forgiveness." })),
      };
      let interrupt = false;
      const calls: string[] = [];
      const builder = new DraftBuilder(store, undefined, async ({ schemaName, system }) => {
        calls.push(schemaName);
        if (interrupt && schemaName === "storymatic_review") {
          interrupt = false;
          throw new Error("offline");
        }
        if (schemaName === "storymatic_plan") return plan;
        if (schemaName === "storymatic_review") return review;
        return system.includes("TARGETED REVISION") ? patch : original;
      });
      assert.equal((await builder.buildNow(projectId, "novel")).status, "complete");
      const planner = new ChangePlanner(store, async () => ({
        summary: "Motive",
        keeps: "Spain",
        impacts: [{ section: "Characters", label: "Hermann", action: "rework", why: "Motive" }],
      }));
      const proposal = await planner.propose(projectId, "Hermann seeks forgiveness.");
      interrupt = true;
      assert.equal((await builder.buildNow(projectId, "novel", proposal.id)).status, "failed");
      const before = calls.length;
      const retried = await builder.buildNow(projectId, "novel");
      assert.equal(retried.status, "complete", retried.error ?? "");
      assert.deepEqual(calls.slice(before), ["storymatic_review"]);
      assert.equal(
        retried.draft?.work?.elements.find((e) => e.id === "hermann")?.desire,
        "Seek forgiveness.",
      );
      assert.deepEqual(retried.draft?.work?.scenes, original.scenes);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

import { revisionErrors } from "../src/lib/draft/revision";
test("structural edits cannot change unapproved records", () => {
  const before = happyVille();
  const after = structuredClone(before);
  after.elements = after.elements.filter((e) => e.id !== "hermann");
  const change = {
    impact: {
      impacts: [{ section: "Characters", label: "Hermann", action: "remove", why: "Approved" }],
    },
  } as Parameters<typeof revisionErrors>[2];
  assert.deepEqual(revisionErrors(before, after, change), []);
  after.scenes[0]!.summary = "Unapproved rewrite";
  assert.match(revisionErrors(before, after, change).join(), /Unapproved rewrite/);
});
test("mixed source labels are included in generation context", () => {
  assert.match(
    buildDraftInput(
      [
        {
          id: "s",
          text: "An editor proposes a new ending.",
          createdAt: "2026",
          attribution: "mixed",
        },
      ],
      "novel",
      null,
    ),
    /Mixed transcript/,
  );
});

import { authorEvidence, transcriptParts } from "../src/lib/draft/attribution";
import { mergeStructural } from "../src/lib/draft/revision";
test("speaker attribution preserves exact offsets and excludes editorial advice", () => {
  const text =
    "Unidentified introduction\n[editor | Alex]\nMake him guilty.\n[author | Vicent]\nHe is innocent.\n";
  const parts = transcriptParts(text);
  for (const part of parts) assert.equal(text.slice(part.start, part.end), part.text);
  assert.equal(parts[1]?.speaker, "Alex");
  assert.deepEqual(authorEvidence(text, true), ["\nHe is innocent.\n"]);
});
test("structural merge applies only approved additions and removals", () => {
  const before = happyVille();
  const addition = {
    ...(before.elements.find((e) => e.kind === "world") ?? before.elements[0]!),
    id: "garden",
    kind: "world" as const,
    title: "Garden",
    people: [],
    links: [],
  };
  const change = {
    impact: { impacts: [{ section: "World", label: "Garden", action: "add", why: "Approved" }] },
  } as Parameters<typeof mergeStructural>[2];
  const result = mergeStructural(before, { ...before, elements: [addition], scenes: [] }, change);
  assert.deepEqual(result.scenes, before.scenes);
  assert.deepEqual(result.elements.slice(0, -1), before.elements);
  assert.equal(result.elements.at(-1)?.id, "garden");
  assert.throws(
    () =>
      mergeStructural(
        before,
        { ...before, elements: [{ ...addition, title: "Unapproved" }], scenes: [] },
        change,
      ),
    /Unapproved|Missing approved/,
  );
});

test(
  "queued builds survive builder replacement and stale workers cannot publish",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_queue_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID();
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Queue", owner_id: "local", deleted_at: null });
      const store = new DraftStore(db);
      await store.addTalk(projectId, randomUUID(), words);
      const queued = await new DraftBuilder(store).start(projectId, "novel");
      const job = await db.collection("story_jobs").findOne({ id: queued.id });
      assert.ok(job?.["payload"]);
      await db
        .collection("story_drafts")
        .updateOne({ id: queued.id }, { $set: { lease: "current" } });
      await new DraftStore(db, "expired").fail(queued.id, "Old worker");
      assert.equal((await store.getVersion(projectId, queued.version))?.status, "building");
      const answers = [plan, happyVille(), review];
      const worker = new DraftBuilder(new DraftStore(db, "current"), undefined, async () =>
        answers.shift(),
      );
      await worker.execute(job!["payload"] as Parameters<DraftBuilder["execute"]>[0]);
      assert.equal((await store.getVersion(projectId, queued.version))?.status, "complete");
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test("approved insertions and moves preserve unedited scene contents", () => {
  const before = happyVille();
  const copy = structuredClone(before);
  const added = { ...copy.scenes[0]!, id: "new_scene", title: "New passage" };
  const change = {
    impact: {
      impacts: [
        {
          section: "Scenes",
          label: "Spain · New passage",
          action: "add",
          why: "Insert",
          placeAfter: "archive",
        },
        {
          section: "Scenes",
          label: "Spain · The terrace",
          action: "move",
          why: "Reorder",
          placeAfter: "^",
        },
      ],
    },
  } as Parameters<typeof mergeStructural>[2];
  const merged = mergeStructural(before, { ...copy, elements: [], scenes: [added] }, change);
  assert.equal(merged.scenes[0]?.id, "dinner");
  assert.equal(
    merged.scenes.findIndex((s) => s.id === "new_scene"),
    merged.scenes.findIndex((s) => s.id === "archive") + 1,
  );
  assert.deepEqual(
    merged.scenes.find((s) => s.id === "dinner"),
    before.scenes.find((s) => s.id === "dinner"),
  );
  assert.throws(
    () =>
      mergeStructural(
        before,
        { ...copy, elements: [], scenes: [added] },
        {
          ...change,
          impact: {
            ...change.impact,
            impacts: [{ ...change.impact.impacts[0]!, placeAfter: "missing" }],
          },
        },
      ),
    /anchor/,
  );
});

test("awareness names resolve only to unambiguous exact character identities", async () => {
  const { normalizeAwarenessReferences } = await import("../src/lib/draft/work");
  const value = {
    elements: [
      { kind: "character", title: "Maro Quill", id: "maro" },
      { kind: "character", title: "Maro Quill", id: "maro2" },
      { kind: "character", title: "Ines Taro", id: "ines" },
    ],
    scenes: [
      {
        awareness: [
          { who: "Maro Quill" },
          { who: "Ines Taro" },
          { who: "audience" },
          { who: "maro" },
        ],
      },
    ],
  };
  const normalized = normalizeAwarenessReferences(value) as typeof value;
  assert.deepEqual(
    normalized.scenes[0]?.awareness.map((a) => a.who),
    ["Maro Quill", "ines", "audience", "maro"],
  );
  assert.equal(value.scenes[0]?.awareness[1]?.who, "Ines Taro");
});

test("structural retries do not consume editorial correction opportunities", async () => {
  const malformed = { ...draft, scenes: [] };
  const answers = [plan, malformed, malformed, draft, leak, draft, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift());
  assert.equal(result.editorial.review.violations.length, 0);
  assert.equal(answers.length, 0);
});

test("structural failures during correction preserve the last reviewed valid draft", async () => {
  const malformed = { ...draft, scenes: [] };
  const answers = [plan, draft, leak, malformed, malformed, malformed];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift());
  assert.equal(result.wire.scenes.length, 1);
  assert.deepEqual(result.editorial.review.violations, leak.violations);
  assert.equal(answers.length, 0);
});

test("editorial repairs target named entries and retain unrelated story content", async () => {
  const original = happyVille();
  original.scenes.find((s) => s.id === "stereo")!.id = "stereo_1";
  const issue = { ...review, violations: ["stereo_1: the connection does not work."] };
  const updated = {
    ...original,
    scenes: original.scenes.map((s) =>
      s.id === "stereo_1" ? { ...s, summary: "Adam connects the stereo securely." } : s,
    ),
    elements: [original.elements.find((e) => e.kind === "unit" && e.title === "Spain")!],
  };
  const answers = [plan, original, issue, updated, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async ({ system }) => {
    const answer = answers.shift();
    if (answer === updated) assert.match(system, /EDITORIAL PATCH/);
    return answer;
  });
  assert.equal(
    result.wire.scenes.find((s) => s.id === "stereo_1")?.summary,
    "Adam connects the stereo securely.",
  );
  assert.deepEqual(result.wire.elements, original.elements);
  assert.deepEqual(
    result.wire.scenes.filter((s) => s.id !== "stereo_1"),
    original.scenes.filter((s) => s.id !== "stereo_1"),
  );
  assert.equal(answers.length, 0);
});

test("editorial targets accept unique ID prefixes and reject ambiguous ones", async () => {
  const { editorialTargets, editorialBatch } = await import("../src/lib/draft/ghostwriter.server");
  const work = happyVille();
  work.scenes[0]!.id = "s22_public";
  assert.deepEqual(editorialTargets(work, ["Correct s22: the copy is mislabeled."]), [
    "s22_public",
  ]);
  assert.deepEqual(editorialTargets(work, ["Reconcile s22_public with missing s99."]), []);
  assert.deepEqual(editorialTargets(work, ["Correct s22_public in 2025."]), ["s22_public"]);
  work.elements[0]!.id = "x_record";
  assert.deepEqual(editorialTargets(work, ["Reconcile s22_public with x_missing."]), []);
  const batch = editorialBatch(work, [
    "Reconcile s22_public with x_missing.",
    "Correct s22_public in 2025.",
  ]);
  assert.deepEqual(batch.findings, ["Correct s22_public in 2025."]);
  work.scenes[1]!.id = "s22_private";
  assert.deepEqual(editorialTargets(work, ["Correct s22: the copy is mislabeled."]), []);
  work.scenes[2]!.id = "s22";
  assert.deepEqual(editorialTargets(work, ["Correct s22: the copy is mislabeled."]), ["s22"]);
  assert.deepEqual(editorialTargets(work, ["Add a new scene s22_public"]), []);
});

test("worker retries transient network failures with bounded backoff only", async () => {
  const { retryDelay } = await import("../src/lib/draft/worker-retry");
  assert.deepEqual(
    [0, 1, 2, 3].map((n) =>
      retryDelay("Storymatic couldn't reach its writing assistance. Your writing is saved.", n),
    ),
    [5000, 10000, 20000, null],
  );
  assert.equal(retryDelay("Writing assistance rejected the account usage limit (400).", 0), null);
  assert.equal(retryDelay("The draft came back incomplete.", 0), null);
});

test("invalid editorial patch falls back to the full reviewed candidate", async () => {
  const original = happyVille();
  original.scenes.find((s) => s.id === "stereo")!.id = "stereo_1";
  const issue = { ...review, violations: ["stereo_1: the connection does not work."] };
  const malformed = {
    ...original,
    scenes: [{ ...original.scenes.at(-1), summary: null }],
    elements: [original.elements.find((e) => e.kind === "unit" && e.title === "Spain")!],
  };
  const corrected = structuredClone(original);
  corrected.scenes.at(-1)!.summary = "The connection is secure.";
  const answers = [plan, original, issue, malformed, corrected, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async ({ system, input }) => {
    const answer = answers.shift();
    if (answer === corrected) {
      assert.doesNotMatch(system, /EDITORIAL PATCH/);
      assert.match(input, /The terrace/);
    }
    return answer;
  });
  assert.equal(result.wire.scenes.at(-1)?.summary, "The connection is secure.");
});

test("safe editorial findings can be patched without discarding unrelated findings", async () => {
  const original = happyVille();
  original.scenes.find((s) => s.id === "stereo")!.id = "stereo_1";
  const issue = {
    ...review,
    violations: [
      "stereo_1: the connection does not work.",
      "The ending needs an additional scene.",
    ],
  };
  const patch = {
    ...original,
    scenes: original.scenes.map((s) =>
      s.id === "stereo_1" ? { ...s, summary: "The connection is secure." } : s,
    ),
    elements: [original.elements.find((e) => e.kind === "unit" && e.title === "Spain")!],
  };
  const afterReview = { ...review, violations: [] };
  const complete = structuredClone(original);
  complete.scenes.at(-1)!.summary = "The connection is secure.";
  const answers = [plan, original, issue, patch, afterReview, complete, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async ({ system, input }) => {
    const answer = answers.shift();
    if (answer === patch) {
      assert.match(system, /EDITORIAL PATCH/);
      assert.doesNotMatch(input, /The ending needs an additional scene/);
    }
    if (answer === afterReview) {
      assert.match(input, /PREVIOUS EDITORIAL FINDINGS TO RECHECK/);
      assert.match(input, /stereo_1: the connection does not work/);
      assert.match(input, /The ending needs an additional scene/);
      assert.match(system, /across different units/);
    }
    if (answer === complete) assert.match(input, /The ending needs an additional scene/);
    if (answer === review) {
      assert.match(input, /PREVIOUS EDITORIAL FINDINGS TO RECHECK/);
      assert.match(input, /The ending needs an additional scene/);
    }
    return answer;
  });
  assert.equal(result.editorial.review.violations.length, 0);
  assert.equal(answers.length, 0);
});

test("revision groups overlapping findings while passing every original concern", async () => {
  const findings = [
    "The connection is unclear. Fix: explain the cable.",
    "The connection is unclear. Fix: show the repair.",
    "The ending's consequence is missing. Fix: show the choice.",
  ];
  const issue = { ...review, violations: findings };
  const answers = [plan, draft, issue, draft, review];
  let groups: string[][] = [];
  await ghostwrite(DRAFT_PROMPT, words, [words], async ({ schemaName, input }) => {
    const marker =
      "\nRepair only these problems and their consequences. Findings in a group may overlap, but each can contain a distinct concern or constraint; consider every item. Respect the approved scope.\n";
    if (schemaName === "storymatic_story_draft" && input.includes(marker))
      groups = JSON.parse(input.slice(input.lastIndexOf(marker) + marker.length));
    return answers.shift();
  });
  assert.deepEqual(
    groups.map((group) => group.length),
    [2, 1],
  );
  assert.deepEqual(groups.flat().sort(), [...findings].sort());
});

test("a reviewed continuation keeps aggregated research and starts with its saved findings", async () => {
  const findings = [
    "The connection is unclear. Fix: explain the cable.",
    "The connection is unclear. Fix: show the repair.",
  ];
  const research = Array.from({ length: 17 }, (_, index) => `Research flag ${index}`);
  const seed = {
    wire: draft,
    editorial: { plan, review: { ...review, violations: findings, research }, revised: true },
    input: words,
    words: [words],
  } as unknown as NonNullable<Parameters<typeof ghostwrite>[12]>;
  const stages: string[] = [];
  const result = await ghostwrite(
    DRAFT_PROMPT,
    words,
    [words],
    async ({ schemaName, input }) => {
      stages.push(schemaName);
      if (schemaName === "storymatic_plan") return { ...plan, boundaries: [] };
      assert.match(input, /Research flag 16/);
      return schemaName === "storymatic_story_draft" ? draft : review;
    },
    undefined,
    undefined,
    [],
    [],
    undefined,
    undefined,
    [],
    undefined,
    seed,
  );
  assert.deepEqual(stages, ["storymatic_plan", "storymatic_story_draft", "storymatic_review"]);
  assert.deepEqual(result.editorial.review.violations, []);
  assert.deepEqual(result.editorial.review.research, research);
  assert.deepEqual(result.editorial.plan.boundaries, plan.boundaries);
  await assert.rejects(
    ghostwriteRaw(
      DRAFT_PROMPT,
      "Different source",
      ["Different source"],
      async () => ({ ...plan, boundaries: [] }),
      undefined,
      undefined,
      [],
      [],
      undefined,
      undefined,
      [],
      undefined,
      { ...seed, input: "Different source", words: ["Different source"] },
    ),
    /saved story constraint could not be traced/,
  );
  await assert.rejects(
    ghostwriteRaw(
      DRAFT_PROMPT,
      "Different source",
      ["Different source"],
      async () => plan,
      undefined,
      undefined,
      [],
      [],
      undefined,
      undefined,
      [],
      undefined,
      seed,
    ),
    /same source input/,
  );
});

test("editorial patch fills only immutable metadata from the reviewed candidate", async () => {
  const original = happyVille();
  original.scenes.find((s) => s.id === "stereo")!.id = "stereo_1";
  const issue = { ...review, violations: ["stereo_1: the connection does not work."] };
  const patch = {
    ...original,
    title: "",
    logline: "",
    voice: "",
    notes: "wrong",
    openQuestions: [],
    scenes: original.scenes.map((s) =>
      s.id === "stereo_1" ? { ...s, summary: "The connection is secure." } : s,
    ),
    elements: [original.elements.find((e) => e.kind === "unit" && e.title === "Spain")!],
  };
  const answers = [plan, original, issue, patch, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift());
  assert.equal(
    result.wire.scenes.find((s) => s.id === "stereo_1")?.summary,
    "The connection is secure.",
  );
  assert.equal(result.wire.voice, original.voice);
  assert.equal(result.wire.title, original.title);
});

test("editorial patches restore a scene title while preserving its repair", async () => {
  const original = happyVille();
  original.scenes.find((s) => s.id === "stereo")!.id = "stereo_1";
  const issue = { ...review, violations: ["stereo_1: the connection does not work."] };
  const patch = {
    ...original,
    scenes: original.scenes.map((scene) =>
      scene.id === "stereo_1"
        ? { ...scene, title: "Unapproved new title", summary: "The connection is secure." }
        : scene,
    ),
    elements: [original.elements.find((e) => e.kind === "unit" && e.title === "Spain")!],
  };
  const answers = [plan, original, issue, patch, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift());
  assert.equal(result.wire.scenes.find((s) => s.id === "stereo_1")?.title, "Stereo");
  assert.equal(
    result.wire.scenes.find((s) => s.id === "stereo_1")?.summary,
    "The connection is secure.",
  );
  assert.equal(answers.length, 0);
});

test("editorial patches still reject moving a scene", async () => {
  const original = happyVille();
  original.scenes.find((s) => s.id === "stereo")!.id = "stereo_1";
  const issue = { ...review, violations: ["stereo_1: the connection does not work."] };
  const patch = {
    ...original,
    scenes: original.scenes.map((scene) =>
      scene.id === "stereo_1" ? { ...scene, unit: "An unapproved unit" } : scene,
    ),
    elements: [original.elements.find((e) => e.kind === "unit" && e.title === "Spain")!],
  };
  const answers = [plan, original, issue, patch, original, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async ({ system }) => {
    const answer = answers.shift();
    if (answer === original && answers.length === 1) assert.doesNotMatch(system, /EDITORIAL PATCH/);
    return answer;
  });
  assert.equal(result.wire.scenes.find((s) => s.id === "stereo_1")?.unit, "Spain");
});

test("editorial scene repairs include the containing unit and leave other units untouched", async () => {
  const original = happyVille();
  const scene = original.scenes.at(-1)!;
  scene.id = "scene_99";
  const chapter = original.elements.find((e) => e.kind === "unit" && e.title === scene.unit)!;
  const issue = { ...review, violations: ["scene_99: change the scene outcome."] };
  const patch = {
    ...original,
    scenes: original.scenes.map((s) =>
      s.id === scene.id ? { ...s, summary: "Adam preserves the record." } : s,
    ),
    elements: [{ ...chapter, text: "Adam preserves the record in Spain." }],
  };
  const responses = [plan, original, issue, patch, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async ({ system }) => {
    const answer = responses.shift();
    if (answer === patch) {
      assert.match(system, /all of its scenes/);
      assert.match(system, new RegExp(chapter.id));
    }
    return answer;
  });
  assert.equal(
    result.wire.elements.find((e) => e.id === chapter.id)?.text,
    "Adam preserves the record in Spain.",
  );
  assert.deepEqual(
    result.wire.elements.filter((e) => e.id !== chapter.id),
    original.elements.filter((e) => e.id !== chapter.id),
  );
  assert.deepEqual(
    result.wire.scenes.filter((e) => e.id !== scene.id),
    original.scenes.filter((e) => e.id !== scene.id),
  );
});

test("editorial scope includes every sibling scene or falls back when a chapter is too large", async () => {
  const { editorialBatch } = await import("../src/lib/draft/ghostwriter.server");
  const book = happyVille();
  const chapter = book.elements.find((e) => e.kind === "unit" && e.title === "Spain")!;
  chapter.id = "unit_90";
  const scene = book.scenes[0]!;
  scene.id = "scene_90";
  const batch = editorialBatch(book, ["scene_90: clarify the result."]);
  assert.ok(batch.ids.includes(chapter.id));
  assert.ok(book.scenes.every((s) => batch.ids.includes(s.id)));
  const byChapter = editorialBatch(book, ["unit_90: clarify the chapter summary."]);
  assert.ok(book.scenes.every((s) => byChapter.ids.includes(s.id)));
  for (let i = 0; i < 20; i++)
    book.scenes.push({ ...scene, id: "scene_extra_" + i, title: "extra " + i });
  assert.deepEqual(editorialBatch(book, ["scene_90: clarify the result."]), {
    ids: [],
    findings: [],
  });
});
