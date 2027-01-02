/** Recheck earlier findings against the saved synthetic correction; no new prose is written. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_recheck_live_" + randomUUID().replaceAll("-", ""));
const projectId = randomUUID(),
  draftId = randomUUID(),
  runId = randomUUID();
try {
  await client.connect();
  const work = JSON.parse(await readFile(`${dir}/plan.json`, "utf8"));
  const original = JSON.parse(await readFile(`${dir}/result.json`, "utf8"));
  const correction = JSON.parse(await readFile(`${dir}/correction-directed.json`, "utf8"));
  await db
    .collection("projects")
    .insertOne({ id: projectId, title: "Synthetic recheck", owner_id: "local", deleted_at: null });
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
      ? { ...item, text: correction.proposed.text, recap: correction.proposed.recap }
      : item,
  );
  const repair = {
    id: randomUUID(),
    sceneId: "signal",
    findingIndex: 1,
    finding: original.review.findings[1],
    originalText: correction.before,
    originalRecap: "Synthetic prior recap",
    status: "applied",
    candidate: correction.proposed,
    priorReview: original.review,
  };
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      { $set: { state: "queued", scenes, nextIndex: scenes.length, repair } },
    );
  await processProseStep(db);
  const result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || !result.review)
    throw Error(result.error ?? "The recheck did not complete.");
  await writeFile(
    `${dir}/recheck-live.json`,
    JSON.stringify(
      {
        model: run.model,
        coverage: result.review.coverage,
        priorChecks: result.review.priorChecks,
        currentFindings: result.review.findings,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      model: run.model,
      coverage: result.review.coverage,
      priorChecks: result.review.priorChecks?.map((c) => ({
        status: c.status,
        quoteVerified: c.quoteVerified,
      })),
      currentFindings: result.review.findings.length,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
