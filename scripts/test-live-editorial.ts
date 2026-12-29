import { readFile, writeFile, mkdir } from "node:fs/promises";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import {
  workJSON,
  workSchema,
  workGuide,
  workErrors,
  normalizeAwarenessReferences,
  type Work,
} from "../src/lib/draft/work";
import { mergeRevision } from "../src/lib/draft/work";
import { editorialTargets } from "../src/lib/draft/ghostwriter.server";
const version = JSON.parse(await readFile(".haiku-scifi.local/version.json", "utf8"));
const before = workSchema.parse(version.draft.work);
const finding =
  "In s22 the public Charter wall copies are described as the sealed Charter copy, but the sealed object is the Navigation archive. State that the chalk record and both stars replace the public Charter wall copy, and that the sealed Navigation archive is published.";
const targets = editorialTargets(before, [finding]);
if (targets.length !== 1) throw Error("Synthetic finding did not identify one entry");
const raw = await generateStructuredResponse({
  system:
    workGuide +
    "\nReturn a selective editorial patch. Return only these existing entries in elements and scenes: " +
    JSON.stringify(targets) +
    ". Do not add, remove, reorder or rename entries. Keep top-level fields. The full candidate is context.",
  input: JSON.stringify({ candidate: before, finding }),
  schemaName: "storymatic_editorial_patch",
  schema: workJSON,
  maxTokens: 12000,
  effort: "low",
  timeoutMs: 180000,
});
const patch = workSchema.parse(normalizeAwarenessReferences(raw));
const merged: Work = mergeRevision(before, patch, targets);
const errors = workErrors(merged);
if (errors.length) throw Error("Invalid merged patch: " + errors.join("; "));
const untouched = before.scenes.filter((s) => !targets.includes(s.id));
if (
  JSON.stringify(untouched) !== JSON.stringify(merged.scenes.filter((s) => !targets.includes(s.id)))
)
  throw Error("Unrelated scenes changed");
await mkdir(".editorial-test.local", { recursive: true });
await writeFile(
  ".editorial-test.local/result.json",
  JSON.stringify({ model: activeModel(), finding, targets, patch, passed: true }, null, 2),
  { mode: 0o600 },
);
console.log(activeModel(), "focused editorial patch validated; unrelated scenes preserved");
