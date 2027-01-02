import { retryDelay } from "../src/lib/draft/worker-retry";
import { activeModel } from "../src/lib/engine/provider.server";
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { DraftBuilder, type BuildPayload } from "../src/lib/draft/build.server";
import { DraftStore } from "../src/lib/draft/store.server";
import { processProseStep } from "../src/lib/manuscript-draft/service.server";
const uri = process.env["MONGODB_URI"],
  name = process.env["MONGODB_DB"];
if (!uri || !name) throw Error("MONGODB_URI and MONGODB_DB are required");
const client = new MongoClient(uri);
await client.connect();
const db = client.db(name);
const jobs = db.collection<{
  id: string;
  payload: BuildPayload;
  state: string;
  availableAt: Date;
  lease?: string;
  epoch?: number;
  attempts?: number;
}>("story_jobs");
await jobs.createIndex({ id: 1 }, { unique: true });
await jobs.createIndex({ state: 1, availableAt: 1 });
const workerId = randomUUID();
const presence = db.collection("story_workers");
await presence.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
const heartbeat = async () =>
  presence.updateOne(
    { id: workerId },
    { $set: { model: activeModel(), expires: new Date(Date.now() + 45000) } },
    { upsert: true },
  );
await heartbeat();
const presenceTimer = setInterval(() => {
  void heartbeat().catch(() => undefined);
}, 15000);
let stop = false;
process.on("SIGTERM", () => {
  stop = true;
});
process.on("SIGINT", () => {
  stop = true;
});
try {
  while (!stop) {
    // Alternate one manuscript scene with a story-build claim, so neither queue starves.
    const proseWorked = await processProseStep(db);
    // Repair an interrupted enqueue from the snapshot stored atomically with the version.
    const [orphan] = await db
      .collection("story_drafts")
      .aggregate([
        {
          $match: {
            status: "building",
            queuedInput: { $exists: true },
            createdAt: { $lt: new Date(Date.now() - 10000).toISOString() },
          },
        },
        {
          $lookup: {
            from: "story_jobs",
            localField: "id",
            foreignField: "id",
            as: "queuedJobs",
            pipeline: [{ $project: { _id: 1 } }, { $limit: 1 }],
          },
        },
        { $match: { "queuedJobs.0": { $exists: false } } },
        { $sort: { createdAt: 1 } },
        { $limit: 1 },
        { $unset: "queuedJobs" },
      ])
      .toArray();
    if (orphan) {
      const existing = await jobs.findOne({ id: orphan["id"] });
      if (!existing) {
        const snapshot = orphan["queuedInput"] as Omit<BuildPayload, "version">;
        if (snapshot.change) {
          const store = new DraftStore(db);
          const saved = await store.getChange(snapshot.projectId, snapshot.change.id);
          if (
            saved?.status === "proposed" &&
            !(await store.settleChange(saved.id, "applied", snapshot.change.approved))
          ) {
            const settled = await store.getChange(snapshot.projectId, snapshot.change.id);
            if (
              settled?.status !== "applied" ||
              JSON.stringify(settled.approved ?? []) !==
                JSON.stringify(snapshot.change.approved ?? [])
            ) {
              await store.fail(String(orphan["id"]), "The approved change is no longer available.");
              continue;
            }
          }
          if (
            !saved ||
            saved.status === "discarded" ||
            (saved.status === "applied" &&
              JSON.stringify(saved.approved ?? []) !==
                JSON.stringify(snapshot.change.approved ?? []))
          ) {
            await store.fail(String(orphan["id"]), "The approved change is no longer available.");
            continue;
          }
          if (snapshot.change.kind !== "learned")
            await store.addTalk(snapshot.projectId, snapshot.change.id, snapshot.change.text);
        }
        const { queuedInput: _snapshot, _id: _id, ...version } = orphan;
        await new DraftStore(db).enqueue(String(orphan["id"]), {
          ...snapshot,
          version: version as BuildPayload["version"],
        });
      }
    }
    const lease = randomUUID();
    const job = await jobs.findOneAndUpdate(
      { state: { $in: ["queued", "running"] }, availableAt: { $lte: new Date() } },
      {
        $set: { state: "running", lease, availableAt: new Date(Date.now() + 60000) },
        $inc: { epoch: 1 },
      },
      { sort: { availableAt: 1 }, returnDocument: "after" },
    );
    if (!job) {
      if (process.argv.includes("--once")) break;
      if (!proseWorked) await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    if (job.payload.version.model !== activeModel()) {
      await jobs.updateOne(
        { id: job.id, lease },
        { $set: { state: "queued", availableAt: new Date(Date.now() + 60000) } },
      );
      continue;
    }
    const versions = db.collection("story_drafts");
    const claimed = await versions.updateOne(
      {
        id: job.id,
        status: "building",
        $or: [{ leaseEpoch: { $exists: false } }, { leaseEpoch: { $lt: job.epoch ?? 0 } }],
      },
      { $set: { lease, leaseEpoch: job.epoch } },
    );
    if (!claimed.matchedCount) {
      // A worker may have died after recording a transient failure but before enqueueing its retry.
      const failed = await versions.findOne(
        { id: job.id, status: "failed" },
        { projection: { error: 1, lease: 1, leaseEpoch: 1 } },
      );
      const delay = failed ? retryDelay(String(failed["error"] ?? ""), job.attempts ?? 0) : null;
      if (
        delay !== null &&
        (typeof failed?.["leaseEpoch"] !== "number" || failed["leaseEpoch"] < (job.epoch ?? 0))
      ) {
        const reopened = await versions.updateOne(
          { id: job.id, status: "failed", lease: failed?.["lease"] },
          {
            $set: {
              status: "building",
              error: null,
              finishedAt: null,
              lease,
              leaseEpoch: job.epoch,
            },
            $unset: { stage: "", stageStartedAt: "", lastOutputAt: "", outputCharacters: "" },
          },
        );
        if (reopened.modifiedCount) {
          await jobs.updateOne(
            { id: job.id, lease },
            {
              $set: { state: "queued", availableAt: new Date(Date.now() + delay) },
              $inc: { attempts: 1 },
            },
          );
          continue;
        }
      }
      await jobs.updateOne({ id: job.id, lease }, { $set: { state: "done" } });
      continue;
    }
    const timer = setInterval(() => {
      void jobs
        .updateOne(
          { id: job.id, lease, state: "running" },
          { $set: { availableAt: new Date(Date.now() + 60000) } },
        )
        .catch(() => undefined);
    }, 15000);
    try {
      await new DraftBuilder(new DraftStore(db, lease)).execute(job.payload);
      const version = await versions.findOne(
        { id: job.id },
        { projection: { status: 1, error: 1 } },
      );
      const delay =
        version?.["status"] === "failed"
          ? retryDelay(String(version["error"] ?? ""), job.attempts ?? 0)
          : null;
      if (delay !== null) {
        const reopened = await versions.updateOne(
          { id: job.id, status: "failed", lease },
          {
            $set: { status: "building", error: null, finishedAt: null },
            $unset: { stage: "", stageStartedAt: "", lastOutputAt: "", outputCharacters: "" },
          },
        );
        if (reopened.modifiedCount) {
          await jobs.updateOne(
            { id: job.id, lease },
            {
              $set: { state: "queued", availableAt: new Date(Date.now() + delay) },
              $inc: { attempts: 1 },
            },
          );
          continue;
        }
      }
      if (version?.["status"] === "building") {
        await jobs.updateOne(
          { id: job.id, lease },
          { $set: { state: "queued", availableAt: new Date(Date.now() + 5000) } },
        );
      } else {
        await jobs.updateOne({ id: job.id, lease }, { $set: { state: "done" } });
      }
    } finally {
      clearInterval(timer);
    }
    if (process.argv.includes("--once")) break;
  }
} finally {
  clearInterval(presenceTimer);
  await presence.deleteOne({ id: workerId }).catch(() => undefined);
  await client.close();
}
