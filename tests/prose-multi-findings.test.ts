import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import {
  exportProjectArchive,
  importProjectArchive,
} from "../src/lib/project-archive/archive.server";
import {
  startProseRun,
  processProseStep,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import {
  requestProseRepair,
  retryProseRepairCheck,
} from "../src/lib/manuscript-draft/repair.server";

test(
  "selected concerns retain individual evidence and require coverage of their combined scenes",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_multi_" + randomUUID().replaceAll("-", "")),
      projectId = randomUUID(),
      draftId = randomUUID(),
      runId = randomUUID(),
      repairId = randomUUID();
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
      await db.collection("story_drafts").insertOne({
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
            scenes: [scene("first"), scene("second"), scene("third")],
            elements: [],
          },
        },
      });
      const run = await startProseRun(db, projectId, 1, runId, "");
      const texts = [
        "The first gate remains locked.",
        "The second gate remains locked.",
        "The third gate remains locked.",
      ];
      const scenes = run.scenes.map((s, i) => ({ ...s, text: texts[i]!, recap: texts[i]! }));
      const finding = (sceneIds: string[], concern: string) => ({
        sceneIds,
        concern,
        suggestion: "Compare the gates.",
        excerpt: "gate remains locked",
        citations: [],
        quoteVerified: false,
      });
      const findings = [
        finding(["first", "second"], "The first pair may conflict."),
        finding(["second", "third"], "The second pair may conflict."),
        finding(["third"], "An unrelated concern."),
      ];
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            state: "complete",
            nextIndex: 3,
            scenes,
            review: { coverage: "full prose", sceneCount: 3, findings },
          },
        },
      );
      await assert.rejects(
        () => requestProseRepair(db, projectId, runId, 0, "second", repairId, "", [2]),
        /must name the selected scene/,
      );
      await requestProseRepair(db, projectId, runId, 0, "second", repairId, "", [1]);
      await assert.rejects(
        () => requestProseRepair(db, projectId, runId, 0, "second", repairId, "", []),
        /different finding/,
      );
      await processProseStep(
        db,
        async ({ input }) => {
          const data = JSON.parse(input);
          assert.equal(data.relatedFindings[0].finding.concern, findings[1]!.concern);
          assert.deepEqual(
            data.citedScenes.map((s: { id: string }) => s.id),
            ["first", "second", "third"],
          );
          return {
            text: texts[1],
            recap: "The second gate remains locked.",
            notes: "Compare both concerns.",
            needsDecision: false,
          };
        },
        run.model,
      );
      await processProseStep(
        db,
        async ({ input }) => {
          assert.equal(JSON.parse(input).relatedFindings.length, 1);
          return {
            status: "supported",
            explanation: "They agree.",
            concerns: [],
            citations: [
              { sceneId: "first", excerpt: "first gate remains locked" },
              { sceneId: "second", excerpt: "second gate remains locked" },
            ],
          };
        },
        run.model,
      );
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "uncertain");
      assert.equal(saved.repair?.verification?.quoteVerified, false);
      assert.deepEqual(
        saved.repair?.verification?.concernChecks?.map((check) => check.status),
        ["uncertain", "uncertain"],
      );
      assert.match(
        saved.repair?.verification?.concernChecks?.[0]?.explanation ?? "",
        /did not assess/,
      );
      await retryProseRepairCheck(db, projectId, runId, repairId);
      await processProseStep(
        db,
        async () => ({
          status: "supported",
          explanation: "All three agree.",
          concerns: [],
          citations: [
            { sceneId: "first", excerpt: "first gate remains locked" },
            { sceneId: "second", excerpt: "second gate remains locked" },
            { sceneId: "third", excerpt: "third gate remains locked" },
          ],
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "uncertain");
      assert.match(
        saved.repair?.verification?.explanation ?? "",
        /every selected concern individually/,
      );
      await retryProseRepairCheck(db, projectId, runId, repairId);
      await processProseStep(
        db,
        async () => ({
          status: "supported",
          explanation: "All three agree.",
          concerns: [],
          citations: [
            { sceneId: "first", excerpt: "first gate remains locked" },
            { sceneId: "second", excerpt: "second gate remains locked" },
            { sceneId: "third", excerpt: "third gate remains locked" },
          ],
          concernChecks: [
            {
              index: 0,
              status: "addressed",
              explanation: "First pair agrees.",
              citations: [
                { sceneId: "first", excerpt: "first gate remains locked" },
                { sceneId: "second", excerpt: "second gate remains locked" },
              ],
            },
            {
              index: 1,
              status: "addressed",
              explanation: "Second pair agrees.",
              citations: [
                { sceneId: "second", excerpt: "second gate remains locked" },
                { sceneId: "third", excerpt: "third gate remains locked" },
              ],
            },
          ],
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "supported");
      assert.ok(saved.repair?.verification?.concernChecks?.every((check) => check.quoteVerified));
      assert.equal(saved.repair?.relatedFindings?.[0]?.finding.concern, findings[1]!.concern);
      assert.equal(saved.scenes[1]?.text, texts[1]);
      const restored = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restoredRun = (await listProseRuns(db, restored.projectId))[0]!;
      assert.deepEqual(restoredRun.repair?.relatedFindings?.[0]?.finding.sceneIds, [
        "second",
        "third",
      ]);
      assert.equal(restoredRun.repair?.relatedFindings?.[0]?.finding.concern, findings[1]!.concern);
      assert.equal(restoredRun.repair?.verification?.concernChecks?.length, 2);
      assert.ok(
        restoredRun.repair?.verification?.concernChecks?.every((check) => check.quoteVerified),
      );
      await retryProseRepairCheck(db, projectId, runId, repairId);
      await processProseStep(
        db,
        async () => {
          throw new Error("usage limit SECRET_INTERNAL_DETAIL");
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "uncertain");
      assert.match(saved.repair?.verification?.explanation ?? "", /usage limit/);
      assert.doesNotMatch(saved.repair?.verification?.explanation ?? "", /SECRET_INTERNAL_DETAIL/);
      assert.equal(saved.repair?.candidate?.text, texts[1]);
      await db
        .collection("story_prose_runs")
        .updateOne(
          { _id: runId as never },
          { $set: { state: "queued", availableAt: new Date(), "repair.status": "queued" } },
        );
      await processProseStep(
        db,
        async () => ({
          text: texts[1],
          recap: "The gate remains locked.",
          notes: "Choose a direction.",
          needsDecision: true,
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.status, "ready");
      assert.deepEqual(
        saved.repair?.verification?.concernChecks?.map((check) => check.status),
        ["uncertain", "uncertain"],
      );
      assert.match(
        saved.repair?.verification?.concernChecks?.[0]?.explanation ?? "",
        /author decision/,
      );
      await assert.rejects(
        () => retryProseRepairCheck(db, projectId, runId, repairId),
        /cannot be checked/,
      );
      assert.deepEqual(
        saved.repair?.verification?.concernChecks?.map((check) => check.status),
        ["uncertain", "uncertain"],
      );
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
