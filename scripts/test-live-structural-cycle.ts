/** Exercise a synthetic continuity revision with an explicit structural plan correction. */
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
  db = client.db("storymatic_structural_cycle_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, planCycle, fieldsCycle, historyCycle] = await Promise.all(
    ["plan", "result", "plan-revision-cycle", "plan-fields-cycle", "review-history-cycle"].map(
      load,
    ),
  );
  // The older synthetic fixture predates chronology and intentionally omits a participant here.
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = i + 1;
  });
  const opening = work.scenes.find((s: { id: string }) => s.id === "opening");
  opening.people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic structural revision",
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
    item.sceneId === "signal"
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
          review: historyCycle.followup,
          planAdjustments: [planCycle.workingPlan, fieldsCycle.workingPlan],
        },
      },
    );
  const findingIndex = historyCycle.followup.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("opening") && /snowcat/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("Journey concern missing.");
  const direction =
    "Make it explicit in this scene that Iona decides to accompany Ren on the snowcat after he offers to inspect the relay. Keep her request and their established relationship, preserve the sealed gift, and aim for 250–350 words. Do not invent an explanation for the warning.";
  await requestProseRepair(db, projectId, runId, findingIndex, "opening", repairId, direction);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (
    result.repair?.status !== "ready" ||
    !result.repair.candidate ||
    !result.repair.originalPlanStructure
  )
    throw Error(result.error ?? "Proposal unavailable");
  const proposal = result.repair,
    unchangedBeforeApproval = result.scenes.every((item, i) => item.text === scenes[i].text);
  if (!unchangedBeforeApproval || proposal.originalPlanStructure!.people.join() !== "Iona Reed")
    throw Error("The pre-approval state changed.");
  const testApproval =
    !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
  if (testApproval) {
    await decideProseRepair(db, projectId, runId, repairId, "apply", undefined, undefined, {
      people: ["Iona Reed", "Ren Solis"],
    });
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "Review incomplete");
  }
  const otherScenesUnchanged = result.scenes
    .filter((s) => s.sceneId !== "opening")
    .every((s) => s.text === scenes.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text);
  const savedDraft = await db.collection("story_drafts").findOne({ id: draftId });
  const originalPlanUnchanged =
    JSON.stringify(savedDraft?.["draft"]?.work) === JSON.stringify(work);
  const previousAdjustmentsPreserved = ["signal", "search"].every((id) =>
    result.planAdjustments?.some((s) => s.sceneId === id),
  );
  if (!otherScenesUnchanged || !originalPlanUnchanged || !previousAdjustmentsPreserved)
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
    previousAdjustmentsPreserved,
    workingPlan: result.planAdjustments?.find((s) => s.sceneId === "opening"),
    followup: testApproval ? result.review : null,
  };
  await writeFile(`${dir}/structural-cycle.json`, JSON.stringify(output, null, 2), { mode: 0o600 });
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
      previousAdjustmentsPreserved,
      followupFindings: testApproval ? result.review?.findings.length : null,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
