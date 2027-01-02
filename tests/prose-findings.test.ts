import test from "node:test";
import assert from "node:assert/strict";
import {
  groupProseFindings,
  possibleEarlierAssessments,
} from "../src/lib/manuscript-draft/findings";

test("related prose findings group for display without removing concerns or changing their indices", () => {
  const findings = [
    {
      sceneIds: ["search", "signal"],
      concern:
        "The link is restored on the ridge shortly before noon, but the radio only came back at 1:15. Nothing explains why the handshake did not give them a usable radio.",
    },
    { sceneIds: ["signal"], concern: "Ren speaks remotely and then appears without a transition." },
    {
      sceneIds: ["signal", "search"],
      concern:
        "The relay is restored and the handshake is back before noon, but the radio only came back at 1:15. The timing remains inconsistent.",
    },
    {
      sceneIds: ["ending"],
      concern:
        "The link is restored and the handshake is back before noon, but the radio only came back at 1:15.",
    },
  ];
  const groups = groupProseFindings(findings);
  assert.deepEqual(
    groups.map((group) => group.map((item) => item.index)),
    [[0, 2], [1], [3]],
  );
  assert.deepEqual(
    groups
      .flat()
      .map((item) => item.index)
      .sort(),
    [0, 1, 2, 3],
  );
});

test("earlier assessments are surfaced as possible matches without removing distinct concerns", () => {
  const original = {
    sceneIds: ["a", "b"],
    concern: "The warning is ignored after the drone arrives and the message remains unexplained.",
  };
  const related = {
    sceneIds: ["b", "a"],
    concern: "The warning message remains unexplained after the drone arrives and appears ignored.",
  };
  const other = { sceneIds: ["a"], concern: original.concern };
  const history = [
    { finding: original, status: "resolved", explanation: "Earlier interpretation", citations: [] },
  ];
  assert.equal(possibleEarlierAssessments(related, history).length, 1);
  assert.equal(possibleEarlierAssessments(other, history).length, 0);
  assert.equal(history.length, 1);
});

test("a paraphrased recurring concern can point to an earlier decision", () => {
  const earlier = {
    sceneIds: ["start", "middle", "end"],
    concern:
      "The unsigned warning drives the story and asks them to refuse the handoff. The traveler wonders about it, then guides the vehicle in, and the ending unloads the cargo without either person returning to the warning.",
  };
  const current = {
    sceneIds: ["start", "middle", "end"],
    concern:
      "The unsigned warning is unexplained when the traveler accepts the vehicle. The ending checks the cargo and plans for storm damage but never acknowledges the message, so the thread reads as forgotten.",
  };
  const history = [
    { finding: earlier, status: "resolved", explanation: "Earlier review", citations: [] },
  ];
  assert.equal(possibleEarlierAssessments(current, history).length, 1);
});

test("bounded review order interleaves repeated groups without dropping individual concerns", async () => {
  const { balancedFindingOrder } = await import("../src/lib/manuscript-draft/findings");
  const repeated = Array.from({ length: 42 }, (_, index) => ({
    sceneIds: ["a", "b"],
    concern: `The relay signal returns after the deadline and causes a timing conflict number ${index}`,
  }));
  const separate = {
    sceneIds: ["c"],
    concern: "The character learns the name before meeting the witness.",
  };
  const findings = [...repeated, separate];
  const order = balancedFindingOrder(findings);
  assert.deepEqual(order.slice(0, 3), [0, 42, 1]);
  assert.equal(order.length, findings.length);
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    findings.map((_, i) => i),
  );
});

test("explicitly selected distinct concerns must share the chosen scene", async () => {
  const { correctionFindingSelection } = await import("../src/lib/manuscript-draft/findings");
  const findings = [
    { sceneIds: ["opening", "middle"] },
    { sceneIds: ["middle", "ending"] },
    { sceneIds: ["ending"] },
  ];
  assert.deepEqual(correctionFindingSelection(findings, 0, "middle", [0, 1, 1]), {
    relatedIndices: [1],
    valid: true,
  });
  assert.equal(correctionFindingSelection(findings, 0, "opening", [1]).valid, false);
  assert.equal(correctionFindingSelection(findings, 0, "middle", [2]).valid, false);
  assert.equal(correctionFindingSelection(findings, 0, "middle", [99]).valid, false);
});
