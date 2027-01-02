/** Test a new author-directed correction and separate check on the saved synthetic short story. */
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
  db = client.db("storymatic_revision_cycle_" + randomUUID().replaceAll("-", ""));
const projectId = randomUUID(),
  draftId = randomUUID(),
  runId = randomUUID(),
  repairId = randomUUID();
const direction =
  "The radio relay was working from 11:40 onward; 1:15 is when the approaching drone is first seen, not when the radio returns. Ren is physically with Iona before he speaks in the room. Keep the missed noon turnback as an unexplained anomaly, and keep the gift sealed. Preserve the 250–350 word scene target.";
try {
  await client.connect();
  const work = JSON.parse(await readFile(`${dir}/plan.json`, "utf8"));
  const original = JSON.parse(await readFile(`${dir}/result.json`, "utf8"));
  const priorCorrection = JSON.parse(await readFile(`${dir}/correction-directed.json`, "utf8"));
  const rechecked = JSON.parse(await readFile(`${dir}/recheck-live.json`, "utf8"));
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic revision cycle",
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
      ? { ...item, text: priorCorrection.proposed.text, recap: priorCorrection.proposed.recap }
      : item,
  );
  const review = {
    coverage: rechecked.coverage,
    sceneCount: scenes.length,
    findings: rechecked.currentFindings,
    priorChecks: rechecked.priorChecks,
  };
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      { $set: { state: "complete", scenes, nextIndex: scenes.length, review } },
    );
  const findingIndex = review.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("signal") && /link is restored/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("The saved relay concern was not found.");
  await requestProseRepair(db, projectId, runId, findingIndex, "signal", repairId, direction);
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (result.repair?.status !== "ready" || !result.repair.candidate)
    throw Error(result.error ?? "The proposed correction was not ready.");
  const proposal = result.repair;
  const untouchedBeforeDecision = result.scenes.every(
    (item, index) => item.text === scenes[index].text,
  );
  if (!untouchedBeforeDecision)
    throw Error("The proposed correction changed working text before approval.");
  let accepted = false;
  if (!proposal.candidate.needsDecision && proposal.verification?.status === "supported") {
    await decideProseRepair(db, projectId, runId, repairId, "apply");
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "The follow-up review did not finish.");
    accepted = true;
  }
  const untouchedOtherScenes = result.scenes
    .filter((item) => item.sceneId !== "signal")
    .every(
      (item) =>
        item.text === scenes.find((s: { sceneId: string }) => s.sceneId === item.sceneId).text,
    );
  if (!untouchedOtherScenes) throw Error("An unrelated scene changed.");
  await writeFile(
    `${dir}/revision-cycle.json`,
    JSON.stringify(
      {
        model: run.model,
        direction,
        finding: proposal.finding,
        before: proposal.originalText,
        proposed: proposal.candidate,
        verification: proposal.verification,
        accepted,
        untouchedBeforeDecision,
        untouchedOtherScenes,
        followup: accepted ? result.review : null,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      proposed: true,
      needsDecision: proposal.candidate.needsDecision,
      check: proposal.verification?.status,
      quoteVerified: proposal.verification?.quoteVerified,
      accepted,
      untouchedOtherScenes,
      followupFindings: accepted ? result.review?.findings.length : null,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
