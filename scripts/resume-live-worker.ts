/** Resume only an isolated synthetic worker evaluation after a recorded recoverable failure. */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { DraftStore } from "../src/lib/draft/store.server";
import { activeModel } from "../src/lib/engine/provider.server";
import { workErrors } from "../src/lib/draft/work";

const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
const dir = process.env["STORYMATIC_WORKER_EVAL_DIR"];
if (!uri || !dir || !process.env["ANTHROPIC_API_KEY"])
  throw Error(
    "Supply the isolated test database, private report folder and configured Anthropic key.",
  );
const manifest = JSON.parse(await readFile(`${dir}/manifest.json`, "utf8"));
if (
  !/^storymatic_live_worker_[a-f0-9]{32}$/.test(manifest.database) ||
  manifest.model !== activeModel()
)
  throw Error("The saved evaluation database or configured model does not match.");
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const db = client.db(manifest.database);
const pause = () => new Promise((resolve) => setTimeout(resolve, 2000));
let worker: ChildProcess | undefined;
let success = false;
try {
  await client.connect();
  const versions = db.collection("story_drafts");
  const jobs = db.collection("story_jobs");
  const before = await versions.findOne({
    id: manifest.jobId,
    projectId: manifest.projectId,
  });
  const oldJob = await jobs.findOne({ id: manifest.jobId });
  if (!before || !oldJob) throw Error("The isolated evaluation job is missing.");
  // This isolated evaluation keeps private copies so the test can resume even after the
  // normal 24-hour checkpoint TTL. Never restore checkpoints for a non-test database.
  const steps = db.collection<{ _id: string; projectId: string; response: unknown; expires: Date }>(
    "story_build_steps",
  );
  const backups = await readdir(`${dir}/checkpoints`).catch(() => []);
  for (const file of backups) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const response = JSON.parse(await readFile(`${dir}/checkpoints/${file}`, "utf8"));
    await steps.updateOne(
      { _id: file.slice(0, -5), projectId: manifest.projectId },
      {
        $setOnInsert: { projectId: manifest.projectId, response },
        $set: { expires: new Date(Date.now() + 24 * 60 * 60 * 1000) },
      },
      { upsert: true },
    );
  }
  const initialCheckpoints = await steps.countDocuments({ projectId: manifest.projectId });
  if (!initialCheckpoints) throw Error("The failed job has no saved checkpoints.");
  if (before["status"] === "failed" && oldJob["state"] === "done") {
    const message = String(before["error"] ?? "");
    if (
      ![
        "The response was too long to finish.",
        "Writing assistance rejected the account balance",
        "Writing assistance rejected the account usage limit",
        "Claude is busy or this account has reached its usage limit.",
      ].some((prefix) => message.startsWith(prefix))
    )
      throw Error("The isolated failure is not one this evaluation can resume.");
    const reopened = await versions.updateOne(
      { id: manifest.jobId, status: "failed", error: before["error"] },
      {
        $set: { status: "building", error: null, finishedAt: null },
        $unset: { stage: "", stageStartedAt: "", lastOutputAt: "", outputCharacters: "" },
      },
    );
    if (!reopened.modifiedCount)
      throw Error("The failed version changed before it could be reopened.");
    const queued = await jobs.updateOne(
      { id: manifest.jobId, state: "done" },
      { $set: { state: "queued", availableAt: new Date(0) } },
    );
    if (!queued.modifiedCount) throw Error("The failed job changed before it could be requeued.");
  } else if (before["status"] !== "building" || oldJob["state"] !== "queued") {
    throw Error("The isolated job is neither the expected failure nor a queued retry.");
  }
  worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      MONGODB_URI: uri,
      MONGODB_DB: manifest.database,
      STORYMATIC_PUBLIC_RESEARCH: "0",
    },
    stdio: "ignore",
  });
  console.log(
    "Requeued the isolated job with",
    initialCheckpoints,
    "saved checkpoints using",
    manifest.model,
  );
  const saved = new Set<string>();
  await mkdir(`${dir}/checkpoints`, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + 40 * 60 * 1000;
  let stage = "";
  let reclaimed = false;
  let firstDeadline: number | undefined;
  let leaseRenewed = false;
  while (Date.now() < deadline) {
    const version = await versions.findOne({ id: manifest.jobId });
    const job = await jobs.findOne({ id: manifest.jobId });
    if (Number(job?.["epoch"]) > Number(oldJob["epoch"])) reclaimed = true;
    if (reclaimed && job?.["availableAt"] instanceof Date) {
      const current = job["availableAt"].getTime();
      firstDeadline ??= current;
      if (current >= firstDeadline + 5000) leaseRenewed = true;
    }
    if (typeof version?.["stage"] === "string" && version["stage"] !== stage) {
      stage = version["stage"];
      console.log("Worker:", stage);
    }
    for (const step of await db
      .collection<{ _id: string; projectId: string; response: unknown }>("story_build_steps")
      .find({ projectId: manifest.projectId })
      .toArray()) {
      if (!/^[a-f0-9]{64}$/.test(step._id)) throw Error("Unexpected checkpoint ID.");
      if (!saved.has(step._id)) {
        await writeFile(
          `${dir}/checkpoints/${step._id}.json`,
          JSON.stringify(step.response, null, 2),
          { mode: 0o600 },
        );
        saved.add(step._id);
      }
    }
    if (version?.["status"] === "failed" && job?.["state"] === "done")
      throw Error(String(version["error"] ?? "The worker failed."));
    if (version?.["status"] === "complete" && job?.["state"] === "done") break;
    if (worker.exitCode !== null || worker.signalCode !== null)
      throw Error("The worker exited before completing the requeued job.");
    await pause();
  }
  const version = await new DraftStore(db).getVersion(manifest.projectId, manifest.version);
  const job = await jobs.findOne({ id: manifest.jobId });
  if (version?.status !== "complete" || job?.["state"] !== "done" || !version.draft?.work)
    throw Error("The requeued worker did not complete before the deadline.");
  const errors = workErrors(version.draft.work);
  if (!reclaimed || !leaseRenewed || errors.length)
    throw Error("The resumed worker or structural audit did not pass.");
  await writeFile(`${dir}/version.json`, JSON.stringify(version, null, 2), { mode: 0o600 });
  await writeFile(
    `${dir}/report.json`,
    JSON.stringify(
      {
        model: manifest.model,
        status: version.status,
        resumedAfterOutputLimit: true,
        initialCheckpoints,
        capturedCheckpoints: saved.size,
        reclaimed,
        leaseRenewed,
        epoch: job["epoch"],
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
  if (worker.exitCode === null && worker.signalCode === null) {
    worker.kill("SIGTERM");
    await new Promise<void>((resolve) => worker!.once("exit", () => resolve()));
  }
  success = true;
  console.log(
    "Resumed synthetic job completed:",
    version.draft.work.scenes.length,
    "scenes,",
    version.draft.editorial?.review.violations.length ?? 0,
    "findings.",
  );
} finally {
  if (worker && worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
  if (success) await db.dropDatabase().catch(() => undefined);
  await client.close();
}
