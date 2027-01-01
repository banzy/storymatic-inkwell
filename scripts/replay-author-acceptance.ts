/** Replays saved synthetic Sonnet results through the current workflow; no provider calls. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { ChangePlanner } from "../src/lib/draft/change.server";
import { DraftBuilder } from "../src/lib/draft/build.server";
import { DraftStore, sourceManifest } from "../src/lib/draft/store.server";
import { entries } from "../src/lib/draft/work";
import {
  exportManuscriptMarkdown,
  exportProjectArchive,
  importProjectArchive,
} from "../src/lib/project-archive/archive.server";

const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri) throw Error("Set STORYMATIC_TEST_MONGODB_URI to an isolated local database.");
const dir = ".acceptance-replay.local";
const saved = JSON.parse(await readFile(".author-cozy.local/version.json", "utf8"));
const input = await readFile(".author-cozy.local/input.txt", "utf8");
const live = JSON.parse(await readFile(".author-journey-live.local/report.json", "utf8"));
const answers = await Promise.all(
  ["1-storymatic_plan", "2-storymatic_story_draft", "3-storymatic_review"].map(async (name) =>
    JSON.parse(await readFile(`.author-journey-live.local/${name}.json`, "utf8")),
  ),
);
const decision =
  "Add to Jo Mercer's character description that she once taught apprentices at the bakery. Keep every other element and every scene unchanged.";
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const db = client.db("storymatic_acceptance_" + randomUUID().replaceAll("-", ""));
const projectId = randomUUID();
const started = Date.now();
await mkdir(dir, { recursive: true, mode: 0o700 });
try {
  await client.connect();
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic acceptance",
      owner_id: "local",
      deleted_at: null,
    });
  const chapterId = randomUUID();
  await db
    .collection("chapters")
    .insertOne({
      id: chapterId,
      project_id: projectId,
      title: "Test chapter",
      position: 1,
      deleted_at: null,
    });
  await db
    .collection("scenes")
    .insertOne({
      id: randomUUID(),
      project_id: projectId,
      chapter_id: chapterId,
      title: "Test scene",
      position: 1,
      deleted_at: null,
      plain_text: "A synthetic scene for the backup round trip.",
    });
  const store = new DraftStore(db);
  await store.addTalk(projectId, randomUUID(), input);
  const sources = await store.authorSources(projectId);
  const initial = await store.start({
    projectId,
    format: "novel",
    model: live.model,
    sourceCharacters: input.length,
    sourceEntries: 1,
    basedOnVersion: null,
    sourceManifest: sourceManifest(sources),
  });
  await store.complete(initial.id, saved.draft, saved.saidCheck ?? { claimed: 0, confirmed: 0 });
  const change = await new ChangePlanner(store, async () => live.proposal).propose(
    projectId,
    decision,
  );
  let interrupt = true;
  const calls: string[] = [];
  const builder = new DraftBuilder(store, undefined, async ({ schemaName }) => {
    calls.push(schemaName);
    if (schemaName === "storymatic_review" && interrupt) {
      interrupt = false;
      throw Error("Synthetic interruption");
    }
    const index = ["storymatic_plan", "storymatic_story_draft", "storymatic_review"].indexOf(
      schemaName,
    );
    if (index < 0) throw Error(`Unexpected replay stage ${schemaName}`);
    return answers[index];
  });
  const failed = await builder.buildNow(projectId, "novel", change.id);
  assert.equal(failed.status, "failed");
  const beforeRetry = calls.length;
  const revised = await builder.buildNow(projectId, "novel");
  assert.equal(revised.status, "complete", revised.error ?? "");
  assert.deepEqual(calls.slice(beforeRetry), ["storymatic_review"]);
  const before = new Map(entries(saved.draft.work).map((entry) => [entry.id, entry]));
  const after = new Map(entries(revised.draft!.work!).map((entry) => [entry.id, entry]));
  assert.equal(before.size, after.size);
  for (const [id, entry] of before) if (id !== "c_jo") assert.deepEqual(after.get(id), entry);
  assert.notDeepEqual(after.get("c_jo"), before.get("c_jo"));
  const restored = await store.restore(projectId, initial.version);
  assert.deepEqual(restored.draft, saved.draft);
  assert.ok(
    !(await store.activeSources(projectId, restored)).sources.some(
      (source) => source.id === change.id,
    ),
  );
  const archive = await exportProjectArchive(db, projectId);
  const imported = await importProjectArchive(db, archive, randomUUID());
  const importedStore = new DraftStore(db);
  const importedLatest = await importedStore.latestComplete(imported.projectId);
  assert.deepEqual(importedLatest?.draft, restored.draft);
  const importedSources = await importedStore.activeSources(imported.projectId, importedLatest);
  assert.ok(!importedSources.sources.some((source) => source.text === decision));
  assert.match(
    await exportManuscriptMarkdown(db, imported.projectId),
    /A synthetic scene for the backup round trip/,
  );
  const review = {
    mode: "offline replay of saved synthetic Sonnet results; no fresh model call",
    model: live.model,
    seconds: (Date.now() - started) / 1000,
    input,
    decision,
    proposedImpact: change.impact,
    before: before.get("c_jo"),
    after: after.get("c_jo"),
    scopePreserved: true,
    checkpointRetryStages: calls.slice(beforeRetry),
    versions: (await store.listVersions(projectId)).map((v) => ({
      version: v.version,
      status: v.status,
      restoredFromVersion: v.restoredFromVersion,
    })),
    restoredExcludesDecision: true,
    importPreservesRestoredDraftAndSources: true,
    findings: revised.draft?.editorial?.review.violations ?? [],
    authorAssessment: "pending",
  };
  await writeFile(`${dir}/report.json`, JSON.stringify(review, null, 2), { mode: 0o600 });
  console.log(
    JSON.stringify({
      outcome: "technical checks passed",
      model: live.model,
      mode: review.mode,
      seconds: review.seconds,
      versions: review.versions,
      findings: review.findings.length,
      report: `${dir}/report.json`,
    }),
  );
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
