/** Recheck the saved synthetic short book using the current whole-book review context. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { activeModel } from "../src/lib/engine/provider.server";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-live.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_review_" + randomUUID().replaceAll("-", ""));
const projectId = randomUUID(),
  draftId = randomUUID(),
  runId = randomUUID();
try {
  await client.connect();
  const work = JSON.parse(await readFile(`${dir}/plan.json`, "utf8"));
  const prior = JSON.parse(await readFile(`${dir}/result.json`, "utf8"));
  await db
    .collection("projects")
    .insertOne({ id: projectId, title: "Synthetic review", owner_id: "local", deleted_at: null });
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
  const run = await startProseRun(db, projectId, 1, runId, prior.instruction);
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      { $set: { scenes: prior.scenes, nextIndex: prior.scenes.length } },
    );
  await processProseStep(db);
  const result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || !result.review)
    throw Error(result.error ?? "Review did not finish.");
  await writeFile(
    `${dir}/review-with-context.json`,
    JSON.stringify({ model: activeModel(), review: result.review }, null, 2),
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      state: result.state,
      coverage: result.review.coverage,
      findings: result.review.findings.length,
      model: run.model,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
