/** Test a further synthetic transition correction and historical editorial context. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { requestProseRepair, decideProseRepair } from "../src/lib/manuscript-draft/repair.server";
import { possibleEarlierAssessments } from "../src/lib/manuscript-draft/findings";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_history_cycle_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, planCycle, fieldsCycle] = await Promise.all(
    ["plan", "result", "plan-revision-cycle", "plan-fields-cycle"].map(load),
  );
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic continuity history",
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
      ? { ...item, text: planCycle.proposal.text, recap: planCycle.proposal.recap }
      : item.sceneId === "search"
        ? { ...item, text: fieldsCycle.proposal.text, recap: fieldsCycle.proposal.recap }
        : item,
  );
  const earlier = (planCycle.followup.priorChecks as Array<{ status: string }>).filter(
    (c) => c.status === "resolved" || c.status === "mistaken",
  );
  const review = { ...fieldsCycle.followup, resolvedHistory: earlier };
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes,
          nextIndex: scenes.length,
          review,
          planAdjustments: [planCycle.workingPlan, fieldsCycle.workingPlan],
        },
      },
    );
  const findingIndex = review.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("signal") && f.sceneIds.includes("ending") && /window/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("Transition concern missing.");
  const direction =
    "After clearing the pad, show Iona going back inside before she watches the landing from the window. Explain the long approach as the drone slowing against severe headwinds to conserve its remaining battery. Keep the warning unresolved, the gift sealed, and the 250–350 word target.";
  await requestProseRepair(db, projectId, runId, findingIndex, "signal", repairId, direction);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (result.repair?.status !== "ready" || !result.repair.candidate)
    throw Error(result.error ?? "Proposal unavailable");
  const proposal = result.repair,
    unchangedBeforeApproval = result.scenes.every(
      (item, index) => item.text === scenes[index].text,
    );
  if (!unchangedBeforeApproval) throw Error("Text changed before the simulated author decision.");
  const testApproval =
    !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
  if (testApproval) {
    await decideProseRepair(db, projectId, runId, repairId, "apply");
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "Review incomplete");
  }
  const untouchedOtherScenes = result.scenes
    .filter((s) => s.sceneId !== "signal")
    .every((s) => s.text === scenes.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text);
  if (!untouchedOtherScenes) throw Error("Unrelated scenes changed.");
  const matches =
    result.review?.findings.flatMap((f) =>
      possibleEarlierAssessments(f, result.review?.resolvedHistory ?? []).map((h) => ({
        current: f.concern,
        earlier: h.finding.concern,
        earlierStatus: h.status,
      })),
    ) ?? [];
  const output = {
    model: run.model,
    direction,
    finding: proposal.finding,
    proposal: proposal.candidate,
    verification: proposal.verification,
    testOnlyApproval: testApproval,
    unchangedBeforeApproval,
    untouchedOtherScenes,
    earlierHistoryCount: earlier.length,
    historyCount: result.review?.resolvedHistory?.length ?? 0,
    possibleMatches: matches,
    followup: testApproval ? result.review : null,
  };
  await writeFile(`${dir}/review-history-cycle.json`, JSON.stringify(output, null, 2), {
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
      historyCount: output.historyCount,
      possibleMatches: matches.length,
      followupFindings: testApproval ? result.review?.findings.length : null,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
