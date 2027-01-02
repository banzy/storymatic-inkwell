/** Test another synthetic cross-scene revision after balancing repeated findings. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { requestProseRepair, decideProseRepair } from "../src/lib/manuscript-draft/repair.server";
import { groupProseFindings } from "../src/lib/manuscript-draft/findings";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_balanced_cycle_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, planCycle, fieldsCycle, historyCycle, structuralCycle, relatedCycle] =
    await Promise.all(
      [
        "plan",
        "result",
        "plan-revision-cycle",
        "plan-fields-cycle",
        "review-history-cycle",
        "structural-cycle",
        "related-plan-cycle",
      ].map(load),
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
      title: "Synthetic balanced revision",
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
          : item.sceneId === "ending"
            ? { ...item, text: relatedCycle.proposal.text, recap: relatedCycle.proposal.recap }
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
          review: relatedCycle.followup,
          planAdjustments: [
            planCycle.workingPlan,
            fieldsCycle.workingPlan,
            relatedCycle.relatedAfter,
          ],
        },
      },
    );
  const findingIndex = relatedCycle.followup.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("search") && f.sceneIds.includes("opening") && /request/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("Request concern missing.");
  const direction =
    "Clarify that Iona already asked Ren for help in the opening; what she struggles to express after the repair is thanks, not the earlier request. Preserve the intact lead, the shared journey, the sealed gift, and the 250–350 word target.";
  await requestProseRepair(db, projectId, runId, findingIndex, "search", repairId, direction);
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
  const otherScenesUnchanged = result.scenes
    .filter((s) => s.sceneId !== "search")
    .every((s) => s.text === scenes.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text);
  const savedDraft = await db.collection("story_drafts").findOne({ id: draftId }),
    originalPlanUnchanged = JSON.stringify(savedDraft?.["draft"]?.work) === JSON.stringify(work);
  const allPlansPreserved = ["opening", "search", "signal"].every((id) =>
    result.planAdjustments?.some((s) => s.sceneId === id),
  );
  if (!otherScenesUnchanged || !originalPlanUnchanged || !allPlansPreserved)
    throw Error("Unrelated content or the original plan changed.");
  const groupsBefore = groupProseFindings(relatedCycle.followup.findings).length;
  const groupsAfter = testApproval ? groupProseFindings(result.review!.findings).length : null;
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
    allPlansPreserved,
    groupsBefore,
    groupsAfter,
    followup: testApproval ? result.review : null,
  };
  await writeFile(`${dir}/balanced-cycle.json`, JSON.stringify(output, null, 2), { mode: 0o600 });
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
      allPlansPreserved,
      findingsBefore: relatedCycle.followup.findings.length,
      groupsBefore,
      findingsAfter: testApproval ? result.review?.findings.length : null,
      groupsAfter,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
