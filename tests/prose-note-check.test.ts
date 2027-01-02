import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import {
  exportProjectArchive,
  importProjectArchive,
} from "../src/lib/project-archive/archive.server";

test(
  "correction-note assessment exposes missed, unsupported, and evidenced adjacent-scene concerns",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_note_check_" + randomUUID().replaceAll("-", "")),
      projectId = randomUUID(),
      draftId = randomUUID(),
      runId = randomUUID();
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
      const scene = (id: string) => ({
        id,
        unit: "One",
        title: id,
        summary: "A plan.",
        pov: "Mara",
        people: ["Mara"],
        threads: [],
        when: "Today",
        turn: "A choice",
        knowledge: "",
        awareness: [],
      });
      await db
        .collection("story_drafts")
        .insertOne({
          id: draftId,
          projectId,
          version: 1,
          status: "complete",
          format: "novel",
          draft: {
            title: "Synthetic",
            work: {
              title: "Synthetic",
              voice: "Plain",
              scenes: [scene("first"), scene("second")],
              elements: [],
            },
          },
        });
      const run = await startProseRun(db, projectId, 1, runId, "");
      const texts = ["Mara points to the landing spot.", "Mara returns to the pad."];
      const finding = {
        sceneIds: ["first"],
        concern: "Use a clear name.",
        suggestion: "Clarify it.",
        excerpt: "landing spot",
        quoteVerified: true,
      };
      const repair = {
        id: randomUUID(),
        sceneId: "first",
        findingIndex: 0,
        finding,
        originalText: "Mara points to the pad.",
        originalRecap: "Mara points.",
        status: "applied",
        candidate: {
          text: texts[0],
          recap: texts[0],
          notes: "The next scene still calls it the pad.",
          needsDecision: false,
        },
        priorReview: { coverage: "full prose", sceneCount: 2, findings: [] },
      };
      const reset = () =>
        db
          .collection("story_prose_runs")
          .updateOne(
            { _id: runId as never },
            {
              $set: {
                state: "queued",
                availableAt: new Date(),
                nextIndex: 2,
                reviewRequired: true,
                scenes: run.scenes.map((item, i) => ({ ...item, text: texts[i], recap: texts[i] })),
                repair,
              },
              $unset: { review: "" },
            },
          );
      await reset();
      await processProseStep(db, async () => ({ findings: [], findingChecks: [] }), run.model);
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.correctionNoteCheck?.status, "uncertain");
      assert.match(saved.review?.correctionNoteCheck?.sourceNotes ?? "", /next scene/);
      await reset();
      await processProseStep(
        db,
        async () => ({
          findings: [],
          findingChecks: [],
          correctionNoteCheck: {
            status: "no_issue",
            explanation: "No issue.",
            concern: "",
            suggestion: "",
            sceneIds: ["first"],
            citations: [{ sceneId: "first", excerpt: "points to the landing spot" }],
          },
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.correctionNoteCheck?.status, "uncertain");
      assert.equal(saved.review?.correctionNoteCheck?.quoteVerified, false);
      await reset();
      await processProseStep(
        db,
        async () => ({
          findings: [],
          findingChecks: [],
          correctionNoteCheck: {
            status: "concern",
            explanation: "The terms differ.",
            concern: "The next scene uses the older location name.",
            suggestion: "Consider aligning the name.",
            sceneIds: ["first", "second"],
            citations: [
              { sceneId: "first", excerpt: "points to the landing spot" },
              { sceneId: "second", excerpt: "returns to the pad" },
            ],
          },
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.correctionNoteCheck?.status, "concern");
      assert.equal(saved.review?.correctionNoteCheck?.quoteVerified, true);
      assert.equal(saved.review?.findings.length, 1);
      const restored = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restoredRun = (await listProseRuns(db, restored.projectId))[0]!;
      assert.deepEqual(restoredRun.review?.correctionNoteCheck?.sceneIds, ["first", "second"]);
      assert.equal(restoredRun.review?.correctionNoteCheck?.status, "concern");
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
