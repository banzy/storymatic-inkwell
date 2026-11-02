import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { analysisSchema, supportedClaims } from "../src/lib/evidence/model";
import { selectPassages, verifySources } from "../src/lib/evidence/context";
import { EvidenceStore } from "../src/lib/evidence/store.server";

const prose = "Mara slipped the silver key into her father's desk before Elena entered.";
const changed = "Mara put a folded map on the table. Elena entered and closed the door.";
const fixture = () => ({
  entities: [{ kind: "object", name: "silver key", identity: null, current_state: null }],
  claims: [
    {
      subject: "silver key",
      assertion: "Mara hides the silver key in her father's desk.",
      claim_kind: "event",
      basis: "explicit",
      truth_type: "canonical",
      knowledge_holder: null,
      knowledge_state: null,
      quote: prose,
    },
  ],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

test("claims need an exact quote; speculative readings cannot promote themselves to canon", () => {
  const data = fixture();
  data.claims.push({
    ...data.claims[0]!,
    assertion: "Elena stole the key.",
    quote: "Elena stole the key.",
  });
  data.claims.push({
    ...data.claims[0]!,
    assertion: "Mara may be hiding something from Elena.",
    basis: "speculative",
  });
  data.claims.push({ ...data.claims[0]!, assertion: "Mara distrusts Elena.", basis: "inferred" });
  data.claims.push(data.claims[0]!);
  const claims = supportedClaims(analysisSchema.parse(data), prose);
  assert.equal(claims.length, 3);
  assert.deepEqual(
    claims.map((claim) => claim.truth_type),
    ["canonical", "possible", "inferred"],
  );
  assert.equal(prose.slice(claims[0]!.start, claims[0]!.end), prose);
  assert.throws(() =>
    analysisSchema.parse({ ...data, claims: [{ ...data.claims[0], basis: "certain" }] }),
  );
});

test("bounded retrieval finds a rare object beyond the start of a long scene; citations must match retrieved text", () => {
  const selected = selectPassages(
    [{ id: "scene", title: "The desk", plain_text: "Rain fell. ".repeat(600) + prose }],
    "Where is the silver key mentioned?",
  );
  assert.ok(selected[0]!.excerpt.includes(prose));
  assert.ok(selected[0]!.excerpt.length <= 4000);
  const passages = [{ ref: "S1", sceneId: "scene", revisionId: "revision", excerpt: prose }];
  assert.equal(verifySources([{ scene_ref: "S1", quote: prose }], passages).length, 1);
  assert.equal(
    verifySources(
      [
        { scene_ref: "S2", quote: prose },
        { scene_ref: "S1", quote: "Elena stole it." },
      ],
      passages,
    ).length,
    0,
  );
});

test(
  "MongoDB evidence loop",
  { skip: !process.env["STORYMATIC_TEST_MONGODB_URI"] },
  async (suite) => {
    const client = new MongoClient(process.env["STORYMATIC_TEST_MONGODB_URI"]!, {
      serverSelectionTimeoutMS: 3000,
    });
    await client.connect();
    const database = client.db(`storymatic_evidence_test_${randomUUID().replaceAll("-", "")}`);
    const store = new EvidenceStore(database);
    const projectId = randomUUID();
    const chapterId = randomUUID();
    const sceneId = randomUUID();
    await database
      .collection("projects")
      .insertOne({ id: projectId, owner_id: "local", deleted_at: null });
    await database
      .collection("chapters")
      .insertOne({ id: chapterId, project_id: projectId, position: 0, deleted_at: null });
    await database.collection("scenes").insertOne({
      id: sceneId,
      project_id: projectId,
      chapter_id: chapterId,
      title: "The silver key",
      plain_text: prose,
      content: null,
      position: 0,
      word_count: 14,
      updated_at: "initial",
      deleted_at: null,
    });
    const edit = async (text: string) =>
      database.collection("scenes").updateOne(
        { id: sceneId },
        {
          $set: {
            plain_text: text,
            content_version: randomUUID(),
            updated_at: new Date().toISOString(),
          },
        },
      );
    let firstRevision = "";
    try {
      await suite.test(
        "reading snapshots the actual scene, caches an unchanged reading and preserves the source chain",
        async () => {
          await database.collection("scene_revisions").insertOne({
            id: randomUUID(),
            project_id: projectId,
            scene_id: sceneId,
            plain_text: "An older autosave without a key",
            created_at: new Date().toISOString(),
          });
          const first = await store.read(projectId, sceneId, async () => fixture());
          assert.ok(first.ok);
          firstRevision = first.revisionId;
          const snapshot = await database
            .collection("scene_revisions")
            .findOne({ id: firstRevision });
          assert.equal(snapshot!["plain_text"], prose);
          const again = await store.read(projectId, sceneId, async () => {
            throw new Error("Should use saved reading");
          });
          assert.deepEqual(again, first);
          const model = await store.model(projectId);
          assert.equal(model.claims.length, 1);
          assert.equal(model.claims[0]!.revision_id, firstRevision);
          const pack = await store.context(projectId, "Where is the silver key?");
          assert.equal(pack.passages[0]!.claims[0]!.id, model.claims[0]!.id);
          assert.equal(
            (await store.source(projectId, sceneId, firstRevision, prose)).current,
            true,
          );
        },
      );
      await suite.test(
        "rewriting removes old claims from retrieval and keeps historical evidence inspectable",
        async () => {
          const oldPack = await store.context(projectId, "key");
          await edit(changed);
          assert.equal(await store.stillCurrent(projectId, oldPack.passages), false);
          const model = await store.model(projectId);
          assert.equal(model.claims[0]!.validity, "superseded");
          const pack = await store.context(projectId, "key");
          assert.deepEqual(pack.passages[0]!.claims, []);
          assert.ok(!pack.passages[0]!.excerpt.includes("key"));
          const source = await store.source(projectId, sceneId, firstRevision, prose);
          assert.equal(source.current, false);
          assert.equal(source.text, prose);
          assert.equal(await store.stillCurrent(projectId, pack.passages), true);
        },
      );
      await suite.test(
        "an edit followed by a restore cannot let a late analysis publish",
        async () => {
          await edit(prose);
          const pending = deferred<unknown>();
          const started = deferred<void>();
          const reading = store.read(projectId, sceneId, async () => {
            started.resolve();
            return pending.promise;
          });
          await started.promise;
          await edit(changed);
          await edit(prose);
          pending.resolve(fixture());
          const result = await reading;
          assert.equal(result.ok, false);
          assert.equal(
            (await store.model(projectId)).claims.filter((claim) => claim.validity === "current")
              .length,
            0,
          );
          assert.equal(
            (await store.source(projectId, sceneId, firstRevision, prose)).current,
            false,
          );
          assert.equal(
            await database.collection("scene_readings").countDocuments({ status: "stale" }),
            1,
          );
        },
      );
      await suite.test(
        "competing reads publish only one batch without duplicate entities or claims",
        async () => {
          const ready = deferred<void>();
          const output = deferred<unknown>();
          let calls = 0;
          const generate = async () => {
            if (++calls === 2) ready.resolve();
            return output.promise;
          };
          const a = store.read(projectId, sceneId, generate);
          const b = store.read(projectId, sceneId, generate);
          await ready.promise;
          output.resolve(fixture());
          const results = await Promise.all([a, b]);
          assert.equal(results.filter((result) => result.ok).length, 1);
          assert.equal((await store.model(projectId)).claims.length, 1);
          assert.equal(
            await database
              .collection("story_entities")
              .countDocuments({ project_id: projectId, name: "silver key" }),
            1,
          );
        },
      );
      await suite.test(
        "confirmation preserves interpretation; rejection does not become current evidence",
        async () => {
          await edit(prose + " Rain beat against the window.");
          const reading = fixture();
          reading.claims[0]!.basis = "inferred";
          await store.read(projectId, sceneId, async () => reading);
          const id = (await store.model(projectId)).claims[0]!.id;
          await store.judge(projectId, id, "confirm");
          assert.equal((await store.model(projectId)).claims[0]!.truth_type, "inferred");
          await store.judge(projectId, id, "reject");
          assert.equal((await store.context(projectId, "key")).passages[0]!.claims.length, 0);
        },
      );
      await suite.test(
        "model failure and malformed output preserve manuscript and allow retry",
        async () => {
          await edit(changed);
          await assert.rejects(
            store.read(projectId, sceneId, async () => {
              throw new Error("offline");
            }),
            /offline/,
          );
          await assert.rejects(store.read(projectId, sceneId, async () => ({ claims: "bad" })));
          assert.equal(
            (await database.collection("scenes").findOne({ id: sceneId }))!["plain_text"],
            changed,
          );
          assert.equal(
            await database.collection("scene_readings").countDocuments({ status: "failed" }),
            2,
          );
          const result = await store.read(projectId, sceneId, async () => ({
            entities: [],
            claims: [],
          }));
          assert.ok(result.ok);
          assert.deepEqual((await store.model(projectId)).claims, []);
        },
      );
      await suite.test(
        "foreign projects, mismatched sources and deleted chapters cannot enter retrieval",
        async () => {
          const foreign = randomUUID();
          await database
            .collection("projects")
            .insertOne({ id: foreign, owner_id: "local", deleted_at: null });
          await assert.rejects(
            store.read(foreign, sceneId, async () => fixture()),
            /Scene not found/,
          );
          await assert.rejects(
            store.source(foreign, sceneId, firstRevision, prose),
            /could not be verified/,
          );
          await assert.rejects(
            store.source(projectId, sceneId, firstRevision, "Invented quote"),
            /could not be verified/,
          );
          assert.deepEqual((await store.context(foreign, "key")).passages, []);
          await database
            .collection("chapters")
            .updateOne({ id: chapterId }, { $set: { deleted_at: new Date().toISOString() } });
          assert.deepEqual((await store.context(projectId, "key")).passages, []);
        },
      );
    } finally {
      await database.dropDatabase();
      await client.close();
    }
  },
);
