/** Test a synthetic cross-scene correction and an explicitly approved related plan update. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { requestProseRepair, decideProseRepair } from "../src/lib/manuscript-draft/repair.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_related_cycle_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, planCycle, fieldsCycle, historyCycle, structuralCycle, resumed] =
    await Promise.all(
      [
        "plan",
        "result",
        "plan-revision-cycle",
        "plan-fields-cycle",
        "review-history-cycle",
        "structural-cycle",
        "structural-resume-cycle",
      ].map(load),
    );
  // This older fixture predates chronology. Space its synthetic timestamps while preserving order.
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  const opening = work.scenes.find((s: { id: string }) => s.id === "opening");
  opening.people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic related-plan cycle",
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
  const scenes = original.scenes.map((item: { sceneId: string; text: string; recap: string }) =>
    item.sceneId === "opening"
      ? { ...item, text: structuralCycle.proposal.text, recap: structuralCycle.proposal.recap }
      : item.sceneId === "signal"
        ? { ...item, text: historyCycle.proposal.text, recap: historyCycle.proposal.recap }
        : item.sceneId === "search"
          ? { ...item, text: fieldsCycle.proposal.text, recap: fieldsCycle.proposal.recap }
          : item,
  );
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes,
          nextIndex: scenes.length,
          review: resumed.followup,
          planAdjustments: [planCycle.workingPlan, fieldsCycle.workingPlan, resumed.workingPlan],
        },
      },
    );
  const findingIndex = resumed.followup.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("ending") &&
      f.sceneIds.includes("opening") &&
      /closing line/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("Journey concern missing.");
  const direction =
    "Revise Ren's closing line so it reflects that Iona rode with him and had already suspected him on the journey. Preserve their relationship and the scene's emotional resolution. Keep the gift sealed, leave the warning unresolved, and aim for 250–350 words.";
  await requestProseRepair(db, projectId, runId, findingIndex, "ending", repairId, direction);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (result.repair?.status !== "ready" || !result.repair.candidate)
    throw Error(result.error ?? "Proposal unavailable");
  const proposal = result.repair,
    unchangedBeforeApproval = result.scenes.every((item, i) => item.text === scenes[i].text);
  const snapshot = proposal.relatedPlanSnapshots?.find((s) => s.sceneId === "opening");
  if (!unchangedBeforeApproval || !snapshot?.structure)
    throw Error("The related plan snapshot or pre-approval text is missing.");
  const testApproval =
    !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
  const related = [
    {
      sceneId: "opening",
      summary:
        "At a remote observatory, astronomer Iona receives a warning that a supply drone will be diverted. Ren offers to inspect the radio relay, and Iona chooses to accompany him. She keeps a sealed gift in her coat; nobody opens it or learns what is inside.",
      structure: { chronology: 11 },
    },
  ];
  if (testApproval) {
    await decideProseRepair(
      db,
      projectId,
      runId,
      repairId,
      "apply",
      undefined,
      undefined,
      undefined,
      related,
    );
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "Review incomplete");
  }
  const otherScenesUnchanged = result.scenes
    .filter((s) => s.sceneId !== "ending")
    .every((s) => s.text === scenes.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text);
  const savedDraft = await db.collection("story_drafts").findOne({ id: draftId }),
    originalPlanUnchanged = JSON.stringify(savedDraft?.["draft"]?.work) === JSON.stringify(work);
  const priorScenesPreserved = ["signal", "search"].every((id) =>
    result.planAdjustments?.some((s) => s.sceneId === id),
  );
  if (!otherScenesUnchanged || !originalPlanUnchanged || !priorScenesPreserved)
    throw Error("Unrelated content or the original plan changed.");
  const output = {
    model: run.model,
    direction,
    finding: proposal.finding,
    proposal: proposal.candidate,
    verification: proposal.verification,
    testOnlyApproval: testApproval,
    unchangedBeforeApproval,
    otherScenesUnchanged,
    originalPlanUnchanged,
    priorScenesPreserved,
    relatedBefore: snapshot,
    relatedAfter: result.planAdjustments?.find((s) => s.sceneId === "opening"),
    followup: testApproval ? result.review : null,
  };
  await writeFile(`${dir}/related-plan-cycle.json`, JSON.stringify(output, null, 2), {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      model: run.model,
      check: proposal.verification?.status,
      needsDecision: proposal.candidate.needsDecision,
      testOnlyApproval: testApproval,
      words: proposal.candidate.text.trim().split(/\s+/).length,
      unchangedBeforeApproval,
      otherScenesUnchanged,
      originalPlanUnchanged,
      priorScenesPreserved,
      relatedApplied: testApproval
        ? result.planAdjustments?.find((s) => s.sceneId === "opening")?.structure?.chronology === 11
        : false,
      followupFindings: testApproval ? result.review?.findings.length : null,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
