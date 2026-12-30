import test from "node:test";
import assert from "node:assert/strict";
import { ghostwrite } from "../src/lib/draft/ghostwriter.server";
import { DRAFT_PROMPT, buildDraftInput } from "../src/lib/draft/build.server";
import { toStoryDraft } from "../src/lib/draft/model";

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
  const { editorialTargets } = await import("../src/lib/draft/ghostwriter.server");
  const work = happyVille();
  work.scenes[0]!.id = "s22_public";
  assert.deepEqual(editorialTargets(work, ["Correct s22: the copy is mislabeled."]), [
    "s22_public",
  ]);
  work.scenes[1]!.id = "s22_private";
  assert.deepEqual(editorialTargets(work, ["Correct s22: the copy is mislabeled."]), []);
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
    if (answer === complete) assert.match(input, /The ending needs an additional scene/);
    return answer;
  });
  assert.equal(result.editorial.review.violations.length, 0);
  assert.equal(answers.length, 0);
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

test("editorial patches cannot silently rename or move a targeted scene", async () => {
  const original = happyVille();
  original.scenes.find((s) => s.id === "stereo")!.id = "stereo_1";
  const issue = { ...review, violations: ["stereo_1: the connection does not work."] };
  const patch = {
    ...original,
    scenes: [
      { ...original.scenes.find((s) => s.id === "stereo_1")!, title: "Unapproved new title" },
    ],
    elements: [original.elements.find((e) => e.kind === "unit" && e.title === "Spain")!],
  };
  const answers = [plan, original, issue, patch, original, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async ({ system }) => {
    const answer = answers.shift();
    if (answer === original && answers.length === 1) assert.doesNotMatch(system, /EDITORIAL PATCH/);
    return answer;
  });
  assert.equal(result.wire.scenes.find((s) => s.id === "stereo_1")?.title, "Stereo");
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
