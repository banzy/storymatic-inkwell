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
            findingChecks: [],
            findings: [
              {
                sceneIds: ["first"],
                concern: "The notice is vague.",
                suggestion: "Clarify it.",
                excerpt: "notice fluttered",
                citations: [{ sceneId: "first", excerpt: "notice fluttered" }],
              },
              {
                sceneIds: ["first", "second"],
                concern: "They contradict.",
                suggestion: "Compare them.",
                excerpt: "notice fluttered",
                citations: [{ sceneId: "first", excerpt: "notice fluttered" }],
              },
            ],
          };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "complete");
      assert.equal(saved.review?.findings[0]?.quoteVerified, true);
      assert.equal(saved.review?.findings[1]?.quoteVerified, false);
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
        id: i === 0 ? "a2345678-1234-4234-8234-123456789abc" : `scene_${i}`,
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
            findingChecks: [],
            findings: [
              {
                sceneIds: ["a2345678-1234-4234-8234-123456789abc"],
                concern: "Check the gate.",
                suggestion: "Review it.",
                excerpt: "fabricated quotation",
                citations: [
                  {
                    sceneId: "a2345678-1234-4234-8234-123456789abc",
                    excerpt: "fabricated quotation",
                  },
                ],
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
      const imported = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restored = (await listProseRuns(db, imported.projectId))[0]!;
      assert.equal(restored.scenes[0]?.sceneId, "a2345678-1234-4234-8234-123456789abc");
      assert.equal(restored.review?.findings[0]?.sceneIds[0], restored.scenes[0]?.sceneId);
      assert.equal(
        restored.review?.findings[0]?.citations?.[0]?.sceneId,
        restored.scenes[0]?.sceneId,
      );
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "length revisions are checkpointed, bounded, and keep the original when no improvement is possible",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_length_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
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
        summary: "A scene.",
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
            scenes: [scene("first"), scene("second")],
            elements: [],
          },
        },
      });
      const target = { min: 50, max: 60 };
      const run = await startProseRun(db, projectId, 1, runId, "", target);
      await assert.rejects(
        () => startProseRun(db, projectId, 1, runId, "", { min: 55, max: 60 }),
        /different draft/,
      );
      const make = (n: number) => Array(n).fill("word").join(" ");
      await processProseStep(
        db,
        async ({ schemaName }) => {
          assert.equal(schemaName, "storymatic_scene_prose");
          return { text: make(80), recap: "The first scene happened." };
        },
        run.model,
      );
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.nextIndex, 0);
      assert.equal(saved.scenes[0]?.lengthCheck?.status, "pending");
      assert.equal(saved.scenes[0]?.initial?.text, make(80));
      await processProseStep(
        db,
        async ({ schemaName, input }) => {
          assert.equal(schemaName, "storymatic_scene_length_revision");
          assert.equal(JSON.parse(input).originalWords, 80);
          return { text: make(55), recap: "The first scene happened." };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.nextIndex, 1);
      assert.equal(saved.scenes[0]?.text, make(55));
      assert.equal(saved.scenes[0]?.initial?.text, make(80));
      assert.equal(saved.scenes[0]?.lengthCheck?.withinRange, true);
      await processProseStep(
        db,
        async () => ({ text: make(80), recap: "The second scene happened." }),
        run.model,
      );
      await processProseStep(
        db,
        async () => ({ text: make(100), recap: "The second scene happened." }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.scenes[1]?.text, make(80));
      assert.equal(saved.scenes[1]?.lengthCheck?.status, "unchanged");
      assert.equal(saved.scenes[1]?.lengthCheck?.withinRange, false);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "selected continuity correction stays a proposal until accepted and triggers a new review",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_correction_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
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
        summary: "A scene.",
        pov: "Mara",
        people: ["Mara"],
        threads: [],
        when: "Today",
        chronology: id === "first" ? 1 : 2,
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
            scenes: [scene("first"), scene("second")],
            elements: [
              { id: "mara", kind: "character", title: "Mara" },
              { id: "plot", kind: "main_plot", title: "The gate" },
              { id: "secret", kind: "secret", title: "A secret", reveal: "never" },
            ],
          },
        },
      });
      const run = await startProseRun(db, projectId, 1, runId, "Keep the gate closed.");
      const finished = run.scenes.map((item, index) => ({
        ...item,
        text: index ? "The gate opened at noon." : "The gate remained locked.",
        recap: index ? "The gate opened." : "The gate was locked.",
      }));
      const finding = {
        sceneIds: ["first", "second"],
        concern: "The gate opens unexpectedly.",
        suggestion: "Keep it closed.",
        excerpt: "The gate opened at noon.",
        quoteVerified: false,
      };
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            state: "complete",
            nextIndex: 2,
            scenes: finished,
            review: { coverage: "full prose", sceneCount: 2, findings: [finding] },
          },
        },
      );
      const { requestProseRepair, decideProseRepair, retryProseRepairCheck } =
        await import("../src/lib/manuscript-draft/repair.server");
      await requestProseRepair(
        db,
        projectId,
        runId,
        0,
        "second",
        repairId,
        "Keep the gate closed.",
      );
      await requestProseRepair(
        db,
        projectId,
        runId,
        0,
        "second",
        repairId,
        "Keep the gate closed.",
      );
      await assert.rejects(
        () => requestProseRepair(db, projectId, runId, 0, "first", repairId),
        /different finding/,
      );
      await processProseStep(
        db,
        async ({ schemaName, input }) => {
          assert.equal(schemaName, "storymatic_prose_correction");
          assert.match(JSON.parse(input).previousSceneEnd, /remained locked/);
          assert.equal(JSON.parse(input).authorCorrectionDirection, "Keep the gate closed.");
          assert.equal(JSON.parse(input).citedScenes.length, 2);
          return {
            text: "The gate remained closed at noon.",
            recap: "The gate stayed closed.",
            notes: "Kept the gate closed.",
            needsDecision: false,
            planSummary: "The gate stays closed at noon.",
          };
        },
        run.model,
      );
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.scenes[1]?.text, "The gate opened at noon.");
      assert.equal(saved.repair?.status, "verifying");
      assert.equal(saved.repair?.candidate?.text, "The gate remained closed at noon.");
      await processProseStep(
        db,
        async ({ schemaName, input }) => {
          assert.equal(schemaName, "storymatic_prose_correction_check");
          assert.match(JSON.stringify(JSON.parse(input).citedScenes), /remained closed/);
          assert.equal(JSON.parse(input).plans.length, 2);
          assert.equal(JSON.parse(input).originalScene, "The gate opened at noon.");
          return {
            status: "supported",
            explanation: "The gate is consistent.",
            concerns: [],
            citations: [
              { sceneId: "first", excerpt: "gate remained locked" },
              { sceneId: "second", excerpt: "fabricated quotation" },
            ],
          };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.status, "ready");
      assert.equal(saved.repair?.verification?.status, "uncertain");
      assert.equal(saved.repair?.verification?.quoteVerified, false);
      // Reclaim a stopped verification without losing the candidate or accepting a stale result.
      await db
        .collection("story_prose_runs")
        .updateOne(
          { _id: runId as never },
          { $set: { state: "queued", availableAt: new Date(), "repair.status": "verifying" } },
        );
      let releaseCheck!: (value: unknown) => void, checkEntered!: () => void;
      const inCheck = new Promise<void>((resolve) => {
        checkEntered = resolve;
      });
      const stale = processProseStep(
        db,
        async () => {
          checkEntered();
          return new Promise((resolve) => {
            releaseCheck = resolve;
          });
        },
        run.model,
      );
      await inCheck;
      await db
        .collection("story_prose_runs")
        .updateOne({ _id: runId as never }, { $set: { availableAt: new Date(0) } });
      await processProseStep(
        db,
        async () => ({
          status: "supported",
          explanation: "Both scenes agree.",
          concerns: [],
          citations: [
            { sceneId: "first", excerpt: "gate remained locked" },
            { sceneId: "second", excerpt: "gate remained closed" },
          ],
        }),
        run.model,
      );
      releaseCheck({
        status: "issues",
        explanation: "Stale result",
        concerns: ["Old finding"],
        citations: [],
      });
      await stale;
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.status, "ready");
      assert.equal(saved.repair?.verification?.status, "supported");
      assert.equal(saved.repair?.verification?.quoteVerified, true);
      await db
        .collection("story_drafts")
        .updateOne(
          { id: draftId },
          { $set: { "draft.work.scenes.1.knowledge": "x".repeat(1500) } },
        );
      await retryProseRepairCheck(db, projectId, runId, repairId);
      await processProseStep(
        db,
        async () => ({
          status: "supported",
          explanation: "Both scenes agree.",
          concerns: [],
          citations: [
            { sceneId: "first", excerpt: "gate remained locked" },
            { sceneId: "second", excerpt: "gate remained closed" },
          ],
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "uncertain");
      assert.match(
        saved.repair?.verification?.explanation ?? "",
        /plans were missing or truncated/,
      );
      await db
        .collection("story_drafts")
        .updateOne({ id: draftId }, { $set: { "draft.work.scenes.1.knowledge": "" } });
      await retryProseRepairCheck(db, projectId, runId, repairId);
      await processProseStep(
        db,
        async () => ({
          status: "supported",
          explanation: "Mostly consistent.",
          concerns: ["The plan still differs."],
          citations: [
            { sceneId: "first", excerpt: "gate remained locked" },
            { sceneId: "second", excerpt: "gate remained closed" },
          ],
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "uncertain");
      assert.match(saved.repair?.verification?.explanation ?? "", /also reported concerns/);
      await db
        .collection("story_prose_runs")
        .updateOne(
          { _id: runId as never },
          { $set: { state: "queued", availableAt: new Date(), "repair.status": "verifying" } },
        );
      await processProseStep(
        db,
        async () => {
          throw Error("Synthetic check failure");
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.status, "ready");
      assert.equal(saved.repair?.verification?.status, "uncertain");
      assert.equal(saved.repair?.candidate?.text, "The gate remained closed at noon.");
      await retryProseRepairCheck(db, projectId, runId, repairId);
      await retryProseRepairCheck(db, projectId, runId, repairId);
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.candidate?.text, "The gate remained closed at noon.");
      await processProseStep(
        db,
        async () => ({
          status: "supported",
          explanation: "Both scenes agree.",
          concerns: [],
          citations: [
            { sceneId: "first", excerpt: "gate remained locked" },
            { sceneId: "second", excerpt: "gate remained closed" },
          ],
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.verification?.status, "supported");
      await assert.rejects(() => adoptWorkingManuscript(db, projectId, runId), /Apply or dismiss/);
      const imported = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restored = (await listProseRuns(db, imported.projectId))[0]!;
      assert.equal(restored.repair?.status, "ready");
      assert.equal(restored.repair?.direction, "Keep the gate closed.");
      assert.equal(restored.repair?.candidate?.text, "The gate remained closed at noon.");
      assert.notEqual(restored.repair?.id, repairId);
      assert.equal(restored.repair?.planReferences?.people[0]?.ref, "mara");
      assert.equal(restored.repair?.relatedPlanSnapshots?.[0]?.sceneId, "first");
      await assert.rejects(
        () => decideProseRepair(db, projectId, runId, repairId, "apply", "  "),
        /nonempty/,
      );
      await assert.rejects(
        () =>
          decideProseRepair(db, projectId, runId, repairId, "apply", undefined, undefined, {
            people: ["Unknown"],
          }),
        /existing character/,
      );
      await assert.rejects(
        () =>
          decideProseRepair(db, projectId, runId, repairId, "apply", undefined, undefined, {
            threads: ["Unknown"],
          }),
        /existing plot/,
      );
      await assert.rejects(
        () =>
          decideProseRepair(db, projectId, runId, repairId, "apply", undefined, undefined, {
            awareness: [
              { who: "audience", secret: "secret", state: "knows", evidence: "A revelation" },
            ],
          }),
        /before its permitted scene/,
      );
      await assert.rejects(
        () =>
          decideProseRepair(
            db,
            projectId,
            runId,
            repairId,
            "apply",
            undefined,
            undefined,
            undefined,
            [{ sceneId: "outside", summary: "No permission." }],
          ),
        /outside the selected finding/,
      );
      await assert.rejects(
        () =>
          decideProseRepair(
            db,
            projectId,
            runId,
            repairId,
            "apply",
            undefined,
            undefined,
            undefined,
            [{ sceneId: "first", structure: { people: ["Unknown"] } }],
          ),
        /existing character/,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.scenes[1]?.text, "The gate opened at noon.");
      assert.equal(saved.repair?.status, "ready");
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            planAdjustments: [
              {
                sceneId: "first",
                summary: "Changed elsewhere",
                previousSummary: "A scene.",
                repairId: "other",
              },
            ],
          },
        },
      );
      await assert.rejects(
        () =>
          decideProseRepair(
            db,
            projectId,
            runId,
            repairId,
            "apply",
            undefined,
            undefined,
            undefined,
            [{ sceneId: "first", summary: "New plan" }],
          ),
        /related working plan changed/,
      );
      await db
        .collection("story_prose_runs")
        .updateOne({ _id: runId as never }, { $unset: { planAdjustments: "" } });
      const relatedPlans = [
        { sceneId: "first", summary: "Mara keeps the gate locked.", structure: { chronology: 3 } },
      ];
      const structure = {
        chronology: 4,
        people: ["Mara"],
        threads: ["The gate"],
        awareness: [
          {
            who: "mara",
            secret: "secret",
            state: "suspects" as const,
            evidence: "Mara sees the gate closed.",
          },
        ],
      };
      await decideProseRepair(
        db,
        projectId,
        runId,
        repairId,
        "apply",
        "The gate stays closed at noon.",
        { when: "At noon", knowledge: "Both know the gate remains closed." },
        structure,
        relatedPlans,
      );
      await decideProseRepair(
        db,
        projectId,
        runId,
        repairId,
        "apply",
        "The gate stays closed at noon.",
        { when: "At noon", knowledge: "Both know the gate remains closed." },
        structure,
        relatedPlans,
      );
      await assert.rejects(
        () => decideProseRepair(db, projectId, runId, repairId, "apply", "A different plan."),
        /different plan adjustment/,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.scenes[0]?.text, finished[0]?.text);
      assert.equal(saved.scenes[1]?.text, "The gate remained closed at noon.");
      assert.equal(saved.repair?.originalText, "The gate opened at noon.");
      assert.equal(
        saved.planAdjustments?.find((item) => item.sceneId === "first")?.summary,
        "Mara keeps the gate locked.",
      );
      assert.equal(
        saved.planAdjustments?.find((item) => item.sceneId === "first")?.structure?.chronology,
        3,
      );
      assert.equal(saved.planAdjustments?.[0]?.summary, "The gate stays closed at noon.");
      assert.equal(saved.planAdjustments?.[0]?.fields?.when, "At noon");
      assert.deepEqual(saved.planAdjustments?.[0]?.structure, structure);
      assert.equal(saved.planAdjustments?.[0]?.previousStructure?.chronology, 2);
      assert.equal(
        saved.planAdjustments?.[0]?.fields?.knowledge,
        "Both know the gate remains closed.",
      );
      assert.equal(saved.state, "queued");
      await processProseStep(
        db,
        async ({ input }) => {
          assert.equal(JSON.parse(input).previousFindings[0].concern, finding.concern);
          assert.equal(JSON.parse(input).recentCorrection.notes, "Kept the gate closed.");
          assert.equal(JSON.parse(input).recentCorrection.sceneId, "second");
          assert.equal(
            JSON.parse(input).plans.find((item: { id: string }) => item.id === "second").summary,
            "The gate stays closed at noon.",
          );
          const firstPlan = JSON.parse(input).plans.find(
            (item: { id: string }) => item.id === "first",
          );
          assert.equal(firstPlan.summary, "Mara keeps the gate locked.");
          assert.equal(firstPlan.chronology, 3);
          const secondPlan = JSON.parse(input).plans.find(
            (item: { id: string }) => item.id === "second",
          );
          assert.equal(secondPlan.when, "At noon");
          assert.equal(secondPlan.chronology, 4);
          assert.match(secondPlan.additionalPlanJsonExcerpt, /The gate/);
          assert.equal(secondPlan.knowledge, "Both know the gate remains closed.");
          return { findings: [], findingChecks: [] };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.state, "complete");
      assert.equal(saved.repair?.priorReview?.findings.length, 1);
      assert.equal(saved.review?.findings.length, 1);
      assert.equal(saved.review?.findings[0]?.carriedForward, true);
      assert.equal(saved.review?.priorChecks?.[0]?.status, "uncertain");
      const restoredPlan = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const restoredRun = (await listProseRuns(db, restoredPlan.projectId))[0]!;
      assert.equal(restoredRun.planAdjustments?.[0]?.summary, "The gate stays closed at noon.");
      assert.equal(restoredRun.planAdjustments?.[0]?.sceneId, "second");
      assert.equal(
        restoredRun.planAdjustments?.find((item) => item.sceneId === "first")?.summary,
        "Mara keeps the gate locked.",
      );
      assert.deepEqual(restoredRun.planAdjustments?.[0]?.structure, structure);
      assert.equal(
        restoredRun.planAdjustments?.[0]?.fields?.knowledge,
        "Both know the gate remains closed.",
      );
      assert.notEqual(restoredRun.planAdjustments?.[0]?.repairId, repairId);
      const newRequest = randomUUID();
      await requestProseRepair(
        db,
        projectId,
        runId,
        0,
        "second",
        newRequest,
        "Check the gate again.",
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.finding.concern, finding.concern);
      await processProseStep(
        db,
        async ({ input }) => {
          const plan = JSON.parse(input).plan;
          assert.equal(plan.when, "At noon");
          assert.equal(plan.chronology, 4);
          assert.equal(plan.awareness[0].who, "mara");
          assert.equal(plan.knowledge, "Both know the gate remains closed.");
          return {
            text: "The gate remained closed at noon.",
            recap: "The gate stayed closed.",
            notes: "Confirm timing.",
            needsDecision: true,
            planSummary: "",
            planFields: { when: "Later", pov: "", knowledge: "", turn: "" },
          };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.repair?.candidate?.planFields?.when, "Later");
      assert.equal(saved.planAdjustments?.[0]?.fields?.when, "At noon");
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "follow-up prose reviews preserve omitted concerns and require evidence from all cited scenes",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_prose_checks_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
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
            scenes: [scene("first"), scene("second")],
            elements: [],
          },
        },
      });
      const run = await startProseRun(db, projectId, 1, runId, "");
      const first = "The gate remained locked all day.",
        second = "The gate remained closed at noon.";
      const finding = {
        sceneIds: ["first", "second"],
        concern: "The gate's status differs.",
        suggestion: "Compare the two scenes.",
        excerpt: first,
        quoteVerified: true,
      };
      const priorReview = { coverage: "full prose", sceneCount: 2, findings: [finding] };
      const repair = {
        id: randomUUID(),
        sceneId: "second",
        findingIndex: 0,
        finding,
        originalText: "The gate opened.",
        originalRecap: "It opened.",
        status: "applied",
        priorReview,
      };
      const setUp = async (long = false) =>
        db.collection("story_prose_runs").updateOne(
          { _id: runId as never },
          {
            $set: {
              state: "queued",
              availableAt: new Date(),
              nextIndex: 2,
              scenes: run.scenes.map((item, index) => ({
                ...item,
                text: (index ? second : first) + (long ? " x".repeat(35000) : ""),
                recap: index ? second : first,
              })),
              repair,
            },
            $unset: { review: "" },
          },
        );
      const firstCitation = { sceneId: "first", excerpt: "gate remained locked" },
        secondCitation = { sceneId: "second", excerpt: "gate remained closed" };
      const check = (citations: (typeof firstCitation)[]) => ({
        index: 0,
        status: "resolved",
        explanation: "Both scenes agree.",
        citations,
      });
      await setUp();
      await processProseStep(
        db,
        async () => ({ findings: [], findingChecks: [check([firstCitation])] }),
        run.model,
      );
      let saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.priorChecks?.[0]?.status, "uncertain");
      assert.equal(saved.review?.findings[0]?.carriedForward, true);
      await setUp();
      await processProseStep(
        db,
        async () => ({ findings: [], findingChecks: [check([firstCitation, secondCitation])] }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.priorChecks?.[0]?.status, "resolved");
      assert.equal(saved.review?.findings.length, 0);
      assert.equal(saved.review?.resolvedHistory?.length, 1);
      const earlierReview = saved.review;
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: { state: "queued", availableAt: new Date(), "repair.priorReview": earlierReview },
          $unset: { review: "" },
        },
      );
      await processProseStep(
        db,
        async ({ input }) => {
          const data = JSON.parse(input);
          assert.equal(data.previousAssessments[0].status, "resolved");
          assert.equal(data.plans[0].chronology, null);
          assert.match(data.plans[0].additionalPlanJsonExcerpt, /people/);
          return {
            findings: Array.from({ length: 2 }, () => ({
              sceneIds: finding.sceneIds,
              concern: finding.concern,
              suggestion: finding.suggestion,
              excerpt: finding.excerpt,
              citations: [firstCitation, secondCitation],
            })),
            findingChecks: [],
          };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.resolvedHistory?.[0]?.status, "resolved");
      assert.equal(saved.review?.findings.length, 1);
      await setUp();
      await processProseStep(
        db,
        async () => ({
          findings: [],
          findingChecks: [
            check([firstCitation, secondCitation]),
            check([firstCitation, secondCitation]),
          ],
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.priorChecks?.[0]?.status, "uncertain");
      assert.equal(saved.review?.findings.length, 1);
      await setUp(true);
      await processProseStep(
        db,
        async () => ({ findings: [], findingChecks: [check([firstCitation, secondCitation])] }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.coverage, "recap excerpts");
      assert.equal(saved.review?.priorChecks?.[0]?.status, "uncertain");
      await setUp();
      const repeated = Array.from({ length: 42 }, (_, index) => ({
        ...finding,
        concern: `The relay signal returns after the deadline and causes a timing conflict number ${index}`,
      }));
      const distinct = {
        ...finding,
        sceneIds: ["first"],
        concern: "The character learns the name before meeting the witness.",
      };
      await db
        .collection("story_prose_runs")
        .updateOne(
          { _id: runId as never },
          { $set: { reviewCursor: 0, "repair.priorReview.findings": [...repeated, distinct] } },
        );
      await processProseStep(
        db,
        async ({ input }) => {
          const previous = JSON.parse(input).previousFindings as Array<{ index: number }>;
          assert.equal(previous.length, 40);
          assert.ok(previous.some((item) => item.index === 42));
          return {
            findings: [],
            findingChecks: previous.map(({ index }) => ({
              ...check([firstCitation, secondCitation]),
              status: "unresolved",
              index,
            })),
          };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.priorChecks?.length, 43);
      assert.equal(saved.review?.findings.length, 43);
      await setUp();
      await db
        .collection("story_prose_runs")
        .updateOne({ _id: runId as never }, { $set: { reviewCursor: 0 } });
      await setUp();
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            "repair.priorReview.findings": Array.from({ length: 41 }, (_, index) => ({
              ...finding,
              concern: `Distinct concern ${index}`,
            })),
          },
        },
      );
      await processProseStep(
        db,
        async ({ input }) => {
          assert.equal(JSON.parse(input).previousFindings.length, 40);
          return {
            findings: [],
            findingChecks: Array.from({ length: 40 }, (_, index) => ({
              ...check([firstCitation, secondCitation]),
              index,
            })),
          };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.priorChecks?.length, 41);
      assert.equal(saved.review?.priorChecks?.[40]?.status, "uncertain");
      assert.equal(saved.review?.findings.length, 1);
      assert.equal(saved.review?.findings[0]?.concern, "Distinct concern 40");
      await setUp();
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            reviewCursor: 0,
            "repair.priorReview.findings": Array.from({ length: 41 }, (_, index) => ({
              ...finding,
              concern: `Distinct concern ${index}`,
            })),
          },
        },
      );
      await processProseStep(
        db,
        async () => ({
          findings: [],
          findingChecks: Array.from({ length: 40 }, (_, index) => ({
            ...check([firstCitation, secondCitation]),
            status: "unresolved",
            index,
          })),
        }),
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.findings.length, 41);
      const previousReview = saved.review;
      await db.collection("story_prose_runs").updateOne(
        { _id: runId as never },
        {
          $set: {
            state: "queued",
            availableAt: new Date(),
            "repair.priorReview": previousReview,
          },
          $unset: { review: "" },
        },
      );
      await processProseStep(
        db,
        async ({ input }) => {
          assert.equal(JSON.parse(input).previousFindings[0].index, 40);
          return { findings: [], findingChecks: [] };
        },
        run.model,
      );
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.findings.length, 41);
      await setUp();
      await db
        .collection("story_prose_runs")
        .updateOne(
          { _id: runId as never },
          { $set: { "repair.priorReview.findings": [finding, { ...finding, excerpt: second }] } },
        );
      await processProseStep(db, async () => ({ findings: [], findingChecks: [] }), run.model);
      saved = (await listProseRuns(db, projectId))[0]!;
      assert.equal(saved.review?.findings.length, 2);
      assert.notEqual(saved.review?.findings[0]?.excerpt, saved.review?.findings[1]?.excerpt);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
