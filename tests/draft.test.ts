import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import {
  allElements,
  draftCompletenessErrors,
  resolution,
  toStoryDraft,
  verifyOrigins,
  wireDraftSchema,
  type WireDraft,
} from "../src/lib/draft/model";
import { diffDrafts } from "../src/lib/draft/diff";
import { ChangePlanner } from "../src/lib/draft/change.server";
import { unitBrief } from "../src/lib/draft/brief";
import { buildMemory, short } from "../src/lib/draft/memory";
import { buildDraftInput, DraftBuilder } from "../src/lib/draft/build.server";
import { DraftConflict, DraftStore } from "../src/lib/draft/store.server";

const AUTHOR =
  "Mara, the lock keeper, delayed the flood warning to protect her sister Elena. Elena believes the key was lost.";

const element = (
  kind: WireDraft["elements"][number]["kind"],
  title: string,
  origin: "said" | "deduced" | "invented" = "invented",
  quote = "",
  extra: Partial<WireDraft["elements"][number]> = {},
): WireDraft["elements"][number] => ({
  kind,
  title,
  text: `${title} text`,
  detail: "",
  people: [],
  origin,
  quote,
  ...extra,
});

const wire = (): WireDraft => ({
  title: "The Flood Ledger",
  logline: "A lock keeper's old lie surfaces with the spring flood.",
  notes: "I invented the town council.",
  elements: [
    element("premise", "Premise", "said", "delayed the flood warning"),
    element("ending", "Ending", "invented"),
    element("ending_alternative", "Mara confesses"),
    // Typographic quotes and different spacing still match the author's words.
    element("character", "Mara", "said", "“Mara,  the lock keeper”", {
      detail: "From silence to confession",
    }),
    // Claimed as said, but the quote is not in the author's words: must be downgraded.
    element("character", "Elena", "said", "Elena is a schoolteacher"),
    element("secret", "The delayed warning", "deduced", "should be dropped", { people: ["Mara"] }),
    element("main_plot", "The key", "invented", "", { detail: "The key is found" }),
    element("unit", "Chapter 1: High Water"),
  ],
  scenes: [
    {
      unit: "chapter 1: high water",
      title: "The gate",
      summary: "Elena searches for the key.",
      pov: "Elena",
      people: ["Elena"],
      threads: ["The key"],
      knowledge: "Elena does not know about the delay.",
      origin: "invented",
      quote: "",
    },
    {
      unit: "Chapter 9: Missing",
      title: "Orphan scene",
      summary: "A scene whose unit title didn't match.",
      pov: "Mara",
      people: [],
      threads: [],
      knowledge: "",
      origin: "invented",
      quote: "",
    },
  ],
  openQuestions: [{ question: "Does Mara confess?", why: "It decides the ending.", options: [] }],
});

test("the flat model output converts to a typed draft without losing scenes", () => {
  assert.equal(wireDraftSchema.safeParse(wire()).success, true);
  const draft = toStoryDraft(wire());
  assert.equal(draft.premise.title, "Premise");
  assert.deepEqual(draft.ending.alternatives, ["Mara confesses text"]);
  assert.equal(draft.characters[0]?.arc, "From silence to confession");
  assert.deepEqual(draft.secrets[0]?.knownBy, ["Mara"]);
  assert.equal(draft.threads[0]?.kind, "main");
  assert.equal(draft.structure[0]?.scenes[0]?.title, "The gate", "unit matching ignores case");
  assert.equal(draft.structure[1]?.title, "Chapter 9: Missing", "unmatched scenes are kept");
  assert.equal(draft.structure.flatMap((unit) => unit.scenes).length, 2);
});

