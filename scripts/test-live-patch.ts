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
  scenes: [
    {
      id: "scene_old",
      unit: "Chapter 1",
      title: "Old path",
      summary: "The gardener crosses the garden.",
      pov: "Gardener",
      people: ["Gardener"],
      threads: [],
      knowledge: "The key is still hidden.",
      origin: "invented",
      quote: "",
      links: [],
      when: "Morning",
      chronology: 1,
      turn: "The gardener finds footprints.",
      awareness: [],
    },
  ],
  elements: [
    {
      ...base,
      id: "garden",
      kind: "world",
      title: "Garden",
      text: "A courtyard with a locked gate.",
    },
    { ...base, id: "shed_old", kind: "world", title: "Old shed", text: "A shed will be removed." },
    {
      ...base,
      id: "gardener",
      kind: "character",
      title: "Gardener",
      text: "A gardener",
      desire: "Find the key",
      fear: "Losing the garden",
      contradiction: "Avoids the gate",
    },
    {
      ...base,
      id: "chapter",
      kind: "unit",
      title: "Chapter 1",
      text: "The gardener finds footprints.",
    },
  ],
};
const change = {
  impact: {
    impacts: [
      { section: "World", label: "Old shed", action: "remove", why: "Replace the shed." },
      {
        section: "Characters",
        label: "Gardener",
        action: "rework",
        why: "Rename the character Rowan, keeping the same id.",
      },
      {
        section: "Scenes",
        label: "Chapter 1 · Old path",
        action: "rework",
        why: "Reflect the new shed and rename Gardener to Rowan in all references.",
      },
      {
        section: "Scenes",
        label: "Chapter 1 · New door",
        action: "add",
        why: "Add a scene inside the shed with Rowan as viewpoint and participant.",
      },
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
    "You are testing Storymatic structural patches. Return only approved updates and new entries, omitting removed and untouched entries. Keep old ids for updates, assign new ids for additions. Keep other top-level values. All unused fields are empty strings or arrays.",
  input: JSON.stringify({ before, change }),
  schemaName: "storymatic_patch_test",
  schema: workJSON,
  maxTokens: 4000,
  effort: "low",
});
const patch = workSchema.parse(raw);
const merged = mergeStructural(before, patch, change);
if (merged.elements.find((e) => e.id === "gardener")?.title !== "Rowan")
  throw Error("Rename was not applied");
if (merged.scenes.some((s) => s.pov === "Gardener" || s.people.includes("Gardener")))
  throw Error("Old name remains in scene references");
if (JSON.stringify(merged.elements[0]) !== JSON.stringify(before.elements[0]))
  throw Error("Unchanged entry modified");
await mkdir(".patch-test.local", { recursive: true });
await writeFile(
  ".patch-test.local/result.json",
  JSON.stringify({ model: activeModel(), patch, passed: true }, null, 2),
  { mode: 0o600 },
);
console.log(activeModel(), "complex approved patch merged, original entry unchanged");
