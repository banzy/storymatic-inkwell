/** Run a private, reproducible provider evaluation without creating a user project. */
import { randomUUID, createHash } from "node:crypto";
import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { MongoClient } from "mongodb";
import { DraftBuilder } from "../src/lib/draft/build.server";
import { DraftStore } from "../src/lib/draft/store.server";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import { workErrors } from "../src/lib/draft/work";

const [file, folder, mode] = process.argv.slice(2);
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri || !file || !folder || !["--live", "--replay"].includes(mode ?? ""))
  throw Error("Supply test database URI, input path, private report folder and --live or --replay");
const source = await readFile(file, "utf8");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const dir = resolve(folder);
await mkdir(dir, { recursive: true, mode: 0o700 });
async function save(name: string, data: unknown) {
  const temp = resolve(dir, randomUUID());
  await writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await rename(temp, resolve(dir, name));
}
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const db = client.db("storymatic_eval_" + randomUUID().replaceAll("-", ""));
const projectId = randomUUID();
const runs: object[] = [];
const replay =
  mode === "--replay" ? JSON.parse(await readFile(resolve(dir, "report.json"), "utf8")) : null;
if (replay && replay.sourceDigest !== hash(source)) throw Error("Replay source does not match");
if (replay) delete process.env["STORYMATIC_PUBLIC_RESEARCH"];
const model: string = replay?.model ?? activeModel();
const started = Date.now();
try {
  await client.connect();
  await db
    .collection("projects")
    .insertOne({ id: projectId, title: "Evaluation", owner_id: "local", deleted_at: null });
  const store = new DraftStore(db);
  const attribution = process.env["STORYMATIC_EVAL_AUTHOR_INPUT"] === "1" ? "author" : "mixed";
  await store.addTalk(projectId, randomUUID(), source, attribution);
  const builder = new DraftBuilder(store, undefined, async (options) => {
    const key = hash(
      JSON.stringify([
        model,
        options.system,
        options.schema,
        options.input.replace(/^(--- Author, part 1 )\([^)]*\) ---/m, "$1---"),
      ]),
    );
    const recorded = replay?.runs[runs.length];
    if (
      replay &&
      (recorded?.stage !== options.schemaName || !/^[a-f0-9]{64}\.json$/.test(recorded.path))
    )
      throw Error("No matching recorded response for " + options.schemaName);
    const path = recorded?.path ?? key + ".json";
    const start = Date.now();
    let raw: unknown;
    let cached = true;
    try {
      raw = JSON.parse(await readFile(resolve(dir, path), "utf8"));
    } catch (error) {
      if (replay || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      cached = false;
      console.log(model, options.schemaName, options.input.length, "characters");
      raw = await generateStructuredResponse(options);
      await save(path, raw);
    }
    runs.push({ stage: options.schemaName, path, cached, ms: Date.now() - start });
    console.log(
      options.schemaName,
      cached ? "resumed" : "received",
      Math.round((Date.now() - start) / 1000),
      "seconds",
    );
    return raw;
  });
  const v = await builder.buildNow(projectId, "novel");
  const work = v.draft?.work;
  const report = {
    model,
    mode,
    attribution,
    summary: work
      ? {
          characters: work.elements.filter((e) => e.kind === "character").length,
          units: work.elements.filter((e) => e.kind === "unit").length,
          scenes: work.scenes.length,
          protected: work.elements.filter((e) => e.withheld).length,
          origins: [...work.elements, ...work.scenes].reduce<Record<string, number>>(
            (counts, e) => {
              counts[e.origin] = (counts[e.origin] ?? 0) + 1;
              return counts;
            },
            {},
          ),
          reviews: v.draft?.editorial?.review.assessment.map((a) => a.dimension),
        }
      : null,
    sourceDigest: hash(source),
    bytes: Buffer.byteLength(source),
    characters: source.length,
    runs,
    ms: Date.now() - started,
    status: v.status,
    error: v.error,
    checks: work ? workErrors(work) : null,
    said: v.saidCheck,
  };
  await save(replay ? "replay-report.json" : "report.json", report);
  if (!work) throw Error(v.error ?? "Missing work");
  await save(replay ? "replay-version.json" : "version.json", v);
  console.log(v.status, work.elements.length, "elements", work.scenes.length, "scenes");
} finally {
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
