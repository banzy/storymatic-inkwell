/** Resume a saved synthetic proposal after a simulated author accepts a partial correction. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { decideProseRepair } from "../src/lib/manuscript-draft/repair.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_structure_resume_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, planCycle, fieldsCycle, historyCycle, saved] = await Promise.all(
    [
      "plan",
      "result",
      "plan-revision-cycle",
      "plan-fields-cycle",
      "review-history-cycle",
      "structural-cycle",
    ].map(load),
  );
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = i + 1;
  });
  const plan = work.scenes.find((s: { id: string }) => s.id === "opening");
  plan.people = ["Iona Reed"];
  if (!saved.proposal.needsDecision || !/later line/i.test(saved.proposal.notes))
    throw Error("Saved proposal lacks the reviewed partial-correction warning.");
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic structural resume",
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
  const index = historyCycle.followup.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("opening") && /snowcat/i.test(f.concern),
  );
  if (index < 0) throw Error("Journey concern missing.");
  const first = scenes.find((s: { sceneId: string }) => s.sceneId === "opening");
  const repair = {
    id: repairId,
    sceneId: "opening",
    findingIndex: index,
    finding: saved.finding,
    direction: saved.direction,
    originalText: first.text,
    originalRecap: first.recap,
    originalPlanSummary: plan.summary,
    originalPlanFields: {
      when: plan.when,
      pov: plan.pov,
      knowledge: plan.knowledge,
      turn: plan.turn,
    },
    originalPlanStructure: {
      chronology: plan.chronology,
      people: plan.people,
      threads: plan.threads,
      awareness: plan.awareness,
    },
    status: "ready",
    candidate: saved.proposal,
    verification: saved.verification,
  };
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
          repair,
        },
      },
    );
  // The synthetic author accepts the partial proposal, explicitly leaving its noted concern for review.
  await decideProseRepair(db, projectId, runId, repairId, "apply", undefined, undefined, {
    people: ["Iona Reed", "Ren Solis"],
  });
  await processProseStep(db);
  const result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || !result.review)
    throw Error(result.error ?? "Review incomplete.");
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
    throw Error("Unrelated content or original plan changed.");
  const output = {
    model: run.model,
    testOnlyApproval: true,
    acceptedPartialProposal: true,
    otherScenesUnchanged,
    originalPlanUnchanged,
    previousAdjustmentsPreserved,
    workingPlan: result.planAdjustments?.find((s) => s.sceneId === "opening"),
    followup: result.review,
  };
  await writeFile(`${dir}/structural-resume-cycle.json`, JSON.stringify(output, null, 2), {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      model: run.model,
      testOnlyApproval: true,
      acceptedPartialProposal: true,
      otherScenesUnchanged,
      originalPlanUnchanged,
      previousAdjustmentsPreserved,
      followupFindings: result.review.findings.length,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
