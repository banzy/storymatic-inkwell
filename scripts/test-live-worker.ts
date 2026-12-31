/** Exercise a real queued worker, provider calls, lease reclaim and persisted results on synthetic input. */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { DraftBuilder } from "../src/lib/draft/build.server";
import { DraftStore } from "../src/lib/draft/store.server";
import { activeModel } from "../src/lib/engine/provider.server";
import { workErrors } from "../src/lib/draft/work";

const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
const dir = process.env["STORYMATIC_WORKER_EVAL_DIR"];
if (!uri || !dir || !process.env["ANTHROPIC_API_KEY"])
  throw Error(
    "Supply an isolated MongoDB URI, private output directory and configured Anthropic key.",
  );
const source =
  "A short speculative mystery in eight chapters, each with one or two scenes. Two estranged sisters maintain a remote radio beacon on an island. A storm disables the beacon, and a missing logbook threatens the island ferry. They must discover who removed it and restore a safe signal before the ferry departs, while deciding whether to keep the station together. No murder and no supernatural events. Invent the missing suspects, choices and resolution.";
await mkdir(dir, { recursive: true, mode: 0o700 });
await writeFile(`${dir}/input.txt`, source, { mode: 0o600 });
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const name = "storymatic_live_worker_" + randomUUID().replaceAll("-", "");
const db = client.db(name);
const projectId = randomUUID();
const model = activeModel();
const workers: ChildProcess[] = [];
const startWorker = () => {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts", "--once"], {
    cwd: process.cwd(),
    env: { ...process.env, MONGODB_URI: uri, MONGODB_DB: name, STORYMATIC_PUBLIC_RESEARCH: "0" },
    stdio: "ignore",
  });
  workers.push(child);
  return child;
};
const pause = () => new Promise((resolve) => setTimeout(resolve, 2000));
const exitOf = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once("exit", () => resolve());
  });
let success = false;
try {
  await client.connect();
  await db.collection("projects").insertOne({
    id: projectId,
    title: "Synthetic worker evaluation",
    owner_id: "local",
    deleted_at: null,
  });
  const store = new DraftStore(db);
  await store.addTalk(projectId, randomUUID(), source, "author");
  const queued = await new DraftBuilder(store).start(projectId, "novel");
  await writeFile(
    `${dir}/manifest.json`,
    JSON.stringify(
      { database: name, projectId, version: queued.version, jobId: queued.id, model },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log("Queued synthetic job using", model);
  const first = startWorker();
  let savedPlan: string | undefined;
  let firstLease: string | undefined;
  const deadline = Date.now() + 40 * 60 * 1000;
  while (Date.now() < deadline) {
    if (first.exitCode !== null || first.signalCode !== null)
      throw Error("The first worker exited before recovery could be tested.");
    const version = await db.collection("story_drafts").findOne({ id: queued.id });
    const job = await db.collection("story_jobs").findOne({ id: queued.id });
    if (version?.["status"] === "failed")
      throw Error(String(version["error"] ?? "The first worker failed."));
    if (version?.["stage"] === "Developing characters, plots and scenes") {
      const step = await db
        .collection("story_build_steps")
        .findOne({ projectId }, { projection: { _id: 1 } });
      if (step && job?.["lease"]) {
        savedPlan = String(step["_id"]);
        firstLease = String(job["lease"]);
        break;
      }
    }
    await pause();
  }
  if (!savedPlan || !firstLease)
    throw Error("Timed out waiting for the saved plan and first worker lease.");
  first.kill("SIGKILL");
  await exitOf(first);
  // Test only: expire this isolated job immediately instead of waiting for the real lease timeout.
  await db
    .collection("story_jobs")
    .updateOne({ id: queued.id, lease: firstLease }, { $set: { availableAt: new Date(0) } });
  console.log("Stopped the first worker after its plan checkpoint; starting a replacement.");
  const replacementStarted = Date.now();
  const replacement = startWorker();
  let reclaimed = false;
  let checkpointSeen = false;
  let firstDeadline: number | undefined;
  let leaseRenewed = false;
  let stage = "";
  while (Date.now() < deadline) {
    const version = await db.collection("story_drafts").findOne({ id: queued.id });
    const job = await db.collection("story_jobs").findOne({ id: queued.id });
    if (job?.["lease"] && job["lease"] !== firstLease && Number(job["epoch"]) >= 2)
      reclaimed = true;
    if (reclaimed && job?.["availableAt"] instanceof Date) {
      const currentDeadline = job["availableAt"].getTime();
      firstDeadline ??= currentDeadline;
      if (currentDeadline >= firstDeadline + 5000) leaseRenewed = true;
    }
    if (
      reclaimed &&
      version?.["stage"] === "Developing characters, plots and scenes" &&
      new Date(String(version["stageStartedAt"])).getTime() >= replacementStarted &&
      (await db.collection("story_build_steps").countDocuments({ projectId })) === 1 &&
      (await db
        .collection<{ _id: string; projectId: string }>("story_build_steps")
        .findOne({ _id: savedPlan, projectId }))
    )
      checkpointSeen = true;
    if (typeof version?.["stage"] === "string" && version["stage"] !== stage) {
      stage = version["stage"];
      console.log("Worker:", stage);
    }
    if (version?.["status"] === "failed" && job?.["state"] === "done")
      throw Error(String(version["error"] ?? "The worker failed."));
    if (version?.["status"] === "complete" && job?.["state"] === "done") break;
    if (replacement.exitCode !== null || replacement.signalCode !== null)
      throw Error("The replacement worker exited before completing the job.");
    await pause();
  }
  const version = await store.getVersion(projectId, queued.version);
  const job = await db.collection("story_jobs").findOne({ id: queued.id });
  if (version?.status !== "complete" || job?.["state"] !== "done" || !version.draft?.work)
    throw Error("The live worker did not complete before the deadline.");
  const errors = workErrors(version.draft.work);
  if (!reclaimed || !checkpointSeen || !leaseRenewed || errors.length)
    throw Error("The live worker recovery or structural audit did not pass.");
  await writeFile(`${dir}/version.json`, JSON.stringify(version, null, 2), { mode: 0o600 });
  await writeFile(
    `${dir}/report.json`,
    JSON.stringify(
      {
        model,
        status: version.status,
        reclaimed,
        checkpointSeen,
        leaseRenewed,
        forcedLeaseExpiry: true,
        scenes: version.draft.work.scenes.length,
        units: version.draft.work.elements.filter((entry) => entry.kind === "unit").length,
        finalFindings: version.draft.editorial?.review.violations.length ?? 0,
        findingChecks: version.draft.editorial?.findingChecks?.length ?? 0,
        structuralErrors: errors,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  await exitOf(replacement);
  success = true;
  console.log(
    "Completed synthetic worker evaluation:",
    version.draft.work.scenes.length,
    "scenes,",
    version.draft.editorial?.review.violations.length ?? 0,
    "findings.",
  );
} catch (error) {
  await writeFile(
    `${dir}/failure.json`,
    JSON.stringify(
      { error: error instanceof Error ? error.message : "Worker evaluation failed." },
      null,
      2,
    ),
    { mode: 0o600 },
  ).catch(() => undefined);
  throw error;
} finally {
  for (const worker of workers)
    if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
  if (success) await db.dropDatabase().catch(() => undefined);
  await client.close();
}
