import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db, getDatabase } from "../src/integrations/mongodb/db";

test(
  "saving identical scene prose preserves its evidence version",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async () => {
    const previousUri = process.env["MONGODB_URI"];
    const previousDb = process.env["MONGODB_DB"];
    process.env["MONGODB_URI"] = process.env["STORYMATIC_TEST_MONGODB_URI"];
    process.env["MONGODB_DB"] = `storymatic_adapter_test_${randomUUID().replaceAll("-", "")}`;
    const database = getDatabase();
    const sceneId = randomUUID();
    const firstVersion = randomUUID();
    try {
      await database.client.connect();
      const scenes = database.collection("scenes");
      await scenes.insertOne({ id: sceneId, plain_text: "First", content_version: firstVersion });

      const save = async (plainText: string) => {
        const { error } = await db
          .from("scenes")
          .update({ plain_text: plainText, word_count: 1 })
          .eq("id", sceneId);
        assert.equal(error, null);
        return scenes.findOne({ id: sceneId });
      };

      assert.equal((await save("First"))?.["content_version"], firstVersion);
      const changedVersion = (await save("Second"))?.["content_version"];
      assert.notEqual(changedVersion, firstVersion);
      assert.equal((await save("Second"))?.["content_version"], changedVersion);
      const { error } = await db.from("scenes").update({ title: "Renamed" }).eq("id", sceneId);
      assert.equal(error, null);
      assert.equal((await scenes.findOne({ id: sceneId }))?.["content_version"], changedVersion);
    } finally {
      await database.dropDatabase();
      await database.client.close();
      if (previousUri === undefined) delete process.env["MONGODB_URI"];
      else process.env["MONGODB_URI"] = previousUri;
      if (previousDb === undefined) delete process.env["MONGODB_DB"];
      else process.env["MONGODB_DB"] = previousDb;
    }
  },
);
