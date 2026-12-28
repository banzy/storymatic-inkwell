import test from "node:test";
import assert from "node:assert/strict";
import { ghostwrite } from "../src/lib/draft/ghostwriter.server";
import { DRAFT_PROMPT, buildDraftInput } from "../src/lib/draft/build.server";
import { toStoryDraft } from "../src/lib/draft/model";

const words = "Adam reconnects the stereo in Spain. Never reveal what is on the recordings.";
const plan = {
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
  title: "HappyVille",
  logline: "An inheritance tests Adam.",
  notes: "A proposed ending.",
  elements: ["premise", "main_plot", "character", "ending", "unit"].map((kind, i) => ({
    ...source,
    kind,
    title: ["Legacy", "Inheritance", "Adam", "Silence", "Spain"][i],
    text: "Adam finds a reel.",
    detail: "",
  })),
  scenes: [
    {
      ...source,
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

test("a persistent violation blocks publication after one revision", async () => {
  const answers = [plan, draft, leak, draft, leak];
  await assert.rejects(
    ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift()),
    /unresolved problems/,
  );
  assert.equal(answers.length, 0);
});

test("missing scenes are repaired before editorial review", async () => {
  const answers = [plan, { ...draft, scenes: [] }, draft, review];
  const result = await ghostwrite(DRAFT_PROMPT, words, [words], async () => answers.shift());
  assert.equal(result.wire.scenes.length, 1);
  assert.equal(answers.length, 0);
});
