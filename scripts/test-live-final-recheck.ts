/** Recheck the saved synthetic proposal without regenerating or accepting it. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { retryProseRepairCheck } from "../src/lib/manuscript-draft/repair.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_final_recheck_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, baseline, saved] = await Promise.all(
    ["plan", "result", "timing-revision-stage", "final-sledge-stage"].map(load),
  );
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  work.scenes.find((s: { id: string }) => s.id === "opening").people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic final recheck",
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
  const scene = baseline.scenes.find((s: { sceneId: string }) => s.sceneId === "signal");
  const index = baseline.review.findings.findIndex(
    (f: { concern: string }) => f.concern === saved.finding.concern,
  );
  if (index < 0) throw Error("Saved finding missing.");
  const repair = {
    id: repairId,
    sceneId: "signal",
    findingIndex: index,
    finding: saved.finding,
    relatedFindings: saved.relatedFindings,
    direction: saved.direction,
    originalText: scene.text,
    originalRecap: scene.recap,
    status: "ready",
    candidate: saved.proposal,
    verification: saved.verification,
  };
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes: baseline.scenes,
          nextIndex: baseline.scenes.length,
          review: baseline.review,
          planAdjustments: baseline.planAdjustments,
          pendingPlanSuggestions: baseline.pendingPlanSuggestions ?? [],
          repair,
        },
      },
    );
  await retryProseRepairCheck(db, projectId, runId, repairId);
  await processProseStep(db);
  const result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || result.repair?.status !== "ready")
    throw Error(result.error ?? "Recheck incomplete");
  const unchanged = result.scenes.every((item, i) => item.text === baseline.scenes[i].text);
  if (!unchanged) throw Error("Recheck changed manuscript text.");
  const verification = result.repair.verification;
  await writeFile(
    `${dir}/final-sledge-recheck.json`,
    JSON.stringify(
      { model: run.model, selected: 1 + saved.relatedFindings.length, verification, unchanged },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      model: run.model,
      selected: 1 + saved.relatedFindings.length,
      status: verification?.status,
      explanation: verification?.explanation,
      individualChecks: verification?.concernChecks?.length ?? 0,
      evidenceVerified: verification?.concernChecks?.filter((x) => x.quoteVerified).length ?? 0,
      unchanged,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
