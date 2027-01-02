import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import { requestProseRepair, decideProseRepair } from "../src/lib/manuscript-draft/repair.server";
import {
  exportProjectArchive,
  importProjectArchive,
} from "../src/lib/project-archive/archive.server";

test(
  "an author can request and review a scoped scene correction without a model finding",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_direct_" + randomUUID().replaceAll("-", "")),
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
        summary: "A landing.",
        pov: "Mara",
        people: ["Mara"],
        threads: [],
        when: "Today",
        turn: "A choice",
        knowledge: "",
        awareness: [],
      };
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
            work: { title: "Synthetic", voice: "Plain", scenes: [scene], elements: [] },
          },
        });
      const run = await startProseRun(db, projectId, 1, runId, "");
      const original = "Mara walks to the pad.",
        revised = "Mara walks to the landing spot.",
        direction = "Call the new area the landing spot.";
      await db
        .collection("story_prose_runs")
        .updateOne(
          { _id: runId as never },
          {
            $set: {
              state: "complete",
              nextIndex: 1,
              scenes: [{ ...run.scenes[0], text: original, recap: original }],
              review: { coverage: "full prose", sceneCount: 1, findings: [] },
            },
          },
        );
      await assert.rejects(
        () => requestProseRepair(db, projectId, runId, -1, "scene", repairId, ""),
        /needs a direction/,
      );
      await requestProseRepair(db, projectId, runId, -1, "scene", repairId, direction);
      await requestProseRepair(db, projectId, runId, -1, "scene", repairId, direction);
      await assert.rejects(
        () => requestProseRepair(db, projectId, runId, -1, "scene", repairId, "Different"),
        /different finding/,
      );
      await processProseStep(
        db,
        async ({ input }) => {
          const data = JSON.parse(input);
          assert.equal(data.authorCorrectionDirection, direction);
          assert.equal(data.finding.concern, "Author-requested scene revision");
          return {
            text: revised,
            recap: revised,
            notes: "Changed the location wording.",
            needsDecision: false,
          };
        },
        run.model,
      );
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.scenes[0]?.text, original);
      assert.equal(saved.repair?.source, "author");
      await processProseStep(
        db,
        async () => ({
          status: "supported",
          explanation: "The wording matches.",
          concerns: [],
          citations: [{ sceneId: "scene", excerpt: "walks to the landing spot" }],
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "supported");
      assert.equal(saved.scenes[0]?.text, original);
      const restored = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restoredRun = (await listProseRuns(db, restored.projectId))[0]!;
      assert.equal(restoredRun.repair?.source, "author");
      assert.equal(restoredRun.repair?.direction, direction);
      await decideProseRepair(db, projectId, runId, repairId, "apply");
      await processProseStep(
        db,
        async ({ input }) => {
          assert.equal(JSON.parse(input).recentCorrection.authorDirection, direction);
          return { findings: [], findingChecks: [] };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.scenes[0]?.text, revised);
      assert.equal(saved.review?.findings.length, 0);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
