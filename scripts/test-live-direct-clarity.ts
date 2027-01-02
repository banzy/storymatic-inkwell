/** Test an explicit synthetic author request after a review reports no findings. */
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
  db = client.db("storymatic_direct_clarity_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, saved] = await Promise.all(
    ["plan", "result", "clarity-note-review"].map(load),
  );
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  work.scenes.find((s: { id: string }) => s.id === "opening").people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic direct clarification",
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
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes: saved.scenes,
          nextIndex: saved.scenes.length,
          review: saved.review,
          planAdjustments: saved.planAdjustments,
        },
      },
    );
  const before = saved.scenes.map((s: { sceneId: string; text: string }) => ({
    sceneId: s.sceneId,
    text: s.text,
  }));
  const target = before.find((s: { sceneId: string }) => s.sceneId === "ending");
  if (!target || !/on the pad/i.test(target.text))
    throw Error("The known adjacent-scene wording is unavailable.");
  const direction =
    "In this scene, refer to the current landing area as the landing spot rather than the pad. Preserve the caution, unresolved warning, sealed gift, character dynamics, and 250–350 word target.";
  await requestProseRepair(db, projectId, runId, -1, "ending", repairId, direction);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (result.repair?.status !== "ready" || !result.repair.candidate)
    throw Error(result.error ?? "Direct proposal unavailable");
  const proposal = result.repair,
    unchangedBeforeApproval = result.scenes.every((item, i) => item.text === before[i].text);
  if (!unchangedBeforeApproval || proposal.source !== "author")
    throw Error("Direct request altered prose or lost its source.");
  const testApproval =
    !proposal.candidate.needsDecision && proposal.verification?.status === "supported";
  if (testApproval) {
    await decideProseRepair(db, projectId, runId, repairId, "apply");
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "Follow-up review incomplete");
  }
  const otherScenesUnchanged = result.scenes
    .filter((s) => s.sceneId !== "ending")
    .every((s) => s.text === before.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text);
  const originalDraft = await db.collection("story_drafts").findOne({ id: draftId }),
    originalPlanUnchanged = JSON.stringify(originalDraft?.["draft"]?.work) === JSON.stringify(work);
  if (!otherScenesUnchanged || !originalPlanUnchanged)
    throw Error("Unrelated prose or original plan changed.");
  const output = {
    model: run.model,
    direction,
    initialFindings: saved.review.findings.length,
    proposal: proposal.candidate,
    verification: proposal.verification,
    testOnlyApproval: testApproval,
    unchangedBeforeApproval,
    otherScenesUnchanged,
    originalPlanUnchanged,
    pendingPlanSuggestions: result.pendingPlanSuggestions,
    review: testApproval ? result.review : null,
    scenes: result.scenes,
    planAdjustments: result.planAdjustments,
  };
  await writeFile(`${dir}/clarity-direct-cycle.json`, JSON.stringify(output, null, 2), {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      model: run.model,
      initialFindings: output.initialFindings,
      status: proposal.verification?.status,
      needsDecision: proposal.candidate.needsDecision,
      testOnlyApproval: testApproval,
      words: proposal.candidate.text.trim().split(/\s+/).length,
      otherScenesUnchanged,
      originalPlanUnchanged,
      findings: testApproval ? result.review?.findings.length : null,
      pending: result.pendingPlanSuggestions?.length ?? 0,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
