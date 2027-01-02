/** Review a saved synthetic plan suggestion, then address warning concerns in their respective scenes. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import {
  decidePlanSuggestion,
  requestProseRepair,
  decideProseRepair,
} from "../src/lib/manuscript-draft/repair.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_warning_journey_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, suggestionId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, suspicion] = await Promise.all(
    ["plan", "result", "multi-suspicion-cycle"].map(load),
  );
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  const opening = work.scenes.find((s: { id: string }) => s.id === "opening");
  opening.people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic warning journey",
      owner_id: "local",
      deleted_at: null,
    });
  await db
    .collection("story_drafts")
    .insertOne({
      id: draftId,
      projectId,
      version: 1,
      status: "complete",
      format: "novel",
      draft: { title: work.title, work },
    });
  const run = await startProseRun(
    db,
    projectId,
    1,
    runId,
    original.instruction,
    original.lengthTarget,
  );
  const originalSearch = work.scenes.find((s: { id: string }) => s.id === "search");
  const priorAdjustment = suspicion.planAdjustments.find(
    (s: { sceneId: string }) => s.sceneId === "search",
  );
  const baseFields = {
    when: originalSearch.when,
    pov: originalSearch.pov,
    knowledge: originalSearch.knowledge,
    turn: originalSearch.turn,
    ...priorAdjustment?.fields,
  };
  const suggestion = {
    id: suggestionId,
    sceneId: "search",
    baseSummary: priorAdjustment?.summary ?? originalSearch.summary,
    baseFields,
    suggestedSummary: suspicion.proposal.planSummary,
    notes: suspicion.proposal.notes,
    checkStatus: suspicion.verification.status,
  };
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes: suspicion.scenes,
          nextIndex: suspicion.scenes.length,
          review: suspicion.review,
          planAdjustments: suspicion.planAdjustments,
          pendingPlanSuggestions: [suggestion],
        },
      },
    );
  // Synthetic author reviews the uncertain new Monday detail and explicitly approves this working summary for the test.
  await decidePlanSuggestion(db, projectId, runId, suggestionId, "apply");
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || !result.review)
    throw Error(result.error ?? "Plan review incomplete");
  const planStage = {
    model: run.model,
    simulatedPlanApproval: true,
    unconfirmedDetail:
      "Ren says he opened the panel on Monday; the earlier supplied story did not establish this.",
    suggestion,
    review: result.review,
    scenes: result.scenes,
    planAdjustments: result.planAdjustments,
  };
  await writeFile(`${dir}/warning-plan-stage.json`, JSON.stringify(planStage, null, 2), {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      stage: "plan",
      simulatedPlanApproval: true,
      findings: result.review.findings.length,
      pending: result.pendingPlanSuggestions?.length ?? 0,
    }),
  );
  const revise = async (kind: "ending" | "decision") => {
    let current = (await listProseRuns(db, projectId))[0]!;
    const findings = current.review!.findings;
    const index = findings.findIndex((f) =>
      kind === "ending"
        ? f.sceneIds.includes("ending") &&
          /warning/i.test(f.concern) &&
          /unexplained|acknowledge|forgotten|unanswered/i.test(f.concern)
        : f.sceneIds.includes("signal") &&
          /warning|drone/i.test(f.concern) &&
          /choice|risk|tension|stakes/i.test(f.concern),
    );
    if (index < 0) {
      console.log(
        JSON.stringify({ stage: kind, skipped: "No matching finding in current review" }),
      );
      return false;
    }
    const target = kind === "ending" ? "ending" : "signal";
    const direction =
      kind === "ending"
        ? "In the ending, briefly acknowledge that the unsigned warning and missed noon turn-back remain unexplained, and have the characters preserve the message or deliberately leave it for morning. Do not solve the mystery, open the gift, or change the 250–350 word target."
        : "Before Iona transmits, make her decision concrete using the already established headwind, battery warning and uncertainty about the unsigned message. Do not invent a specific hazard or explain the warning. Preserve the sealed gift and 250–350 word target.";
    const repairId = randomUUID(),
      before = current.scenes.map((s) => ({ sceneId: s.sceneId, text: s.text }));
    await requestProseRepair(db, projectId, runId, index, target, repairId, direction);
    await processProseStep(db);
    current = (await listProseRuns(db, projectId))[0]!;
    if (current.repair?.status === "verifying") {
      await processProseStep(db);
      current = (await listProseRuns(db, projectId))[0]!;
    }
    if (current.repair?.status !== "ready" || !current.repair.candidate)
      throw Error(current.error ?? `${kind} proposal unavailable`);
    const proposal = current.repair,
      unchangedBeforeApproval = current.scenes.every((item, i) => item.text === before[i]?.text);
    if (!unchangedBeforeApproval) throw Error("Text changed before the simulated author decision.");
    const testApproval =
      !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
    if (testApproval) {
      await decideProseRepair(db, projectId, runId, repairId, "apply");
      await processProseStep(db);
      current = (await listProseRuns(db, projectId))[0]!;
      if (current.state !== "complete" || !current.review)
        throw Error(current.error ?? `${kind} review incomplete`);
    }
    const otherScenesUnchanged = current.scenes
      .filter((s) => s.sceneId !== target)
      .every((s) => s.text === before.find((v) => v.sceneId === s.sceneId)?.text);
    if (!otherScenesUnchanged) throw Error("An unrelated scene changed.");
    const output = {
      stage: kind,
      model: run.model,
      direction,
      finding: proposal.finding,
      proposal: proposal.candidate,
      verification: proposal.verification,
      testOnlyApproval: testApproval,
      unchangedBeforeApproval,
      otherScenesUnchanged,
      findingsAfter: testApproval ? current.review?.findings.length : null,
      pendingPlanSuggestions: current.pendingPlanSuggestions,
      review: testApproval ? current.review : null,
      scenes: current.scenes,
      planAdjustments: current.planAdjustments,
    };
    await writeFile(`${dir}/warning-${kind}-stage.json`, JSON.stringify(output, null, 2), {
      mode: 0o600,
    });
    console.log(
      JSON.stringify({
        stage: kind,
        check: proposal.verification?.status,
        needsDecision: proposal.candidate.needsDecision,
        testOnlyApproval: testApproval,
        words: proposal.candidate.text.trim().split(/\s+/).length,
        findingsAfter: output.findingsAfter,
        pending: current.pendingPlanSuggestions?.length ?? 0,
      }),
    );
    return testApproval;
  };
  if (await revise("ending")) await revise("decision");
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
