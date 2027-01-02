/** Test synthetic grouped continuity corrections against the saved timing manuscript. */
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
  db = client.db("storymatic_final_continuity_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId] = Array.from({ length: 3 }, () => randomUUID()) as [
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, saved] = await Promise.all(
    ["plan", "result", "timing-revision-stage"].map(load),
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
      title: "Synthetic final continuity",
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
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes: saved.scenes,
          nextIndex: saved.scenes.length,
          review: saved.review,
          planAdjustments: saved.planAdjustments,
          pendingPlanSuggestions: saved.pendingPlanSuggestions ?? [],
        },
      },
    );
  const revise = async (kind: "sledge" | "caution") => {
    let current = (await listProseRuns(db, projectId))[0]!,
      findings = current.review!.findings;
    const target = kind === "sledge" ? "signal" : "ending";
    const matches = (f: { sceneIds: string[]; concern: string }) =>
      f.sceneIds.includes(target) &&
      (kind === "sledge"
        ? /sledge|coordinate/i.test(f.concern)
        : /caution|wariness/i.test(f.concern));
    const selected = findings.flatMap((f, i) => (matches(f) ? [i] : [])).slice(0, 10),
      index = selected[0];
    if (index === undefined) {
      console.log(JSON.stringify({ stage: kind, skipped: "No matching finding" }));
      return false;
    }
    const direction =
      kind === "sledge"
        ? "Make the sledge empty before the drone arrives, and clarify that the old landing point itself was on the generator shed. Preserve the stakes, the warning's mystery, the gift, and the 250–350 word target."
        : "Show a brief, plausible moment of caution before opening or unloading the drone because of the unsigned warning. Do not solve the mystery, disclose the gift, or change the 250–350 word target.";
    const repairId = randomUUID(),
      before = current.scenes.map((s) => ({ sceneId: s.sceneId, text: s.text }));
    await requestProseRepair(
      db,
      projectId,
      runId,
      index,
      target,
      repairId,
      direction,
      selected.slice(1),
    );
    await processProseStep(db);
    current = (await listProseRuns(db, projectId))[0]!;
    if (current.repair?.status === "verifying") {
      await processProseStep(db);
      current = (await listProseRuns(db, projectId))[0]!;
    }
    if (current.repair?.status !== "ready" || !current.repair.candidate)
      throw Error(current.error ?? `${kind} proposal unavailable`);
    const proposal = current.repair,
      unchangedBeforeApproval = current.scenes.every((item, i) => item.text === before[i]?.text);
    if (!unchangedBeforeApproval) throw Error("Text changed before the simulated author decision.");
    const testApproval =
      !proposal.candidate.needsDecision && proposal.verification?.status === "supported";
    if (testApproval) {
      await decideProseRepair(db, projectId, runId, repairId, "apply");
      await processProseStep(db);
      current = (await listProseRuns(db, projectId))[0]!;
      if (current.state !== "complete" || !current.review)
        throw Error(current.error ?? `${kind} review incomplete`);
    }
    const otherScenesUnchanged = current.scenes
      .filter((s) => s.sceneId !== target)
      .every((s) => s.text === before.find((v) => v.sceneId === s.sceneId)?.text);
    const originalDraft = await db.collection("story_drafts").findOne({ id: draftId }),
      originalPlanUnchanged =
        JSON.stringify(originalDraft?.["draft"]?.work) === JSON.stringify(work);
    if (!otherScenesUnchanged || !originalPlanUnchanged)
      throw Error("Unrelated prose or original plan changed.");
    const output = {
      stage: kind,
      model: run.model,
      direction,
      finding: proposal.finding,
      relatedFindings: proposal.relatedFindings ?? [],
      proposal: proposal.candidate,
      verification: proposal.verification,
      testOnlyApproval: testApproval,
      unchangedBeforeApproval,
      otherScenesUnchanged,
      originalPlanUnchanged,
      pendingPlanSuggestions: current.pendingPlanSuggestions,
      review: testApproval ? current.review : null,
      scenes: current.scenes,
      planAdjustments: current.planAdjustments,
    };
    await writeFile(`${dir}/final-${kind}-stage.json`, JSON.stringify(output, null, 2), {
      mode: 0o600,
    });
    console.log(
      JSON.stringify({
        stage: kind,
        selected: selected.length,
        check: proposal.verification?.status,
        individualChecks: proposal.verification?.concernChecks?.length ?? 0,
        needsDecision: proposal.candidate.needsDecision,
        testOnlyApproval: testApproval,
        words: proposal.candidate.text.trim().split(/\s+/).length,
        findingsAfter: testApproval ? current.review?.findings.length : null,
        pending: current.pendingPlanSuggestions?.length ?? 0,
      }),
    );
    return testApproval;
  };
  if (await revise("sledge")) await revise("caution");
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
