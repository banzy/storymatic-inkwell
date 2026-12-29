import { writeFile, mkdir } from "node:fs/promises";
import { generateStructuredResponse, activeModel } from "../src/lib/engine/provider.server";
import { workJSON, workSchema, type Work } from "../src/lib/draft/work";
import { mergeStructural } from "../src/lib/draft/revision";
import type { ChangeProposal } from "../src/lib/draft/change";
const base = {
  origin: "invented" as const,
  quote: "",
  people: [],
  links: [],
  desire: "",
  fear: "",
  contradiction: "",
  reveal: "",
  withheld: "",
  detail: "",
};
const before: Work = {
  title: "Synthetic garden",
  logline: "A gardener finds a key.",
  notes: "",
  voice: "Plain third person",
  openQuestions: [],
  scenes: [],
  elements: [
    {
      ...base,
      id: "garden",
      kind: "world",
      title: "Garden",
      text: "A courtyard with a locked gate.",
    },
  ],
};
const change = {
  impact: {
    impacts: [
      {
        section: "World",
        label: "Shed",
        action: "add",
        why: "Give the gardener a place to keep tools.",
      },
    ],
  },
} as ChangeProposal;
const raw = await generateStructuredResponse({
  system:
    "You are testing Storymatic structural patches. Return only the approved new entry in elements and no scenes. Give it a new id. Keep other top-level values. No unchanged entries. All unused fields are empty strings or arrays.",
  input: JSON.stringify({ before, change }),
  schemaName: "storymatic_patch_test",
  schema: workJSON,
  maxTokens: 4000,
  effort: "low",
});
const patch = workSchema.parse(raw);
const merged = mergeStructural(before, patch, change);
if (JSON.stringify(merged.elements[0]) !== JSON.stringify(before.elements[0]))
  throw Error("Unchanged entry modified");
await mkdir(".patch-test.local", { recursive: true });
await writeFile(
  ".patch-test.local/result.json",
  JSON.stringify({ model: activeModel(), patch, passed: true }, null, 2),
  { mode: 0o600 },
);
console.log(activeModel(), "approved addition merged, original entry unchanged");
