/** Complete, four-scene synthetic story; writes, reviews and accepts into an isolated manuscript. */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { activeModel } from "../src/lib/engine/provider.server";
import { startProseRun, listProseRuns } from "../src/lib/manuscript-draft/service.server";
import { adoptWorkingManuscript } from "../src/lib/manuscript-draft/adopt.server";
import { exportManuscriptMarkdown } from "../src/lib/project-archive/archive.server";
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !process.env["ANTHROPIC_API_KEY"])
  throw Error("Set an isolated MongoDB URI and Anthropic key.");
const dbName = "storymatic_short_book_" + randomUUID().replaceAll("-", "");
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
  db = client.db(dbName);
const projectId = randomUUID(),
  draftId = randomUUID(),
  requestId = randomUUID();
const scene = (
  id: string,
  unit: string,
  title: string,
  summary: string,
  when: string,
  turn: string,
  knowledge: string,
) => ({
  id,
  unit,
  title,
  summary,
  when,
  turn,
  knowledge,
  pov: "Mara Vale",
  people: ["Mara Vale", "Cal Vale"],
  threads: ["The fog signal"],
  awareness: [],
  links: [],
  origin: "invented",
  quote: "",
});
const scenes = [
  scene(
    "opening",
    "Chapter One",
    "The warning",
    "Mara and her estranged brother Cal discover the automated fog horn has failed. A supply boat is due at dusk. They agree to ring the harbour bell in three short strokes when it nears. Mara has an unopened sealed letter from their father; its contents must remain unknown.",
    "Late afternoon",
    "They accept a shared task despite the quarrel.",
    "Mara and Cal know the bell code. Neither knows the sealed letter's contents.",
  ),
  scene(
    "search",
    "Chapter Two",
    "The missing rope",
    "The bell rope is missing. Mara assumes Cal sold it, but finds its frayed end caught under a shutter. Cal explains he removed it to stop it snapping in the wind; he has kept it safe. They mend it together.",
    "After the warning",
    "Mara discovers her accusation was wrong.",
    "Neither character knows the sealed letter's contents. Keep the letter sealed.",
  ),
  scene(
    "signal",
    "Chapter Three",
    "In the fog",
    "The boat's light appears. Mara and Cal use the repaired rope to ring three short strokes. The boat answers and reaches the harbour safely. The bell does not ring a fourth time.",
    "Dusk",
    "The boat safely reaches harbour.",
    "Neither knows the letter's contents; do not reveal or speculate about them.",
  ),
  scene(
    "ending",
    "Chapter Four",
    "A place for the letter",
    "After the boat lands, the siblings agree to maintain the bell together. Mara places the sealed letter in a dry tin for another day; nobody opens it. They share tea as the fog lifts.",
    "After the landing",
    "The siblings choose a practical reconciliation.",
    "The letter remains sealed and its contents remain unknown to everyone, including the reader.",
  ),
];
const person = (id: string, title: string, text: string) => ({
  id,
  title,
  text,
  kind: "character",
  links: [],
  detail: "",
  people: [],
  origin: "invented",
  quote: "",
  desire: "",
  fear: "",
  contradiction: "",
  reveal: "",
  withheld: "",
});
const work = {
  title: "Three Short Bells",
  voice:
    "Close third person on Mara; clear, concrete prose, understated warmth and coastal atmosphere.",
  elements: [
    person(
      "mara",
      "Mara Vale",
      "A practical harbour keeper who finds it difficult to ask for help.",
    ),
    person("cal", "Cal Vale", "Mara's estranged brother, a careful repairer who says little."),
  ],
  scenes,
};
const dir = ".short-book-live.local";
let worker: ChildProcess | undefined;
await mkdir(dir, { recursive: true, mode: 0o700 });
try {
  await client.connect();
  await db
    .collection("projects")
    .insertOne({
      id: projectId,
      title: "Synthetic complete short story",
      owner_id: "local",
      deleted_at: null,
    });
  await db
    .collection("story_drafts")
    .insertOne({
      id: draftId,
      projectId,
      version: 1,
      status: "complete",
      format: "novel",
      draft: { title: work.title, work },
    });
  const existingChapter = randomUUID(),
    existingScene = randomUUID();
  await db
    .collection("chapters")
    .insertOne({
      id: existingChapter,
      project_id: projectId,
      title: "Existing author work",
      position: 1,
      deleted_at: null,
    });
  await db
    .collection("scenes")
    .insertOne({
      id: existingScene,
      project_id: projectId,
      chapter_id: existingChapter,
      title: "Existing page",
      position: 1,
      plain_text: "This existing author page must remain unchanged.",
      deleted_at: null,
    });
  const run = await startProseRun(
    db,
    projectId,
    1,
    requestId,
    "Write a complete short story in four scenes, about 250–350 words per scene. Keep the letter sealed and do not reveal its contents.",
  );
  await writeFile(`${dir}/plan.json`, JSON.stringify(work, null, 2), { mode: 0o600 });
  console.log("Queued complete synthetic four-scene story using", activeModel());
  worker = spawn(process.execPath, ["--import", "tsx", "scripts/story-worker.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, MONGODB_URI: uri, MONGODB_DB: dbName },
    stdio: "ignore",
  });
  const deadline = Date.now() + 10 * 60 * 1000;
  let progress = -1;
  while (Date.now() < deadline) {
    const result = (await listProseRuns(db, projectId))[0]!;
    if (result.nextIndex !== progress) {
      progress = result.nextIndex;
      console.log("Written", progress, "of", result.scenes.length, "scenes");
    }
    if (result.state === "complete" || result.state === "failed") {
      await writeFile(`${dir}/result.json`, JSON.stringify(result, null, 2), { mode: 0o600 });
      if (result.state !== "complete")
        throw Error(result.error ?? "The manuscript did not complete.");
      const adoption = await adoptWorkingManuscript(db, projectId, requestId);
      await adoptWorkingManuscript(db, projectId, requestId);
      const kept = await db
        .collection("scenes")
        .findOne({ id: existingScene, project_id: projectId });
      const count = await db.collection("scenes").countDocuments({ project_id: projectId });
      if (
        kept?.["plain_text"] !== "This existing author page must remain unchanged." ||
        count !== 5 ||
        adoption.status !== "adopted"
      )
        throw Error("The manuscript acceptance checks did not pass.");
      const markdown = await exportManuscriptMarkdown(db, projectId);
      await writeFile(`${dir}/accepted-manuscript.md`, markdown, { mode: 0o600 });
      await writeFile(
        `${dir}/report.json`,
        JSON.stringify(
          {
            model: run.model,
            coverage: result.review?.coverage,
            findings: result.review?.findings,
            words: result.scenes.map((s) => s.text.trim().split(/\s+/).length),
            acceptedScenes: count - 1,
            existingPagePreserved: true,
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );
      console.log(
        JSON.stringify({
          state: result.state,
          coverage: result.review?.coverage,
          findings: result.review?.findings.length,
          words: result.scenes.map((s) => s.text.trim().split(/\s+/).length),
          acceptedScenes: count - 1,
          existingPagePreserved: true,
        }),
      );
      break;
    }
    if (worker.exitCode !== null || worker.signalCode !== null)
      throw Error("The test worker stopped unexpectedly.");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  if ((await listProseRuns(db, projectId))[0]?.state !== "complete")
    throw Error("The test timed out before review completed.");
} finally {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    worker.kill("SIGTERM");
    await new Promise<void>((resolve) => worker!.once("exit", () => resolve()));
  }
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
