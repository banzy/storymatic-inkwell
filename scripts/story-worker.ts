import { activeModel } from "../src/lib/engine/provider.server";
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { DraftBuilder, type BuildPayload } from "../src/lib/draft/build.server";
import { DraftStore } from "../src/lib/draft/store.server";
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
}>("story_jobs");
await jobs.createIndex({ id: 1 }, { unique: true });
await jobs.createIndex({ state: 1, availableAt: 1 });
let stop = false;
process.on("SIGTERM", () => {
  stop = true;
});
process.on("SIGINT", () => {
  stop = true;
});
try {
  while (!stop) {
    const lease = randomUUID();
    const job = await jobs.findOneAndUpdate(
      { state: { $in: ["queued", "running"] }, availableAt: { $lte: new Date() } },
      { $set: { state: "running", lease, availableAt: new Date(Date.now() + 60000) } },
      { sort: { availableAt: 1 }, returnDocument: "after" },
    );
    if (!job) {
      if (process.argv.includes("--once")) break;
      await new Promise((r) => setTimeout(r, 1000));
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
      { id: job.id, status: "building" },
      { $set: { lease } },
    );
    if (!claimed.matchedCount) {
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
      await jobs.updateOne({ id: job.id, lease }, { $set: { state: "done" } });
    } finally {
      clearInterval(timer);
    }
    if (process.argv.includes("--once")) break;
  }
} finally {
  await client.close();
}
