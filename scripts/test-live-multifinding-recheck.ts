/** Recheck the saved synthetic grouped proposal without regenerating or accepting it. */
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
  db = client.db("storymatic_multi_recheck_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [
    work,
    original,
    planCycle,
    fieldsCycle,
    historyCycle,
    structuralCycle,
    relatedCycle,
    balancedCycle,
    gift,
  ] = await Promise.all(
    [
      "plan",
      "result",
      "plan-revision-cycle",
      "plan-fields-cycle",
      "review-history-cycle",
      "structural-cycle",
      "related-plan-cycle",
      "balanced-cycle",
      "multi-gift-cycle",
    ].map(load),
  );
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  const opening = work.scenes.find((s: { id: string }) => s.id === "opening");
  opening.people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic multi-finding recheck",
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
    item.sceneId === "opening"
      ? { ...item, text: structuralCycle.proposal.text, recap: structuralCycle.proposal.recap }
      : item.sceneId === "signal"
        ? { ...item, text: historyCycle.proposal.text, recap: historyCycle.proposal.recap }
        : item.sceneId === "search"
          ? { ...item, text: balancedCycle.proposal.text, recap: balancedCycle.proposal.recap }
          : item.sceneId === "ending"
            ? { ...item, text: relatedCycle.proposal.text, recap: relatedCycle.proposal.recap }
            : item,
  );
  const primary = balancedCycle.followup.findings.findIndex(
    (f: { concern: string }) => f.concern === gift.primaryFinding.concern,
  );
  if (primary < 0 || !gift.relatedFindings.length)
    throw Error("Saved grouped findings unavailable.");
  const scene = scenes.find((s: { sceneId: string }) => s.sceneId === "opening");
  const repair = {
    id: repairId,
    sceneId: "opening",
    findingIndex: primary,
    finding: gift.primaryFinding,
    relatedFindings: gift.relatedFindings,
    direction: gift.direction,
    originalText: scene.text,
    originalRecap: scene.recap,
    status: "ready",
    candidate: gift.proposal,
    verification: gift.verification,
  };
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes,
          nextIndex: scenes.length,
          review: balancedCycle.followup,
          planAdjustments: [
            planCycle.workingPlan,
            fieldsCycle.workingPlan,
            relatedCycle.relatedAfter,
          ],
          repair,
        },
      },
    );
  await retryProseRepairCheck(db, projectId, runId, repairId);
  await processProseStep(db);
  const result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || result.repair?.status !== "ready")
    throw Error(result.error ?? "Recheck incomplete");
  const unchanged = result.scenes.every((item, i) => item.text === scenes[i].text);
  if (!unchanged) throw Error("The recheck changed manuscript text.");
  const check = result.repair.verification;
  await writeFile(
    `${dir}/multi-gift-recheck.json`,
    JSON.stringify(
      {
        model: run.model,
        selected: 1 + gift.relatedFindings.length,
        verification: check,
        unchanged,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      model: run.model,
      selected: 1 + gift.relatedFindings.length,
      status: check?.status,
      individualChecks: check?.concernChecks?.length ?? 0,
      evidenceVerified: check?.concernChecks?.filter((x) => x.quoteVerified).length ?? 0,
      unchanged,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
