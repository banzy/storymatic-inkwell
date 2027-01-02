import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { decidePlanSuggestion, decideProseRepair } from "../src/lib/manuscript-draft/repair.server";
import {
  exportProjectArchive,
  importProjectArchive,
} from "../src/lib/project-archive/archive.server";

test(
  "unapplied plan suggestions persist, reject stale plans and trigger a review after explicit acceptance",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_plan_suggestion_" + randomUUID().replaceAll("-", "")),
      projectId = randomUUID(),
      draftId = randomUUID(),
      runId = randomUUID(),
      repairId = randomUUID();
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
      const scene = {
        id: "scene",
        unit: "One",
        title: "Scene",
        summary: "Mara suspects a broken gate.",
        pov: "Mara",
        people: ["Mara"],
        threads: [],
        when: "Morning",
        chronology: 1,
        turn: "A choice",
        knowledge: "Nothing yet.",
        awareness: [],
      };
      await db.collection("story_drafts").insertOne({
        id: draftId,
        projectId,
        version: 1,
        status: "complete",
        format: "novel",
        draft: {
          title: "Synthetic",
          work: { title: "Synthetic", voice: "Plain", scenes: [scene], elements: [] },
        },
      });
      const run = await startProseRun(db, projectId, 1, runId, "");
      const prose = "Mara suspects the gate was tampered with.";
      const finding = {
        sceneIds: ["scene"],
        concern: "The cause is unclear.",
        suggestion: "Clarify it.",
        excerpt: "Mara suspects",
        quoteVerified: true,
      };
      const originalFields = {
        when: scene.when,
        pov: scene.pov,
        knowledge: scene.knowledge,
        turn: scene.turn,
      };
      const repair = {
        id: repairId,
        sceneId: "scene",
        findingIndex: 0,
        finding,
        originalText: "Mara finds a broken gate.",
        originalRecap: "A gate is broken.",
        originalPlanSummary: scene.summary,
        originalPlanFields: originalFields,
        status: "ready",
        verification: {
          status: "uncertain",
          explanation: "Check the new detail.",
          concerns: ["The detail is unconfirmed."],
          citations: [],
          quoteVerified: false,
          coverage: "partial",
        },
        candidate: {
          text: prose,
          recap: "Mara suspects tampering.",
          notes: "A detail is new.",
          needsDecision: false,
          planSummary: "Mara suspects tampering with the gate.",
          planFields: { when: "", pov: "", knowledge: "Mara suspects tampering.", turn: "" },
        },
      };
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            state: "complete",
            nextIndex: 1,
            scenes: [{ ...run.scenes[0], text: repair.originalText, recap: repair.originalRecap }],
            review: { coverage: "full prose", sceneCount: 1, findings: [finding] },
            repair,
          },
        },
      );
      await decideProseRepair(db, projectId, runId, repairId, "apply");
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.pendingPlanSuggestions?.[0]?.notes, "A detail is new.");
      assert.equal(saved.pendingPlanSuggestions?.[0]?.checkStatus, "uncertain");
      assert.deepEqual(saved.pendingPlanSuggestions?.[0]?.checkConcerns, [
        "The detail is unconfirmed.",
      ]);
      assert.equal(
        saved.pendingPlanSuggestions?.[0]?.suggestedSummary,
        "Mara suspects tampering with the gate.",
      );
      assert.equal(
        saved.pendingPlanSuggestions?.[0]?.suggestedFields?.knowledge,
        "Mara suspects tampering.",
      );
      await processProseStep(
        db,
        async ({ input }) => {
          assert.equal(JSON.parse(input).pendingPlanSuggestions.length, 1);
          return { findings: [], findingChecks: [] };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "complete");
      assert.equal(saved.review?.findings.length, 1);
      const restored = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restoredRun = (await listProseRuns(db, restored.projectId))[0]!;
      assert.equal(restoredRun.pendingPlanSuggestions?.[0]?.sceneId, "scene");
      assert.notEqual(restoredRun.pendingPlanSuggestions?.[0]?.id, repairId);
      await decidePlanSuggestion(
        db,
        restored.projectId,
        restoredRun._id,
        restoredRun.pendingPlanSuggestions![0]!.id,
        "dismiss",
      );
      const dismissed = (await listProseRuns(db, restored.projectId))[0]!;
      assert.equal(dismissed.state, "complete");
      assert.equal(dismissed.pendingPlanSuggestions?.length, 0);
      assert.equal(dismissed.planSuggestionHistory?.[0]?.outcome, "dismissed");
      assert.equal(dismissed.planAdjustments?.length ?? 0, 0);
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            planAdjustments: [
              {
                sceneId: "scene",
                summary: "Changed elsewhere.",
                previousSummary: scene.summary,
                repairId: "other",
              },
            ],
          },
        },
      );
      await assert.rejects(
        () => decidePlanSuggestion(db, projectId, runId, repairId, "apply"),
        /working scene plan changed/,
      );
      await db
        .collection("story_prose_runs")
        .updateOne({ _id: runId as never }, { $unset: { planAdjustments: "" } });
      await assert.rejects(
        () =>
          decidePlanSuggestion(db, projectId, runId, repairId, "apply", undefined, {
            pov: "Other",
          }),
        /Only suggested plan fields/,
      );
      await assert.rejects(
        () => decidePlanSuggestion(db, projectId, runId, repairId, "dismiss", "New"),
        /require applying/,
      );
      const editedSummary = "Mara suspects someone tampered with the gate.";
      const editedFields = { knowledge: "Mara suspects the gate was tampered with." };
      await decidePlanSuggestion(
        db,
        projectId,
        runId,
        repairId,
        "apply",
        editedSummary,
        editedFields,
      );
      await decidePlanSuggestion(
        db,
        projectId,
        runId,
        repairId,
        "apply",
        editedSummary,
        editedFields,
      );
      await assert.rejects(
        () => decidePlanSuggestion(db, projectId, runId, repairId, "apply", "A different summary."),
        /different summary/,
      );
      await assert.rejects(
        () => decidePlanSuggestion(db, projectId, runId, repairId, "dismiss"),
        /already decided/,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "queued");
      assert.equal(saved.scenes[0]?.text, prose);
      assert.equal(saved.pendingPlanSuggestions?.length, 0);
      assert.equal(
        saved.planSuggestionHistory?.[0]?.suggestedSummary,
        "Mara suspects tampering with the gate.",
      );
      assert.equal(saved.planSuggestionHistory?.[0]?.appliedSummary, editedSummary);
      await processProseStep(
        db,
        async ({ input }) => {
          const data = JSON.parse(input);
          assert.equal(data.plans[0].summary, editedSummary);
          assert.equal(data.plans[0].knowledge, editedFields.knowledge);
          assert.equal(data.previousFindings.length, 1);
          assert.equal(data.recentPlanDecisions[0].beforeSummary, scene.summary);
          assert.equal(data.recentPlanDecisions[0].afterSummary, editedSummary);
          assert.equal(data.recentPlanDecisions[0].outcome, "applied");
          return { findings: [], findingChecks: [] };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "complete");
      assert.equal(saved.review?.findings[0]?.carriedForward, true);
      assert.equal(saved.reviewBaseline, undefined);
      const original = await db.collection("story_drafts").findOne({ id: draftId });
      assert.equal(original?.["draft"].work.scenes[0].summary, scene.summary);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
