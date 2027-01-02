/** Test one author-selected continuity correction on the saved synthetic story. */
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
  db = client.db("storymatic_correction_live_" + randomUUID().replaceAll("-", ""));
const projectId = randomUUID(),
  draftId = randomUUID(),
  runId = randomUUID(),
  repairId = randomUUID();
try {
  await client.connect();
  const work = JSON.parse(await readFile(`${dir}/plan.json`, "utf8"));
  const prior = JSON.parse(await readFile(`${dir}/result.json`, "utf8"));
  await db.collection("projects").insertOne({
    id: projectId,
    title: "Synthetic correction",
    owner_id: "local",
    deleted_at: null,
  });
  await db.collection("story_drafts").insertOne({
    id: draftId,
    projectId,
    version: 1,
    status: "complete",
    format: "novel",
    draft: { title: work.title, work },
  });
  const run = await startProseRun(db, projectId, 1, runId, prior.instruction, prior.lengthTarget);
  await db.collection("story_prose_runs").updateOne(
    { _id: runId as never },
    {
      $set: {
        state: "complete",
        scenes: prior.scenes,
        nextIndex: prior.scenes.length,
        review: prior.review,
      },
    },
  );
  const findingIndex = prior.review.findings.findIndex(
    (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes("signal") && /noon|deadline/i.test(f.concern),
  );
  if (findingIndex < 0) throw Error("The saved continuity finding was not found.");
  await requestProseRepair(
    db,
    projectId,
    runId,
    findingIndex,
    "signal",
    repairId,
    process.env["STORYMATIC_CORRECTION_DIRECTION"] ?? "",
  );
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.repair?.status === "verifying") {
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
  }
  if (
    result.repair?.status !== "ready" ||
    !result.repair.candidate ||
    result.scenes.find((s) => s.sceneId === "signal")?.text !== result.repair.originalText
  )
    throw Error(result.error ?? "The correction was not saved as a separate proposal.");
  const proposal = result.repair;
  const output = `${dir}/${process.env["STORYMATIC_CORRECTION_REPORT"] ?? "correction.json"}`;
  if (proposal.candidate?.needsDecision) {
    await writeFile(
      output,
      JSON.stringify(
        {
          model: run.model,
          finding: proposal.finding,
          before: proposal.originalText,
          proposed: proposal.candidate,
          accepted: false,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    console.log(
      JSON.stringify({
        proposed: true,
        accepted: false,
        needsDecision: true,
        notes: proposal.candidate.notes,
      }),
    );
  } else {
    await decideProseRepair(db, projectId, runId, repairId, "apply");
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.state !== "complete" || !result.review)
      throw Error(result.error ?? "The follow-up review did not finish.");
    const untouched = result.scenes
      .filter((s) => s.sceneId !== "signal")
      .every(
        (s) =>
          s.text ===
          prior.scenes.find((original: { sceneId: string }) => original.sceneId === s.sceneId)
            ?.text,
      );
    if (!untouched) throw Error("The correction changed another scene.");
    await writeFile(
      output,
      JSON.stringify(
        {
          model: run.model,
          finding: proposal.finding,
          before: proposal.originalText,
          proposed: proposal.candidate,
          priorFindings: prior.review,
          followup: result.review,
          untouched,
          accepted: true,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    console.log(
      JSON.stringify({
        proposed: true,
        accepted: true,
        untouched,
        followupFindings: result.review.findings.length,
        coverage: result.review.coverage,
      }),
    );
  }
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
