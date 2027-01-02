/** Test an edited synthetic plan suggestion followed by a grouped timing correction. */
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
  db = client.db("storymatic_timing_journey_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId] = Array.from({ length: 3 }, () => randomUUID()) as [
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, saved] = await Promise.all(
    ["plan", "result", "warning-decision-stage"].map(load),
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
      title: "Synthetic timing journey",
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
  if (!saved.pendingPlanSuggestions?.length) throw Error("Saved signal plan suggestion missing.");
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
          pendingPlanSuggestions: saved.pendingPlanSuggestions,
        },
      },
    );
  const suggestion = saved.pendingPlanSuggestions[0];
  // The simulated author keeps the warning-first sequence but clarifies who repeats the transmission.
  const editedSummary =
    "The relay has worked since 11:40. After Iona sees the drone and a battery warning, she weighs the unsigned warning against the risk of staying silent and chooses to bring it in. She sends the new coordinate; at Ren's request she transmits it again and the drone repeats it. They clear the landing area.";
  await decidePlanSuggestion(db, projectId, runId, suggestion.id, "apply", editedSummary);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || !result.review)
    throw Error(result.error ?? "Edited-plan review incomplete");
  const planStage = {
    model: run.model,
    simulatedPlanApproval: true,
    originalSuggestion: suggestion,
    editedSummary,
    review: result.review,
    scenes: result.scenes,
    planAdjustments: result.planAdjustments,
  };
  await writeFile(`${dir}/timing-plan-stage.json`, JSON.stringify(planStage, null, 2), {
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
  const findings = result.review.findings;
  const primary = findings.findIndex(
    (f) =>
      f.sceneIds.includes("search") &&
      f.sceneIds.includes("opening") &&
      /eleven forty|11:40/i.test(f.concern),
  );
  if (primary < 0) {
    console.log(
      JSON.stringify({
        stage: "timing",
        skipped: "No matching morning-timing finding after plan review",
      }),
    );
    process.exitCode = 0;
  } else {
    const related = findings
      .flatMap((f, index) =>
        index !== primary &&
        f.sceneIds.includes("search") &&
        ((f.sceneIds.includes("opening") && /eleven forty|11:40/i.test(f.concern)) ||
          (f.sceneIds.includes("signal") && /transmi|deadline|noon/i.test(f.concern)))
          ? [index]
          : [],
      )
      .slice(0, 9);
    const direction =
      "Make the timing explicit while keeping the mystery open: deep drifts delay the snowcat for hours on the outward journey and again on the descent. The fixed relay's transmitter controls are at the station, so they cannot send a message from the ridge before noon; show why the return takes until the later sighting. Preserve the 11:40 repair, the deliberately unexplained missed turn-back, the sealed gift, character dynamics, and the 250–350 word target.";
    const repairId = randomUUID(),
      before = result.scenes.map((s) => ({ sceneId: s.sceneId, text: s.text }));
    await requestProseRepair(db, projectId, runId, primary, "search", repairId, direction, related);
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.repair?.status === "verifying") {
      await processProseStep(db);
      result = (await listProseRuns(db, projectId))[0]!;
    }
    if (result.repair?.status !== "ready" || !result.repair.candidate)
      throw Error(result.error ?? "Timing proposal unavailable");
    const proposal = result.repair,
      unchangedBeforeApproval = result.scenes.every((item, i) => item.text === before[i]?.text);
    if (!unchangedBeforeApproval) throw Error("Text changed before the simulated author decision.");
    const testApproval =
      !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
    const openingSnapshot = proposal.relatedPlanSnapshots?.find(
      (item) => item.sceneId === "opening",
    );
    if (!openingSnapshot) throw Error("Opening plan snapshot missing.");
    const relatedPlans = [
      {
        sceneId: "opening",
        summary:
          "At a remote observatory, astronomer Iona receives a warning that a supply drone will be diverted. She asks Ren to inspect the radio relay and chooses to accompany him. She keeps a sealed gift in her coat; nobody opens it or learns what is inside.",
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
        relatedPlans,
      );
      await processProseStep(db);
      result = (await listProseRuns(db, projectId))[0]!;
      if (result.state !== "complete" || !result.review)
        throw Error(result.error ?? "Timing review incomplete");
    }
    const otherScenesUnchanged = result.scenes
      .filter((s) => s.sceneId !== "search")
      .every((s) => s.text === before.find((v) => v.sceneId === s.sceneId)?.text);
    const originalDraft = await db.collection("story_drafts").findOne({ id: draftId }),
      originalPlanUnchanged =
        JSON.stringify(originalDraft?.["draft"]?.work) === JSON.stringify(work);
    if (!otherScenesUnchanged || !originalPlanUnchanged)
      throw Error("Unrelated prose or the original plan changed.");
    const output = {
      model: run.model,
      direction,
      finding: proposal.finding,
      relatedFindings: proposal.relatedFindings ?? [],
      proposal: proposal.candidate,
      verification: proposal.verification,
      testOnlyApproval: testApproval,
      unchangedBeforeApproval,
      otherScenesUnchanged,
      originalPlanUnchanged,
      relatedOpeningBefore: openingSnapshot,
      relatedOpeningAfter: result.planAdjustments?.find((s) => s.sceneId === "opening"),
      pendingPlanSuggestions: result.pendingPlanSuggestions,
      review: testApproval ? result.review : null,
      scenes: result.scenes,
      planAdjustments: result.planAdjustments,
    };
    await writeFile(`${dir}/timing-revision-stage.json`, JSON.stringify(output, null, 2), {
      mode: 0o600,
    });
    console.log(
      JSON.stringify({
        stage: "timing",
        selectedConcerns: 1 + related.length,
        check: proposal.verification?.status,
        needsDecision: proposal.candidate.needsDecision,
        testOnlyApproval: testApproval,
        words: proposal.candidate.text.trim().split(/\s+/).length,
        otherScenesUnchanged,
        originalPlanUnchanged,
        findingsAfter: testApproval ? result.review?.findings.length : null,
        pending: result.pendingPlanSuggestions?.length ?? 0,
      }),
    );
  }
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
