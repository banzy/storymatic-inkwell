import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import {
  startProseRun,
  processProseStep,
  retryProseRun,
  listProseRuns,
} from "../src/lib/manuscript-draft/service.server";
import {
  exportProjectArchive,
  importProjectArchive,
} from "../src/lib/project-archive/archive.server";
import { adoptWorkingManuscript } from "../src/lib/manuscript-draft/adopt.server";

test(
  "working manuscript resumes scene by scene, fences stale workers and survives backup",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_prose_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
      draftId = randomUUID(),
      requestId = randomUUID();
    const scene = (id: string, title: string, summary: string) => ({
      id,
      unit: "One",
      title,
      summary,
      pov: "Mara",
      people: ["Mara"],
      threads: [],
      when: "Today",
      turn: "A choice",
      knowledge: "The gate's contents remain unknown.",
      awareness: [],
    });
    const scenes = [
      scene("first", "The warning", "Mara finds a notice."),
      scene("second", "The gate", "Mara reaches the gate."),
    ];
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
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
            voice: "Spare and close.",
            scenes,
            elements: [{ kind: "character", title: "Mara", text: "A cautious keeper." }],
          },
        },
      });
      const run = await startProseRun(db, projectId, 1, requestId, "Keep the prose spare.");
      assert.equal(
        (await startProseRun(db, projectId, 1, requestId, "Keep the prose spare."))._id,
        run._id,
      );
      await assert.rejects(
        () => startProseRun(db, projectId, 1, requestId, "Different direction"),
        /different draft/,
      );
      await assert.rejects(() => exportProjectArchive(db, projectId), /worker to finish/);
      let release!: (v: unknown) => void, entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const slow = processProseStep(
        db,
        async () => {
          entered();
          return new Promise((resolve) => {
            release = resolve;
          });
        },
        run.model,
      );
      await started;
      await db
        .collection("story_prose_runs")
        .updateOne({ _id: requestId as never }, { $set: { availableAt: new Date(0) } });
      const contexts: any[] = [];
      assert.equal(
        await processProseStep(
          db,
          async ({ input }) => {
            contexts.push(JSON.parse(input));
            return { text: "The notice fluttered.", recap: "Mara found the notice." };
          },
          run.model,
        ),
        true,
      );
      release({ text: "A stale worker's text.", recap: "Stale recap." });
      await slow;
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.nextIndex, 1);
      await assert.rejects(
        () => adoptWorkingManuscript(db, projectId, requestId),
        /complete working manuscript/,
      );
      assert.equal(saved.scenes[0]?.text, "The notice fluttered.");
      assert.equal(contexts[0].scene.title, "The warning");
      assert.equal(contexts[0].characters[0].description, "A cautious keeper.");
      assert.ok(!JSON.stringify(contexts[0]).includes("Mara reaches the gate"));
      await processProseStep(
        db,
        async () => {
          throw Error("Synthetic rejection");
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "failed");
      assert.equal(saved.nextIndex, 1);
      await retryProseRun(db, projectId, requestId);
      await processProseStep(
        db,
        async ({ input }) => {
          contexts.push(JSON.parse(input));
          return { text: "She stopped at the gate.", recap: "Mara reached the gate." };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "queued");
      await processProseStep(
        db,
        async ({ schemaName, input }) => {
          assert.equal(schemaName, "storymatic_manuscript_review");
          assert.equal(JSON.parse(input).coverage, "full prose");
          assert.equal(JSON.parse(input).authorDirection, "Keep the prose spare.");
          assert.equal(JSON.parse(input).plans[0].summary, "Mara finds a notice.");
          assert.equal(JSON.parse(input).scenes[0].wordCount, 3);
          return {
            findings: [
              {
                sceneIds: ["first"],
                concern: "The notice is vague.",
                suggestion: "Clarify it.",
                excerpt: "notice fluttered",
              },
            ],
          };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "complete");
      assert.equal(saved.review?.findings[0]?.quoteVerified, true);
      assert.equal(saved.nextIndex, 2);
      assert.match(contexts[1].priorRecaps, /Mara found the notice/);
      assert.match(contexts[1].previousProseEnd, /notice fluttered/);
      assert.equal(await db.collection("scenes").countDocuments({ project_id: projectId }), 0);
      const originalChapter = randomUUID(),
        originalScene = randomUUID(),
        chapterId = randomUUID();
      await db.collection("chapters").insertOne({
        _id: originalChapter as never,
        id: originalChapter,
        project_id: projectId,
        position: 1,
        title: "Author chapter",
        deleted_at: null,
      });
      await db.collection("scenes").insertOne({
        _id: originalScene as never,
        id: originalScene,
        project_id: projectId,
        chapter_id: originalChapter,
        plain_text: "Author's existing work",
        deleted_at: null,
      });
      const targets = saved.scenes.map((scene, index) => ({
        unit: scene.unit,
        chapterId,
        sceneRecordId: randomUUID(),
        revisionId: randomUUID(),
        chapterPosition: 2,
        scenePosition: index + 1,
      }));
      await db.collection("story_prose_runs").updateOne(
        { _id: requestId as never },
        {
          $set: {
            adoption: { status: "adopting", targets, startedAt: new Date().toISOString() },
          },
        },
      );
      await assert.rejects(() => exportProjectArchive(db, projectId), /Finish adding/);
      await db.collection("chapters").insertOne({
        _id: chapterId as never,
        id: chapterId,
        project_id: projectId,
        prose_run_id: requestId,
        title: "One",
        position: 2,
        deleted_at: null,
      });
      await db.collection("scenes").insertOne({
        _id: targets[0]!.sceneRecordId as never,
        id: targets[0]!.sceneRecordId,
        project_id: projectId,
        chapter_id: chapterId,
        prose_run_id: requestId,
        plain_text: "Author edited this after interruption",
        deleted_at: null,
      });
      await db
        .collection("scenes")
        .updateOne(
          { id: targets[0]!.sceneRecordId },
          { $set: { deleted_at: new Date().toISOString() } },
        );
      await assert.rejects(
        () => adoptWorkingManuscript(db, projectId, requestId),
        /moved to trash/,
      );
      await db
        .collection("scenes")
        .updateOne({ id: targets[0]!.sceneRecordId }, { $set: { deleted_at: null } });
      const adopted = await adoptWorkingManuscript(db, projectId, requestId);
      assert.equal(adopted.status, "adopted");
      assert.equal(
        (await db.collection("scenes").findOne({ id: originalScene }))?.["plain_text"],
        "Author's existing work",
      );
      assert.equal(
        (await db.collection("scenes").findOne({ id: targets[0]!.sceneRecordId }))?.["plain_text"],
        "Author edited this after interruption",
      );
      await adoptWorkingManuscript(db, projectId, requestId);
      assert.equal(await db.collection("scenes").countDocuments({ project_id: projectId }), 3);
      const imported = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restored = (await listProseRuns(db, imported.projectId))[0]!;
      assert.equal(restored.state, "complete");
      assert.equal(restored.scenes[0]?.text, "The notice fluttered.");
      assert.equal(restored.scenes[1]?.text, "She stopped at the gate.");
      assert.equal(
        restored.draftId,
        (await db.collection("story_drafts").findOne({ projectId: imported.projectId }))?.["id"],
      );
      assert.notEqual(restored._id, run._id);
      assert.equal(restored.adoption?.status, "adopted");
      await adoptWorkingManuscript(db, imported.projectId, restored._id);
      assert.equal(
        await db.collection("scenes").countDocuments({ project_id: imported.projectId }),
        3,
      );
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "large manuscript review discloses recap-only coverage and does not verify invented quotations",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_prose_review_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
      draftId = randomUUID(),
      runId = randomUUID();
    try {
      await db
        .collection("projects")
        .insertOne({ id: projectId, title: "Synthetic", owner_id: "local", deleted_at: null });
      const scenes = Array.from({ length: 7 }, (_, i) => ({
        id: `scene_${i}`,
        unit: "One",
        title: `Scene ${i}`,
        summary: "A brief plan.",
        pov: "Mara",
        people: ["Mara"],
        threads: [],
        when: "Today",
        turn: "A choice",
        knowledge: "",
        awareness: [],
      }));
      await db.collection("story_drafts").insertOne({
        id: draftId,
        projectId,
        version: 1,
        status: "complete",
        format: "novel",
        draft: {
          title: "Synthetic",
          work: { title: "Synthetic", voice: "Plain", scenes, elements: [] },
        },
      });
      const run = await startProseRun(db, projectId, 1, runId, "");
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            nextIndex: 7,
            scenes: run.scenes.map((s) => ({
              ...s,
              text: "A".repeat(11000),
              recap: "The character reaches the gate.",
            })),
          },
        },
      );
      await processProseStep(
        db,
        async ({ input }) => {
          const context = JSON.parse(input);
          assert.equal(context.coverage, "recap excerpts");
          assert.equal(context.scenes.length, 7);
          return {
            findings: [
              {
                sceneIds: ["scene_0"],
                concern: "Check the gate.",
                suggestion: "Review it.",
                excerpt: "fabricated quotation",
              },
            ],
          };
        },
        run.model,
      );
      const result = (await listProseRuns(db, projectId))[0]!;
      assert.equal(result.review?.coverage, "recap excerpts");
      assert.equal(result.review?.sceneCount, 7);
      assert.equal(result.review?.findings[0]?.quoteVerified, false);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
