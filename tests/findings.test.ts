import test from "node:test";
import assert from "node:assert/strict";
import { groupRelatedFindings } from "../src/lib/draft/findings";
import type { Work } from "../src/lib/draft/work";

const work = {
  elements: [{ id: "w_course" }, { id: "u3" }, { id: "ch_ada" }],
  scenes: [{ id: "s01" }, { id: "s05" }, { id: "s06" }, { id: "s14" }],
} as unknown as Work;

test("related observations are grouped without dropping their distinct fixes", () => {
  const findings = [
    "s01 and w_course: Ines leaves the dial on an earlier tide, giving a wrong course. Fix: update the dial.",
    "s05, s06, u3: Benet is singled out in the close third narration. Fix: remove the explanation.",
    "s01, w_course: Ines leaves the dial at an earlier tide setting, creating a wrong course. Fix: explain why it remains safe.",
    "s05, s06, u3: The close third narration singles out Benet. Fix: reveal his presence later.",
    "s01 and w_course: The beacon power cable snaps before the battery is charged. Fix: show a replacement cable.",
  ];
  const groups = groupRelatedFindings(work, findings);
  assert.deepEqual(
    groups.map((group) => group.findings.length),
    [2, 2, 1],
  );
  assert.deepEqual(groups.flatMap((group) => group.findings).sort(), [...findings].sort());
  assert.equal(groups[2]?.findings[0], findings[4]);
});

test("exact observations preserve alternative fixes and unrelated entries stay separate", () => {
  const findings = [
    "s01: The dial setting is wrong. Fix: change the tide.",
    "s01: The dial setting is wrong. Fix: change the hour.",
    "s14: The dial setting is wrong. Fix: change the hour.",
  ];
  const groups = groupRelatedFindings(work, findings);
  assert.deepEqual(
    groups.map((group) => group.findings.length),
    [2, 1],
  );
  assert.deepEqual(groups[0]?.findings, findings.slice(0, 2));
  assert.deepEqual(
    groupRelatedFindings(undefined, findings).map((group) => group.findings.length),
    [1, 1, 1],
  );
});
