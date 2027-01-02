import test from "node:test";
import assert from "node:assert/strict";
import type { Work } from "../src/lib/draft/work";
import {
  sceneStructurePatchSchema,
  validateSceneStructure,
} from "../src/lib/manuscript-draft/plan-structure";

const work = {
  scenes: [
    { id: "first", awareness: [] },
    {
      id: "reveal",
      awareness: [
        {
          who: "audience",
          secret: "secret",
          state: "knows",
          evidence: "The truth becomes visible.",
        },
      ],
    },
  ],
  elements: [
    { id: "person", kind: "character", title: "A Person" },
    { id: "plot", kind: "main_plot", title: "A Plot" },
    { id: "secret", kind: "secret", reveal: "reveal" },
    { id: "hidden", kind: "secret", reveal: "never" },
  ],
} as unknown as Work;
const record = (secret: string) => ({
  who: "audience",
  secret,
  state: "knows" as const,
  evidence: "The truth becomes visible.",
});

test("structural plan adjustments enforce references and disclosure boundaries", () => {
  assert.doesNotThrow(() =>
    validateSceneStructure(work, "reveal", {
      people: ["A Person"],
      threads: ["A Plot"],
      awareness: [record("secret")],
    }),
  );
  assert.throws(
    () => validateSceneStructure(work, "first", { awareness: [record("secret")] }),
    /before its permitted scene/,
  );
  assert.throws(
    () => validateSceneStructure(work, "reveal", { awareness: [record("hidden")] }),
    /before its permitted scene/,
  );
  assert.throws(
    () => validateSceneStructure(work, "reveal", { awareness: [] }),
    /scheduled reveal/,
  );
  assert.throws(
    () => validateSceneStructure(work, "first", { people: ["Unknown"] }),
    /existing character/,
  );
  assert.throws(
    () => validateSceneStructure(work, "first", { threads: ["Unknown"] }),
    /existing plot/,
  );
  assert.equal(sceneStructurePatchSchema.safeParse({ chronology: 0 }).success, false);
  assert.equal(
    sceneStructurePatchSchema.safeParse({ people: ["A Person", "A Person"] }).success,
    false,
  );
});
