/** Revise a synthetic wire continuity finding and approve a working knowledge-field adjustment. */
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
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const db = client.db("storymatic_fields_cycle_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, lastCycle] = await Promise.all(
    ["plan", "result", "plan-revision-cycle"].map(load),
  );
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic plan fields cycle",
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
      ? { ...item, text: lastCycle.proposal.text, recap: lastCycle.proposal.recap }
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
          review: lastCycle.followup,
          planAdjustments: [lastCycle.workingPlan],
        },
      },
    );
  const findingIndex = lastCycle.followup.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("search") && /wire/i.test(f.concern) && /break/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("Wire finding missing.");
  const direction =
    "Clarify that the intact lead slipped from a loose terminal in the storm, with no clean break or severed wire. Preserve the false accusation, Iona's and Ren's actions, the secret gift, and the 250–350 word target.";
  await requestProseRepair(db, projectId, runId, findingIndex, "search", repairId, direction);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (
    result.repair?.status !== "ready" ||
    !result.repair.candidate ||
    !result.repair.originalPlanFields
  )
    throw Error(result.error ?? "Proposal unavailable");
  const proposal = result.repair;
  const unchangedBeforeApproval = result.scenes.every(
    (item, index) => item.text === scenes[index].text,
  );
  if (!unchangedBeforeApproval) throw Error("Text changed before author decision.");
  const testApproval =
    !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
  const knowledge =
    "Iona and Ren see that the intact lead slipped from its terminal. The gift remains sealed; do not reveal or speculate about its contents.";
  if (testApproval) {
    await decideProseRepair(db, projectId, runId, repairId, "apply", undefined, { knowledge });
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "Follow-up review incomplete");
  }
  const untouchedOtherScenes = result.scenes
    .filter((s) => s.sceneId !== "search")
    .every((s) => s.text === scenes.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text);
  const savedDraft = await db.collection("story_drafts").findOne({ id: draftId });
  const originalPlanUnchanged =
    JSON.stringify(savedDraft?.["draft"]?.work) === JSON.stringify(work);
  const previousAdjustmentPreserved = result.planAdjustments?.some(
    (s) => s.sceneId === "signal" && s.summary === lastCycle.workingPlan.summary,
  );
  if (!untouchedOtherScenes || !originalPlanUnchanged || !previousAdjustmentPreserved)
    throw Error("Unrelated content or previous working plan changed.");
  const output = {
    model: run.model,
    direction,
    finding: proposal.finding,
    proposal: proposal.candidate,
    verification: proposal.verification,
    testOnlyApproval: testApproval,
    unchangedBeforeApproval,
    untouchedOtherScenes,
    originalPlanUnchanged,
    previousAdjustmentPreserved,
    workingPlan: result.planAdjustments?.find((s) => s.sceneId === "search"),
    followup: testApproval ? result.review : null,
  };
  await writeFile(`${dir}/plan-fields-cycle.json`, JSON.stringify(output, null, 2), {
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
      untouchedOtherScenes,
      originalPlanUnchanged,
      previousAdjustmentPreserved,
      followupFindings: testApproval ? result.review?.findings.length : null,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
