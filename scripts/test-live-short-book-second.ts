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
const dbName = "storymatic_short_book_second_" + randomUUID().replaceAll("-", "");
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
  pov: "Iona Reed",
  people: ["Iona Reed", "Ren Solis"],
  threads: ["The radio relay"],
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
    "At a remote observatory, astronomer Iona receives a warning that a supply drone will be diverted before it reaches the station. Her engineer friend Ren offers to inspect the radio relay. Iona keeps a sealed gift in her coat; nobody opens it or learns what is inside.",
    "Morning",
    "They agree to investigate before the drone turns back.",
    "Neither Iona, Ren nor the reader knows the sealed gift's contents.",
  ),
  scene(
    "search",
    "Chapter Two",
    "The loose wire",
    "Iona suspects Ren disconnected the relay. They inspect it together and discover a loose wire shaken free by a storm. Ren reconnects it, while Iona admits her accusation was unfair.",
    "After the warning",
    "The false accusation gives way to cooperation.",
    "The gift remains sealed; do not reveal or speculate about its contents.",
  ),
  scene(
    "signal",
    "Chapter Three",
    "A clear channel",
    "The radio returns. Iona sends the drone a new landing coordinate beside the blue marker, and Ren confirms the drone repeats the coordinate before the battery warning. They clear the landing area.",
    "Afternoon",
    "The drone confirms the correct landing coordinate.",
    "Neither knows the gift's contents. Keep it sealed.",
  ),
  scene(
    "ending",
    "Chapter Four",
    "The landing",
    "The drone lands beside the blue marker. Iona and Ren retrieve supplies and agree to inspect the relay together after storms. Iona puts the sealed gift in a dry drawer for another day; nobody opens it. They share tea as the stars appear.",
    "Nightfall",
    "The supplies arrive and their friendship becomes practical again.",
    "The gift remains sealed and its contents remain unknown to everyone, including the reader.",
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
  title: "The Blue Marker",
  voice:
    "Close third person on Iona; clear, concrete prose, understated warmth and a remote mountain atmosphere.",
  elements: [
    person("mara", "Iona Reed", "A practical astronomer who finds it difficult to ask for help."),
    person("cal", "Ren Solis", "Iona's friend, a careful engineer who says little."),
  ],
  scenes,
};
const dir = ".short-book-second.local";
let worker: ChildProcess | undefined;
await mkdir(dir, { recursive: true, mode: 0o700 });
try {
  await client.connect();
  await db.collection("projects").insertOne({
    id: projectId,
    title: "Synthetic complete short story",
    owner_id: "local",
    deleted_at: null,
  });
  await db.collection("story_drafts").insertOne({
    id: draftId,
    projectId,
    version: 1,
    status: "complete",
    format: "novel",
    draft: { title: work.title, work },
  });
  const existingChapter = randomUUID(),
    existingScene = randomUUID();
  await db.collection("chapters").insertOne({
    id: existingChapter,
    project_id: projectId,
    title: "Existing author work",
    position: 1,
    deleted_at: null,
  });
  await db.collection("scenes").insertOne({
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
    "Write a complete short story in four scenes. Keep the gift sealed and do not reveal its contents.",
    { min: 250, max: 350 },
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
            lengths: result.scenes.map((s) => s.lengthCheck),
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
          lengths: result.scenes.map((s) => s.lengthCheck),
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
