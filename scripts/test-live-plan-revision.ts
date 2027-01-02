/** Exercise a further synthetic continuity revision with an explicit working-plan adjustment. */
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
const db = client.db("storymatic_plan_cycle_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, priorProposal, previousCycle] = await Promise.all(
    ["plan", "result", "revision-cycle", "saved-revision-cycle"].map(load),
  );
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic plan revision",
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
      ? { ...item, text: priorProposal.proposed.text, recap: priorProposal.proposed.recap }
      : item,
  );
  const signalPlan = work.scenes.find((s: { id: string }) => s.id === "signal");
  const priorSummary =
    "The relay has worked since 11:40. Iona sees the drone after one and sends a new landing coordinate beside the blue marker. Ren confirms the drone repeats the coordinate before the battery warning. They clear the landing area.";
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes,
          nextIndex: scenes.length,
          review: previousCycle.followup,
          planAdjustments: [
            {
              sceneId: "signal",
              summary: priorSummary,
              previousSummary: signalPlan.summary,
              repairId: randomUUID(),
            },
          ],
        },
      },
    );
  const findingIndex = previousCycle.followup.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("signal") && /unsigned warning/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("Warning concern missing.");
  const direction =
    "In this scene Iona consciously chooses to bring the drone in despite the unsigned warning because she cannot safely abandon it in flight. Leave the warning's sender and meaning unresolved, keep the gift sealed, preserve the working relay timeline and the 250–350 word target.";
  await requestProseRepair(db, projectId, runId, findingIndex, "signal", repairId, direction);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (result.repair?.status !== "ready" || !result.repair.candidate)
    throw Error(result.error ?? "Proposal unavailable");
  const proposal = result.repair;
  const unchangedBeforeApproval = result.scenes.every(
    (item, index) => item.text === scenes[index].text,
  );
  if (!unchangedBeforeApproval || proposal.originalPlanSummary !== priorSummary)
    throw Error("Working text or plan changed before approval.");
  // Simulated author approves only this disposable synthetic proposal and its reviewed plan summary.
  const summary =
    proposal.candidate.planSummary ||
    "The relay has worked since 11:40. Iona sees the drone after one and chooses to bring it in despite the unsigned warning. She sends a new landing coordinate beside the blue marker, and Ren confirms the drone repeats it before the battery warning. They clear the landing area.";
  const testApproval =
    !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
  if (testApproval) {
    await decideProseRepair(db, projectId, runId, repairId, "apply", summary);
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "Follow-up review incomplete");
  }
  const untouchedOtherScenes = result.scenes
    .filter((s) => s.sceneId !== "signal")
    .every((s) => s.text === scenes.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text);
  const originalPlan = (await db.collection("story_drafts").findOne({ id: draftId }))?.[
    "draft"
  ]?.work?.scenes?.find((s: { id: string }) => s.id === "signal")?.summary;
  if (!untouchedOtherScenes || originalPlan !== signalPlan.summary)
    throw Error("Unrelated scene or immutable plan changed.");
  const output = {
    model: run.model,
    direction,
    finding: proposal.finding,
    proposal: proposal.candidate,
    verification: proposal.verification,
    testOnlyApproval: testApproval,
    unchangedBeforeApproval,
    untouchedOtherScenes,
    originalPlanUnchanged: true,
    workingPlan: result.planAdjustments?.find((s) => s.sceneId === "signal"),
    followup: testApproval ? result.review : null,
  };
  await writeFile(`${dir}/plan-revision-cycle.json`, JSON.stringify(output, null, 2), {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      model: run.model,
      check: proposal.verification?.status,
      needsDecision: proposal.candidate.needsDecision,
      testOnlyApproval: testApproval,
      words: proposal.candidate.text.trim().split(/\s+/).length,
      suggestedPlan: !!proposal.candidate.planSummary,
      unchangedBeforeApproval,
      untouchedOtherScenes,
      originalPlanUnchanged: true,
      followupFindings: testApproval ? result.review?.findings.length : null,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
