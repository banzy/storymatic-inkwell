/** Test grouped synthetic gift concerns and a separate suspicion correction in one author journey. */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { requestProseRepair, decideProseRepair } from "../src/lib/manuscript-draft/repair.server";
import { groupProseFindings } from "../src/lib/manuscript-draft/findings";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dir = ".short-book-second.local",
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db("storymatic_multi_cycle_" + randomUUID().replaceAll("-", ""));
const [projectId, draftId, runId] = Array.from({ length: 3 }, () => randomUUID()) as [
  string,
  string,
  string,
];
try {
  await client.connect();
  const load = async (name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, "utf8"));
  const [work, original, planCycle, historyCycle, structuralCycle, relatedCycle, balancedCycle] =
    await Promise.all(
      [
        "plan",
        "result",
        "plan-revision-cycle",
        "review-history-cycle",
        "structural-cycle",
        "related-plan-cycle",
        "balanced-cycle",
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
      title: "Synthetic multi-finding cycle",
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
  const fieldsCycle = await load("plan-fields-cycle");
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
        },
      },
    );
  const perform = async (kind: "gift" | "suspicion") => {
    let current = (await listProseRuns(db, projectId))[0]!;
    const findings = current.review!.findings;
    const primary = findings.findIndex((f) =>
      kind === "gift"
        ? f.sceneIds.includes("opening") && /gift/i.test(f.concern)
        : f.sceneIds.includes("search") && /suspic/i.test(f.concern),
    );
    if (primary < 0) return { kind, skipped: "No matching current finding" };
    const target = kind === "gift" ? "opening" : "search";
    const group = groupProseFindings(findings).find((g) => g.some((v) => v.index === primary))!;
    const related =
      kind === "gift"
        ? group
            .filter((v) => v.index !== primary && v.finding.sceneIds.includes(target))
            .map((v) => v.index)
            .slice(0, 9)
            .sort((a, b) => a - b)
        : [];
    const direction =
      kind === "gift"
        ? "Make one light, unambiguous cue that the sealed package is a gift, without revealing its contents, giver, recipient, or reason. Preserve the warning, the shared journey, the scene's voice, and the 250–350 word target."
        : "Clarify that Iona suspects Ren may have tampered with the relay, without making her know about a specific loose lead before inspection. Preserve her established trust, their shared journey, the intact lead, the apology, the sealed gift, and the 250–350 word target.";
    const repairId = randomUUID(),
      before = current.scenes.map((s) => ({ sceneId: s.sceneId, text: s.text }));
    await requestProseRepair(db, projectId, runId, primary, target, repairId, direction, related);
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
      !proposal.candidate.needsDecision && proposal.verification?.status !== "issues";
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
    if (!otherScenesUnchanged) throw Error("An unrelated scene changed.");
    const output = {
      kind,
      direction,
      primaryFinding: proposal.finding,
      relatedFindings: proposal.relatedFindings ?? [],
      proposal: proposal.candidate,
      verification: proposal.verification,
      testOnlyApproval: testApproval,
      unchangedBeforeApproval,
      otherScenesUnchanged,
      findingsBefore: findings.length,
      findingsAfter: testApproval ? current.review?.findings.length : null,
      groupsAfter: testApproval ? groupProseFindings(current.review!.findings).length : null,
      review: testApproval ? current.review : null,
      scenes: current.scenes,
      planAdjustments: current.planAdjustments,
    };
    await writeFile(`${dir}/multi-${kind}-cycle.json`, JSON.stringify(output, null, 2), {
      mode: 0o600,
    });
    console.log(
      JSON.stringify({
        kind,
        selectedConcerns: 1 + related.length,
        check: proposal.verification?.status,
        needsDecision: proposal.candidate.needsDecision,
        testOnlyApproval: testApproval,
        words: proposal.candidate.text.trim().split(/\s+/).length,
        findingsAfter: output.findingsAfter,
        groupsAfter: output.groupsAfter,
      }),
    );
    return output;
  };
  const gift = await perform("gift");
  if ("testOnlyApproval" in gift && gift.testOnlyApproval) await perform("suspicion");
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