test("draft completeness rejects missing essentials and unplaced scenes", () => {
  const draft = wire();
  assert.ok(draftCompletenessErrors(draft).some((error) => error.includes("unplaced")));
  draft.scenes.pop();
  assert.deepEqual(draftCompletenessErrors(draft), []);
  draft.elements = draft.elements.filter((element) => element.kind !== "ending");
  assert.ok(draftCompletenessErrors(draft).some((error) => error.includes("ending")));
  draft.scenes = [];
  assert.ok(draftCompletenessErrors(draft).some((error) => error.includes("no scenes")));
});

test("'you said it' requires an exact quote from the author's words", () => {
  const draft = verifyOrigins(toStoryDraft(wire()), AUTHOR);
  assert.equal(draft.premise.origin, "review");
  assert.equal(
    draft.characters[0]?.origin,
    "review",
    "typographic quotes and spacing are normalized",
  );
  assert.equal(draft.characters[1]?.origin, "review", "an invented quote needs review");
  assert.equal(draft.characters[1]?.quote, "");
  assert.equal(draft.secrets[0]?.quote, "", "only 'said' elements keep quotes");
  const counts = resolution(allElements(draft));
  assert.equal(counts.said + counts.deduced + counts.invented + counts.review, counts.total);
  assert.equal(counts.said, 0);
});

test("the build input carries every part of the author's words and the previous draft", () => {
  const sources = [
    { id: "a", text: "First part about Mara.", createdAt: "2026-11-01T10:00:00.000Z" },
    { id: "b", text: "Second part: the ending changes.", createdAt: "2026-11-02T10:00:00.000Z" },
  ];
  const first = buildDraftInput(sources, "series", null);
  assert.match(first, /FORMAT: television series/);
  assert.match(first, /First part about Mara\.[\s\S]*Second part: the ending changes\./);
  assert.doesNotMatch(first, /PREVIOUS DRAFT/);
  const next = buildDraftInput(sources, "novel", toStoryDraft(wire()));
  assert.match(next, /PREVIOUS DRAFT/);
  assert.match(next, /The Flood Ledger/);
});

