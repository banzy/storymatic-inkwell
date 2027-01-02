/** Two-scene synthetic live prose check, isolated from author projects. */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { startProseRun, listProseRuns } from "../src/lib/manuscript-draft/service.server";
import { activeModel } from "../src/lib/engine/provider.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and the configured Anthropic key.");
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const db = client.db("storymatic_live_prose_" + randomUUID().replaceAll("-", ""));
const projectId = randomUUID(),
  draftId = randomUUID(),
  requestId = randomUUID();
const dir = ".manuscript-prose-live.local";
let worker: ChildProcess | undefined;
await mkdir(dir, { recursive: true, mode: 0o700 });
try {
  await client.connect();
  const saved = JSON.parse(await readFile(".author-cozy.local/version.json", "utf8"));
  const draft = structuredClone(saved.draft);
  draft.work.scenes = draft.work.scenes.slice(0, 2);
  // The shortened plan is an artificial test fixture; don't claim it is a complete novel.
  delete draft.editorial;
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic prose test",
      owner_id: "local",
      deleted_at: null,
    });
  await db
    .collection("story_drafts")
    .insertOne({ id: draftId, projectId, version: 1, status: "complete", format: "novel", draft });
  const run = await startProseRun(
    db,
    projectId,
    1,
    requestId,
    "Write about 300–500 words per scene. No murder or supernatural events.",
  );
  console.log("Queued two synthetic scenes with", activeModel());
  worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, MONGODB_URI: uri, MONGODB_DB: db.databaseName },
    stdio: "ignore",
  });
  const deadline = Date.now() + 8 * 60 * 1000;
  let progress = -1;
  while (Date.now() < deadline) {
    const result = (await listProseRuns(db, projectId))[0]!;
    if (result.nextIndex !== progress) {
      progress = result.nextIndex;
      console.log("Completed", progress, "of", result.scenes.length, "scenes");
    }
    if (result.state === "complete" || result.state === "failed") {
      await writeFile(
        `${dir}/result.json`,
        JSON.stringify(
          { model: run.model, state: result.state, error: result.error, scenes: result.scenes },
          null,
          2,
        ),
        { mode: 0o600 },
      );
      console.log(
        JSON.stringify({
          state: result.state,
          error: result.error,
          model: run.model,
          words: result.scenes.map((s) => s.text.trim().split(/\s+/).filter(Boolean).length),
        }),
      );
      if (result.state !== "complete") process.exitCode = 1;
      break;
    }
    if (worker.exitCode !== null || worker.signalCode !== null)
      throw Error("The test worker stopped unexpectedly.");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  if ((await listProseRuns(db, projectId))[0]?.state !== "complete") process.exitCode = 1;
} finally {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    worker.kill("SIGTERM");
    await new Promise<void>((resolve) => worker!.once("exit", () => resolve()));
  }
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
