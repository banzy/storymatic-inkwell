/** Resume a saved synthetic proposal through a worker, simulated approval, and book review. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { MongoClient } from "mongodb";
import { listProseRuns, startProseRun } from "../src/lib/manuscript-draft/service.server";
import {
  decideProseRepair,
  retryProseRepairCheck,
} from "../src/lib/manuscript-draft/repair.server";

const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local";
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const dbName = "storymatic_saved_cycle_" + randomUUID().replaceAll("-", "");
const db = client.db(dbName);
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
let worker: ReturnType<typeof spawn> | undefined;
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, prior, rechecked, saved] = await Promise.all(
    ["plan", "result", "correction-directed", "recheck-live", "revision-cycle"].map(load),
  );
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic saved revision",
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
      ? { ...item, text: prior.proposed.text, recap: prior.proposed.recap }
      : item,
  );
  const review = {
    coverage: rechecked.coverage,
    sceneCount: scenes.length,
    findings: rechecked.currentFindings,
    priorChecks: rechecked.priorChecks,
  };
  const findingIndex = review.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("signal") && /link is restored/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("Saved relay concern missing.");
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
          repair: {
            id: repairId,
            sceneId: "signal",
            findingIndex,
            direction: saved.direction,
            finding: saved.finding,
            originalText: saved.before,
            originalRecap: scenes.find((s: { sceneId: string }) => s.sceneId === "signal").recap,
            status: "ready",
            candidate: saved.proposed,
            verification: saved.verification,
          },
        },
      },
    );
  worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
    env: { ...process.env, MONGODB_URI: uri, MONGODB_DB: dbName },
    stdio: "ignore",
  });
  const waitFor = async (kind: "check" | "review") => {
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      const current = (await listProseRuns(db, projectId))[0]!;
      if (current.state === "failed") throw Error(current.error ?? `${kind} failed`);
      if (
        current.state === "complete" &&
        (kind === "check" ? current.repair?.status === "ready" : !!current.review)
      )
        return current;
      if (worker?.exitCode !== null) throw Error("Worker exited before completing the task.");
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    throw Error(`${kind} timed out`);
  };
  await retryProseRepairCheck(db, projectId, runId, repairId);
  let current = await waitFor("check");
  const checked = current.repair!;
  const unchangedBeforeApproval = current.scenes.every(
    (item, index) => item.text === scenes[index].text,
  );
  if (!unchangedBeforeApproval) throw Error("Check modified the manuscript.");
  const words = saved.proposed.text.trim().split(/\s+/).length;
  const testApproval =
    checked.verification?.status !== "issues" &&
    !saved.proposed.needsDecision &&
    words >= 250 &&
    words <= 350;
  if (testApproval) {
    // This is a simulated author decision on disposable synthetic test data only.
    await decideProseRepair(db, projectId, runId, repairId, "apply");
    current = await waitFor("review");
  }
  const unchangedOtherScenes = current.scenes
    .filter((s) => s.sceneId !== "signal")
    .every(
      (s) =>
        s.text ===
        scenes.find((originalScene: { sceneId: string }) => originalScene.sceneId === s.sceneId)
          .text,
    );
  if (!unchangedOtherScenes) throw Error("An unrelated scene changed.");
  const output = {
    model: run.model,
    testOnlyApproval: testApproval,
    words,
    unchangedBeforeApproval,
    unchangedOtherScenes,
    verification: checked.verification,
    followup: testApproval ? current.review : null,
  };
  await writeFile(`${dir}/saved-revision-cycle.json`, JSON.stringify(output, null, 2), {
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      model: run.model,
      check: checked.verification?.status,
      quoteVerified: checked.verification?.quoteVerified,
      testOnlyApproval: testApproval,
      words,
      unchangedBeforeApproval,
      unchangedOtherScenes,
      followupFindings: testApproval ? current.review?.findings.length : null,
    }),
  );
} finally {
  worker?.kill("SIGTERM");
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