test(
  "draft builds are saved as versions built from everything the author said",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const database = client.db(`storymatic_draft_test_${randomUUID().replaceAll("-", "")}`);
    const projectId = randomUUID();
    try {
      await client.connect();
      await database
        .collection("projects")
        .insertOne({ id: projectId, owner_id: "local", deleted_at: null, title: "Flood" });
      // An earlier Develop message counts as the author's words too.
      await database.collection("book_engines").insertOne({
        _id: projectId as never,
        turns: [
          {
            id: randomUUID(),
            text: "Mara, the lock keeper",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      });
      const store = new DraftStore(database);
      const inputs: string[] = [];
      let fail = false;
      const builder = new DraftBuilder(store, async (_system, input) => {
        inputs.push(input);
        if (fail) throw new Error("The model was unavailable.");
        const draft = wire();
        draft.scenes.pop();
        return draft;
      });

      await assert.rejects(
        new DraftBuilder(new DraftStore(database)).buildNow(randomUUID(), "novel"),
        /Project not found/,
      );

      const talkId = randomUUID();
      await store.addTalk(projectId, talkId, AUTHOR);
      await store.addTalk(projectId, talkId, "a retried request must not duplicate or replace");
      assert.equal((await store.listTalk(projectId)).length, 1);
      assert.equal((await store.listTalk(projectId))[0]?.text, AUTHOR);
      assert.equal((await store.authorSources(projectId)).length, 2);

      const first = await builder.buildNow(projectId, "novel");
      assert.equal(first.status, "complete");
      assert.deepEqual(first.saidCheck, { claimed: 3, confirmed: 0 });
      assert.equal(first.version, 1);
      assert.equal(first.basedOnVersion, null);
      assert.equal(first.sourceEntries, 2);
      assert.equal(first.draft?.characters[1]?.origin, "review");
      assert.match(inputs[0]!, /Mara, the lock keeper[\s\S]*delayed the flood warning/);

      await store.addTalk(projectId, randomUUID(), "Actually, Elena knew all along.");
      const second = await builder.buildNow(projectId, "film");
      assert.equal(second.version, 2);
      assert.equal(second.basedOnVersion, 1);
      assert.match(inputs[1]!, /PREVIOUS DRAFT[\s\S]*The Flood Ledger/);
      assert.match(inputs[1]!, /Elena knew all along/);

      await store.start({
        projectId,
        format: "novel",
        model: "test",
        sourceCharacters: 1,
        sourceEntries: 1,
        basedOnVersion: 2,
      });
      await assert.rejects(builder.buildNow(projectId, "novel"), DraftConflict);
      await database
        .collection("story_drafts")
        .updateOne({ projectId, version: 3 }, { $set: { createdAt: "2026-01-01T00:00:00.000Z" } });

      fail = true;
      const failed = await builder.buildNow(projectId, "novel");
      assert.equal(failed.version, 4, "an interrupted build no longer blocks a new one");
      assert.equal(failed.status, "failed");
      assert.equal(failed.error, "The model was unavailable.");
      assert.equal((await store.latestComplete(projectId))?.version, 2);
      assert.deepEqual(
        (await store.listVersions(projectId)).map((version) => [
          version.version,
          "draft" in version,
        ]),
        [
          [4, false],
          [3, false],
          [2, false],
          [1, false],
        ],
      );
    } finally {
      await database.dropDatabase();
      await client.close();
    }
  },
);

test("diffDrafts reports what a new version added, changed, removed and sharpened", () => {
  const before = verifyOrigins(toStoryDraft(wire()), AUTHOR); // Elena: deduced
  const after = structuredClone(before);
  after.characters[0]!.arc = "From silence to exile"; // changed
  after.characters[1]!.origin = "said"; // sharpened (content same)
  after.characters.push({
    name: "Tomas",
    description: "The ferryman",
    arc: "",
    origin: "invented",
    quote: "",
  }); // added
  after.threads.pop(); // removed
  const diff = diffDrafts(before, after);
  assert.deepEqual(diff.added, [{ section: "Characters", label: "Tomas" }]);
  assert.deepEqual(diff.changed, [{ section: "Characters", label: "Mara" }]);
  assert.deepEqual(diff.removed, [{ section: "Plots", label: "The key" }]);
  assert.deepEqual(diff.sharpened, [{ section: "Characters", label: "Elena" }]);
  const same = diffDrafts(before, structuredClone(before));
  assert.equal(same.added.length + same.changed.length + same.removed.length, 0);
});

test("memory layers grow with resolution and always keep the author's words", () => {
  const draft = verifyOrigins(toStoryDraft(wire()), AUTHOR);
  const fundamental = buildMemory(draft, "fundamental");
  const summary = buildMemory(draft, "summary");
  const focus = buildMemory(draft, "focus", "chapter 1: HIGH WATER");
  assert.ok(fundamental.text.length < summary.text.length);
  assert.ok(summary.text.length < focus.text.length);
  for (const memory of [fundamental, summary, focus]) {
    assert.match(memory.text, /THE AUTHOR'S OWN WORDS[\s\S]*delayed the flood warning/);
    assert.match(memory.text, /SECRET The delayed warning/);
  }
  assert.doesNotMatch(fundamental.text, /UNIT Chapter 1/);
  assert.match(summary.text, /UNIT Chapter 1: High Water/);
  assert.doesNotMatch(summary.text, /KNOWLEDGE:/);
  assert.match(focus.text, /KNOWLEDGE: Elena does not know about the delay/);
  assert.ok(fundamental.omitted.length > 0, "a layer says what it left out");
  assert.equal(
    buildMemory(draft, "focus").omitted.at(-1),
    "no unit was chosen, so no scene detail",
  );
  assert.equal(short("First one. Second one.", 160), "First one.");
  assert.ok(short("x".repeat(500), 50).length <= 50);
});

test(
  "a fundamental change is analysed first and only rebuilt after approval",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const database = client.db(`storymatic_change_test_${randomUUID().replaceAll("-", "")}`);
    const projectId = randomUUID();
    try {
      await client.connect();
      await database
        .collection("projects")
        .insertOne({ id: projectId, owner_id: "local", deleted_at: null, title: "Flood" });
      const store = new DraftStore(database);
      const inputs: string[] = [];
      const builder = new DraftBuilder(store, async (_system, input) => {
        inputs.push(input);
        const draft = wire();
        draft.scenes.pop();
        return draft;
      });
      const impact = {
        summary: "Mara no longer lies.",
        keeps: "Elena and the flood stay.",
        impacts: [
          { section: "Secrets", label: "The delayed warning", action: "remove", why: "No delay." },
        ],
      };
      const planner = new ChangePlanner(store, async () => impact);

      await assert.rejects(planner.propose(projectId, "Mara never lied"), /Build a draft first/);
      await store.addTalk(projectId, randomUUID(), AUTHOR);
      await builder.buildNow(projectId, "film");

      const proposal = await planner.propose(projectId, "Mara never lied: she lost the key.");
      assert.equal(proposal.status, "proposed");
      assert.equal(proposal.basedOnVersion, 1);
      assert.equal((await store.listVersions(projectId)).length, 1, "analysis builds nothing");
      assert.equal((await store.listTalk(projectId)).length, 1, "and saves no words yet");

      const second = await builder.buildNow(projectId, "film", proposal.id);
      assert.equal(second.version, 2);
      assert.equal(second.status, "complete");
      assert.match(inputs.at(-1)!, /APPROVED CHANGE[\s\S]*Mara never lied: she lost the key\./);
      assert.match(inputs.at(-1)!, /The delayed warning/);
      assert.equal((await store.getChange(projectId, proposal.id))?.status, "applied");
      assert.ok(
        (await store.authorSources(projectId)).some((s) => s.text.includes("she lost the key")),
        "the change is kept verbatim as the author's words",
      );
      await assert.rejects(builder.buildNow(projectId, "film", proposal.id), DraftConflict);

      const stale = await planner.propose(projectId, "Elena is the lock keeper.");
      await builder.buildNow(projectId, "film"); // the draft moves on: version 3
      await assert.rejects(builder.buildNow(projectId, "film", stale.id), /changed since/);

      const dropped = await planner.propose(projectId, "Never mind this one.");
      await planner.discard(projectId, dropped.id);
      await assert.rejects(builder.buildNow(projectId, "film", dropped.id), DraftConflict);
    } finally {
      await database.dropDatabase();
      await client.close();
    }
  },
);

test("a unit brief for Draften carries scenes, viewpoint, knowledge and the secrets to protect", () => {
  const draft = verifyOrigins(toStoryDraft(wire()), AUTHOR);
  const brief = unitBrief(draft, "chapter 1: high water", "novel");
  assert.match(brief, /^# The Flood Ledger — Chapter 1: High Water/);
  assert.match(brief, /This is the opening\./);
  assert.match(brief, /### 1\. The gate[\s\S]*Viewpoint: Elena/);
  assert.match(brief, /do not reveal yet: Elena does not know about the delay\./);
  assert.match(brief, /## Plots in play[\s\S]*The key/);
  assert.doesNotMatch(brief, /\n\n\n/);
  assert.throws(() => unitBrief(draft, "Chapter 99", "novel"), /No unit called/);
});

test(
  "the draft learns from written pages only through updates the author ticks",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    const database = client.db(`storymatic_learn_test_${randomUUID().replaceAll("-", "")}`);
    const projectId = randomUUID();
    try {
      await client.connect();
      await database
        .collection("projects")
        .insertOne({ id: projectId, owner_id: "local", deleted_at: null, title: "Flood" });
      const store = new DraftStore(database);
      const inputs: string[] = [];
      const builder = new DraftBuilder(store, async (_system, input) => {
        inputs.push(input);
        const draft = wire();
        draft.scenes.pop();
        return draft;
      });
      const readInputs: string[] = [];
      const planner = new ChangePlanner(store, async (_system, input) => {
        readInputs.push(input);
        return {
          summary: "Elena is braver on the page.",
          keeps: "The flood.",
          impacts: [
            { section: "Characters", label: "Elena", action: "rework", why: "She opens the gate." },
            {
              section: "Characters",
              label: "Mara",
              action: "diverges",
              why: "She laughs. Growth?",
            },
          ],
        };
      });
      await store.addTalk(projectId, randomUUID(), AUTHOR);
      await builder.buildNow(projectId, "novel");
      await assert.rejects(planner.learn(projectId), /Nothing is written/);

      const [early, late] = [randomUUID(), randomUUID()];
      await database.collection("chapters").insertMany([
        { id: late, project_id: projectId, position: 2, title: "Two", deleted_at: null },
        { id: early, project_id: projectId, position: 1, title: "One", deleted_at: null },
      ]);
      await database.collection("scenes").insertMany([
        {
          id: randomUUID(),
          project_id: projectId,
          chapter_id: late,
          position: 1,
          title: "B",
          plain_text: "Later page.",
          deleted_at: null,
        },
        {
          id: randomUUID(),
          project_id: projectId,
          chapter_id: early,
          position: 1,
          title: "A",
          plain_text: "Elena opened the gate herself.",
          deleted_at: null,
        },
        {
          id: randomUUID(),
          project_id: projectId,
          chapter_id: early,
          position: 2,
          title: "Empty",
          plain_text: "",
          deleted_at: null,
        },
      ]);

      const proposal = await planner.learn(projectId);
      assert.equal(proposal.kind, "learned");
      assert.match(proposal.text, /Read 2 written scenes/);
      assert.match(
        readInputs.at(-1)!,
        /One · A ---\nElena opened the gate herself\.[\s\S]*Two · B/,
      );

      await assert.rejects(builder.buildNow(projectId, "novel", proposal.id, []), /at least one/);
      const next = await builder.buildNow(projectId, "novel", proposal.id, [0, 0, 7]);
      assert.equal(next.status, "complete");
      assert.match(inputs.at(-1)!, /LEARNED FROM THE WRITTEN PAGES[\s\S]*She opens the gate/);
      assert.doesNotMatch(inputs.at(-1)!, /She laughs/, "unticked items are not applied");
      assert.deepEqual((await store.getChange(projectId, proposal.id))?.approved, [0]);
      assert.equal(
        (await store.authorSources(projectId)).length,
        1,
        "what Storymatic read is not recorded as the author's words",
      );
    } finally {
      await database.dropDatabase();
      await client.close();
    }
  },
);

test("a real quote cannot establish invented surrounding details", () => {
  const draft = toStoryDraft(wire());
  draft.premise = {
    title: "Premise",
    text: "Mara, the lock keeper, delayed the flood warning to protect her sister Elena.",
    origin: "said",
    quote: "delayed the flood warning",
  };
  assert.equal(verifyOrigins(draft, AUTHOR).premise.origin, "said");
  draft.premise.text += " She fled to Mars.";
  const checked = verifyOrigins(draft, AUTHOR).premise;
  assert.equal(checked.origin, "review");
  assert.equal(checked.quote, "delayed the flood warning");
});

test("verbatim sentences can be combined without certifying new sentences", () => {
  const draft = toStoryDraft(wire());
  const source = "The river is rising. The bridge is closed.";
  draft.premise = {
    title: "Premise",
    text: "The bridge is closed. The river is rising.",
    origin: "said",
    quote: "The bridge is closed.",
  };
  assert.equal(verifyOrigins(draft, source).premise.origin, "said");
  draft.premise.text += " Mara opened the dam.";
  assert.equal(verifyOrigins(draft, source).premise.origin, "review");
});
