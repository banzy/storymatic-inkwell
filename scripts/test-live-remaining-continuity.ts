/** Test two remaining synthetic continuity concerns in separate author-approved scenes. */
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
  db = client.db("storymatic_remaining_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId] = Array.from({ length: 3 }, () => randomUUID()) as [
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, baseline, caution] = await Promise.all(
    ["plan", "result", "final-sledge-accepted", "final-caution-accepted"].map(load),
  );
  if (!caution.testOnlyApproval)
    throw Error("The earlier synthetic caution proposal was not approved.");
  work.scenes.forEach((s: { chronology: number }, i: number) => {
    s.chronology = (i + 1) * 10;
  });
  work.scenes.find((s: { id: string }) => s.id === "opening").people = ["Iona Reed"];
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic remaining continuity",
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
  const scenes = baseline.scenes.map((item: { sceneId: string; text: string; recap: string }) =>
    item.sceneId === "ending"
      ? { ...item, text: caution.proposal.text, recap: caution.proposal.recap }
      : item,
  );
  await db
    .collection("story_prose_runs")
    .updateOne(
      { _id: runId as never },
      {
        $set: {
          state: "complete",
          scenes,
          nextIndex: scenes.length,
          review: caution.review,
          planAdjustments: baseline.planAdjustments,
          pendingPlanSuggestions: caution.pendingPlanSuggestions ?? [],
        },
      },
    );
  const revise = async (kind: "rehearsal" | "landing") => {
    let current = (await listProseRuns(db, projectId))[0]!;
    const target = kind === "rehearsal" ? "search" : "signal",
      findings = current.review!.findings;
    const selected = findings
        .flatMap((f, i) =>
          f.sceneIds.includes(target) &&
          (kind === "rehearsal"
            ? /rehears/i.test(f.concern)
            : /landing point|generator shed/i.test(f.concern))
            ? [i]
            : [],
        )
        .slice(0, 10),
      index = selected[0];
    if (index === undefined) {
      console.log(JSON.stringify({ stage: kind, skipped: "No matching current finding" }));
      return false;
    }
    const direction =
      kind === "rehearsal"
        ? "Clarify that on the delayed ride, after Ren mentions his Monday panel visit, Iona rehearses how to ask him about it. Do not imply that she is rehearsing an apology before her suspicion. Preserve the relay repair, character dynamics, sealed gift, and 250–350 word target."
        : "Clarify that the old programmed landing point was an obsolete pad later occupied by the generator shed; the coordinate was never updated after the shed was built. This is a synthetic author decision. Preserve the warning's mystery, the drone decision, sealed gift, and 250–350 word target.";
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
    const savedDraft = await db.collection("story_drafts").findOne({ id: draftId }),
      originalPlanUnchanged = JSON.stringify(savedDraft?.["draft"]?.work) === JSON.stringify(work);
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
    await writeFile(`${dir}/remaining-${kind}-cycle.json`, JSON.stringify(output, null, 2), {
      mode: 0o600,
    });
    console.log(
      JSON.stringify({
        stage: kind,
        selected: selected.length,
        status: proposal.verification?.status,
        needsDecision: proposal.candidate.needsDecision,
        testOnlyApproval: testApproval,
        words: proposal.candidate.text.trim().split(/\s+/).length,
        findings: testApproval ? current.review?.findings.length : null,
        pending: current.pendingPlanSuggestions?.length ?? 0,
      }),
    );
    return testApproval;
  };
  if (await revise("rehearsal")) await revise("landing");
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
