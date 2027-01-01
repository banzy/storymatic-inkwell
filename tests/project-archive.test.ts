import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { BSON, MongoClient } from "mongodb";
import { DraftStore, sourceManifest } from "../src/lib/draft/store.server";
import {
  exportManuscriptMarkdown,
  exportProjectArchive,
  importProjectArchive,
} from "../src/lib/project-archive/archive.server";

test(
  "project backup restores manuscripts, linked records, and safe version source history into a separate project",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_archive_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
      chapterId = randomUUID(),
      sceneId = randomUUID();
    try {
      await db.collection("projects").insertOne({
        id: projectId,
        title: "Synthetic archive",
        owner_id: "local",
        deleted_at: null,
      });
      await db.collection("chapters").insertOne({
        id: chapterId,
        project_id: projectId,
        title: "First",
        position: 1,
        deleted_at: null,
      });
      await db.collection("scenes").insertMany([
        {
          id: sceneId,
          project_id: projectId,
          chapter_id: chapterId,
          title: "Opened",
          position: 1,
          deleted_at: null,
          content: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: `Original ${sceneId}` }] },
            ],
          },
        },
        {
          id: randomUUID(),
          project_id: projectId,
          chapter_id: chapterId,
          title: "Unopened",
          position: 2,
          deleted_at: null,
          content: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "A second saved scene." }] },
            ],
          },
        },
      ]);
      await db.collection("scene_revisions").insertOne({
        id: randomUUID(),
        project_id: projectId,
        scene_id: sceneId,
        content: { type: "doc", content: [] },
      });
      const store = new DraftStore(db);
      const a = await store.addTalk(projectId, randomUUID(), "The keeper has a secret.");
      const b = await store.addTalk(projectId, randomUUID(), "Abandoned decision.");
      const c = await store.addTalk(projectId, randomUUID(), "New decision.");
      const versionId = randomUUID();
      const oldDraft = { title: "Synthetic", premise: { id: "internal-work-id", text: "Kept" } };
      await db.collection("story_drafts").insertMany([
        {
          id: versionId,
          projectId,
          version: 1,
          status: "complete",
          format: "novel",
          model: "synthetic",
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          sourceCharacters: a.text.length,
          sourceEntries: 1,
          sourceManifest: sourceManifest([a]),
          basedOnVersion: null,
          draft: oldDraft,
          error: null,
        },
        {
          id: randomUUID(),
          projectId,
          version: 2,
          status: "complete",
          format: "novel",
          model: "synthetic",
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          sourceCharacters: a.text.length,
          sourceEntries: 1,
          sourceManifest: sourceManifest([a], [b.id]),
          basedOnVersion: 1,
          draft: oldDraft,
          error: null,
        },
      ]);
      await db.collection("story_jobs").insertOne({
        id: versionId,
        state: "done",
        availableAt: new Date(),
        payload: { projectId, sources: [a], version: { id: versionId, draft: oldDraft } },
      });
      const markdown = await exportManuscriptMarkdown(db, projectId);
      assert.match(markdown, /A second saved scene/);
      assert.match(markdown, new RegExp(sceneId));
      const archive = await exportProjectArchive(db, projectId);
      const requestId = randomUUID();
      const imported = await importProjectArchive(db, archive, requestId);
      assert.notEqual(imported.projectId, projectId);
      assert.deepEqual(await importProjectArchive(db, archive, requestId), imported);
      await assert.rejects(
        () => importProjectArchive(db, archive + " ", requestId),
        /different backup/,
      );
      const newChapter = await db
        .collection("chapters")
        .findOne({ project_id: imported.projectId });
      const newScene = await db
        .collection("scenes")
        .findOne({ project_id: imported.projectId, title: "Opened" });
      assert.notEqual(newScene?.["id"], sceneId);
      assert.equal(newScene?.["chapter_id"], newChapter?.["id"]);
      assert.match(JSON.stringify(newScene?.["content"]), new RegExp(sceneId));
      assert.equal(
        (await db.collection("scene_revisions").findOne({ project_id: imported.projectId }))?.[
          "scene_id"
        ],
        newScene?.["id"],
      );
      const importedStore = new DraftStore(db);
      const latest = await importedStore.latestComplete(imported.projectId);
      assert.deepEqual(latest?.draft, oldDraft);
      const active = await importedStore.activeSources(imported.projectId, latest);
      assert.deepEqual(active.sources.map((s) => s.text).sort(), [a.text, c.text].sort());
      assert.equal(active.excludedIds.length, 1);
      const restored = await importedStore.restore(imported.projectId, 1);
      assert.equal(restored.version, 3);
      assert.deepEqual(
        (await importedStore.activeSources(imported.projectId, restored)).sources.map(
          (s) => s.text,
        ),
        [a.text],
      );
      assert.equal((await store.latestComplete(projectId))?.version, 2);
      const malformed = BSON.EJSON.parse(archive) as any;
      malformed.collections.scenes[0].project_id = randomUUID();
      await assert.rejects(
        () => importProjectArchive(db, BSON.EJSON.stringify(malformed), randomUUID()),
        /different project/,
      );
      await db
        .collection("story_jobs")
        .updateOne({ id: versionId }, { $set: { state: "running" } });
      await assert.rejects(() => exportProjectArchive(db, projectId), /worker to finish/);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);

test(
  "backup remaps Develop conversation sources and their manifest hashes",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!);
    await client.connect();
    const db = client.db("storymatic_engine_archive_" + randomUUID().replaceAll("-", ""));
    const projectId = randomUUID(),
      turnId = randomUUID(),
      createdAt = new Date().toISOString();
    const source = { id: turnId, text: "A lighthouse holds the secret.", createdAt };
    try {
      await db
        .collection("projects")
        .insertOne({
          id: projectId,
          title: "Synthetic Develop",
          owner_id: "local",
          deleted_at: null,
        });
      await db
        .collection<{ _id: string; projectId: string; turns: unknown[] }>("book_engines")
        .insertOne({
          _id: projectId,
          projectId,
          schemaVersion: 1,
          revision: 1,
          bookVersion: 0,
          items: [],
          changes: [],
          turns: [{ ...source, status: "complete", proposals: [], draft: null }],
        });
      await db
        .collection("story_drafts")
        .insertOne({
          id: randomUUID(),
          projectId,
          version: 1,
          status: "complete",
          format: "novel",
          model: "synthetic",
          createdAt,
          finishedAt: createdAt,
          sourceCharacters: source.text.length,
          sourceEntries: 1,
          sourceManifest: sourceManifest([source]),
          basedOnVersion: null,
          draft: { title: "Synthetic" },
          error: null,
        });
      const imported = await importProjectArchive(
        db,
        await exportProjectArchive(db, projectId),
        randomUUID(),
      );
      const store = new DraftStore(db);
      const version = await store.latestComplete(imported.projectId);
      const active = await store.activeSources(imported.projectId, version);
      assert.equal(active.sources[0]?.text, source.text);
      assert.notEqual(active.sources[0]?.id, turnId);
      assert.equal(active.sources[0]?.id, version?.sourceManifest?.included[0]?.id);
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  },
);
