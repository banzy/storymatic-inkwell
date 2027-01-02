/** Apply a checked synthetic proposal and test the remaining handoff concern. */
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
  db = client.db("storymatic_final_accept_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId, repairId] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, baseline, saved, checked] = await Promise.all(
    ["plan", "result", "timing-revision-stage", "final-sledge-stage", "final-sledge-recheck"].map(
      load,
    ),
  );
  if (checked.verification?.status !== "supported" || saved.proposal.needsDecision)
    throw Error("Saved proposal lacks a supported check.");
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  work.scenes.find((s: { id: string }) => s.id === "opening").people = ["Iona Reed"];
  await db.collection("projects").insertOne({
    id: projectId,
    title: "Synthetic final acceptance",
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
  const run = await startProseRun(
    db,
    projectId,
    1,
    runId,
    original.instruction,
    original.lengthTarget,
  );
  const scene = baseline.scenes.find((s: { sceneId: string }) => s.sceneId === "signal"),
    index = baseline.review.findings.findIndex(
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
    verification: checked.verification,
  };
  await db.collection("story_prose_runs").updateOne(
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
  // The synthetic author accepts the already checked proposal in this disposable project.
  await decideProseRepair(db, projectId, runId, repairId, "apply");
  await processProseStep(db);
  let result = (await listProseRuns(db, projectId))[0]!;
  if (result.state !== "complete" || !result.review)
    throw Error(result.error ?? "Follow-up review incomplete");
  const unchanged = result.scenes
    .filter((s) => s.sceneId !== "signal")
    .every(
      (s) =>
        s.text === baseline.scenes.find((v: { sceneId: string }) => v.sceneId === s.sceneId).text,
    );
  if (!unchanged) throw Error("An unrelated scene changed.");
  await writeFile(
    `${dir}/final-sledge-accepted.json`,
    JSON.stringify(
      {
        model: run.model,
        testOnlyApproval: true,
        unchanged,
        review: result.review,
        scenes: result.scenes,
        planAdjustments: result.planAdjustments,
        pendingPlanSuggestions: result.pendingPlanSuggestions,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      stage: "sledge",
      testOnlyApproval: true,
      unchanged,
      findings: result.review.findings.length,
    }),
  );
  const findings = result.review.findings,
    selected = findings
      .flatMap((f, i) =>
        f.sceneIds.includes("ending") && /caution|wariness/i.test(f.concern) ? [i] : [],
      )
      .slice(0, 10),
    primary = selected[0];
  if (primary === undefined) {
    console.log(JSON.stringify({ stage: "caution", skipped: "No matching finding" }));
  } else {
    const target = "ending",
      direction =
        "Show a brief, plausible moment of caution before opening or unloading the drone because of the unsigned warning. Do not solve the mystery, disclose the gift, or change the 250–350 word target.",
      newId = randomUUID(),
      before = result.scenes.map((s) => ({ sceneId: s.sceneId, text: s.text }));
    await requestProseRepair(
      db,
      projectId,
      runId,
      primary,
      target,
      newId,
      direction,
      selected.slice(1),
    );
    await processProseStep(db);
    result = (await listProseRuns(db, projectId))[0]!;
    if (result.repair?.status === "verifying") {
      await processProseStep(db);
      result = (await listProseRuns(db, projectId))[0]!;
    }
    if (result.repair?.status !== "ready" || !result.repair.candidate)
      throw Error(result.error ?? "Caution proposal unavailable");
    const proposal = result.repair,
      unchangedBeforeApproval = result.scenes.every((item, i) => item.text === before[i]?.text);
    const testApproval =
      !proposal.candidate.needsDecision && proposal.verification?.status === "supported";
    if (testApproval) {
      await decideProseRepair(db, projectId, runId, newId, "apply");
      await processProseStep(db);
      result = (await listProseRuns(db, projectId))[0]!;
      if (result.state !== "complete" || !result.review)
        throw Error(result.error ?? "Caution review incomplete");
    }
    const otherScenesUnchanged = result.scenes
      .filter((s) => s.sceneId !== target)
      .every((s) => s.text === before.find((v) => v.sceneId === s.sceneId)?.text);
    if (!unchangedBeforeApproval || !otherScenesUnchanged) throw Error("Unexpected scene change.");
    const output = {
      stage: "caution",
      model: run.model,
      direction,
      finding: proposal.finding,
      relatedFindings: proposal.relatedFindings ?? [],
      proposal: proposal.candidate,
      verification: proposal.verification,
      testOnlyApproval: testApproval,
      unchangedBeforeApproval,
      otherScenesUnchanged,
      pendingPlanSuggestions: result.pendingPlanSuggestions,
      review: testApproval ? result.review : null,
      scenes: result.scenes,
      planAdjustments: result.planAdjustments,
    };
    await writeFile(`${dir}/final-caution-accepted.json`, JSON.stringify(output, null, 2), {
      mode: 0o600,
    });
    console.log(
      JSON.stringify({
        stage: "caution",
        selected: selected.length,
        status: proposal.verification?.status,
        needsDecision: proposal.candidate.needsDecision,
        testOnlyApproval: testApproval,
        words: proposal.candidate.text.trim().split(/\s+/).length,
        findings: testApproval ? result.review?.findings.length : null,
      }),
    );
  }
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
