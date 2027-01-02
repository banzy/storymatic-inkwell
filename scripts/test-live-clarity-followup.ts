/** Recheck synthetic correction notes and, if identified, revise the related ending scene. */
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
  db = client.db("storymatic_clarity_followup_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId] = Array.from({ length: 3 }, () => randomUUID()) as [
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, timing, area] = await Promise.all(
    ["plan", "result", "clarity-timing-cycle", "clarity-area-cycle"].map(load),
  );
  if (!area.testOnlyApproval) throw Error("The earlier synthetic proposal was not approved.");
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  work.scenes.find((s: { id: string }) => s.id === "opening").people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic correction-note review",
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
  const originalScene = timing.scenes.find((s: { sceneId: string }) => s.sceneId === "signal");
  const index = timing.review.findings.findIndex(
    (f: { concern: string }) => f.concern === area.finding.concern,
  );
  if (index < 0) throw Error("Saved selected finding missing.");
  const repair = {
    id: randomUUID(),
    sceneId: "signal",
    findingIndex: index,
    finding: area.finding,
    relatedFindings: area.relatedFindings,
    direction: area.direction,
    originalText: originalScene.text,
    originalRecap: originalScene.recap,
    status: "applied",
    candidate: area.proposal,
    verification: area.verification,
    priorReview: timing.review,
  };
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "queued",
          availableAt: new Date(),
          scenes: area.scenes,
          nextIndex: area.scenes.length,
          reviewRequired: true,
          planAdjustments: area.planAdjustments,
          pendingPlanSuggestions: area.pendingPlanSuggestions ?? [],
          repair,
        },
        $unset: { review: "" },
      },
    );
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || !result.review)
    throw Error(result.error ?? "Correction-note review incomplete");
  await writeFile(
    `${dir}/clarity-note-review.json`,
    JSON.stringify(
      {
        model: run.model,
        notes: area.proposal.notes,
        review: result.review,
        scenes: result.scenes,
        planAdjustments: result.planAdjustments,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log(JSON.stringify({ stage: "note-review", findings: result.review.findings.length }));
  const findings = result.review.findings,
    selected = findings
      .flatMap((f, i) =>
        f.sceneIds.includes("ending") && /pad|landing spot/i.test(f.concern) ? [i] : [],
      )
      .slice(0, 10),
    primary = selected[0];
  if (primary === undefined) {
    console.log(
      JSON.stringify({
        stage: "ending",
        skipped: "Review did not identify a matching ending concern",
      }),
    );
  } else {
    const target = "ending",
      direction =
        "When the text refers to the current landing area, call it the landing spot rather than the pad. Preserve the caution, unresolved warning, sealed gift, character dynamics, and 250–350 word target.",
      repairId = randomUUID(),
      before = result.scenes.map((s) => ({ sceneId: s.sceneId, text: s.text }));
    await requestProseRepair(
      db,
      projectId,
      runId,
      primary,
      target,
      repairId,
      direction,
      selected.slice(1),
    );
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.repair?.status === "verifying") {
      await processProseStep(db);
      result = (await listProseRuns(db, projectId))[0]!;
    }
    if (result.repair?.status !== "ready" || !result.repair.candidate)
      throw Error(result.error ?? "Ending proposal unavailable");
    const proposal = result.repair,
      unchangedBeforeApproval = result.scenes.every((item, i) => item.text === before[i]?.text);
    if (!unchangedBeforeApproval) throw Error("Text changed before the simulated author decision.");
    const testApproval =
      !proposal.candidate.needsDecision && proposal.verification?.status === "supported";
    if (testApproval) {
      await decideProseRepair(db, projectId, runId, repairId, "apply");
      await processProseStep(db);
      result = (await listProseRuns(db, projectId))[0]!;
      if (result.state !== "complete" || !result.review)
        throw Error(result.error ?? "Ending review incomplete");
    }
    const otherScenesUnchanged = result.scenes
      .filter((s) => s.sceneId !== target)
      .every((s) => s.text === before.find((v) => v.sceneId === s.sceneId)?.text);
    if (!otherScenesUnchanged) throw Error("An unrelated scene changed.");
    const output = {
      model: run.model,
      direction,
      finding: proposal.finding,
      proposal: proposal.candidate,
      verification: proposal.verification,
      testOnlyApproval: testApproval,
      unchangedBeforeApproval,
      otherScenesUnchanged,
      pendingPlanSuggestions: result.pendingPlanSuggestions,
      review: testApproval ? result.review : null,
      scenes: result.scenes,
      planAdjustments: result.planAdjustments,
    };
    await writeFile(`${dir}/clarity-ending-cycle.json`, JSON.stringify(output, null, 2), {
      mode: 0o600,
    });
    console.log(
      JSON.stringify({
        stage: "ending",
        status: proposal.verification?.status,
        needsDecision: proposal.candidate.needsDecision,
        testOnlyApproval: testApproval,
        words: proposal.candidate.text.trim().split(/\s+/).length,
        findings: testApproval ? result.review?.findings.length : null,
        pending: result.pendingPlanSuggestions?.length ?? 0,
      }),
    );
  }
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
