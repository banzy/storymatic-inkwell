/** Disposable Flood Ledger baseline. Use --live to send synthetic fixture text to the configured provider. */
import { randomUUID, createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { MongoClient } from "mongodb";
import { DraftBuilder, type DraftGenerator } from "../src/lib/draft/build.server";
import { DraftStore } from "../src/lib/draft/store.server";
import { diffDrafts } from "../src/lib/draft/diff";
import type { WireDraft } from "../src/lib/draft/model";

const live = process.argv.includes("--live");
const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
const outputDir = process.env["STORYMATIC_BASELINE_DIR"];
if (!uri || !outputDir) throw new Error("Set STORYMATIC_TEST_MONGODB_URI and STORYMATIC_BASELINE_DIR to a private output directory.");
const inputs = ["reference.md", "changed-motive.md"];
const contents = await Promise.all(inputs.map((name) => readFile(resolve("tests/fixtures/storymatic/inputs", name), "utf8")));
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const database = client.db(`storymatic_baseline_${randomUUID().replaceAll("-", "")}`);
const projectId = randomUUID();
let calls = 0;
const deterministic: DraftGenerator = async () => {
  calls++;
  const element = (kind: WireDraft["elements"][number]["kind"], title: string, text: string) =>
    ({ kind, title, text, detail: "", people: [], origin: "invented" as const, quote: "" });
  return {
    title: "Flood Ledger test", logline: "Synthetic baseline", notes: "Deterministic fixture; not a creative evaluation.",
    elements: [element("premise", "Premise", "A flood threatens a town."),
      element("ending", "Ending", calls === 1 ? "The truth remains hidden." : "The truth is told."),
      element("character", "Mara", "A lock keeper."), element("main_plot", "Warning", "A warning is delayed."),
      element("unit", "Chapter 1", "The flood approaches.")],
    scenes: [{ unit: "Chapter 1", title: "The gate", summary: "Mara faces the flood.", pov: "Mara",
      people: ["Mara"], threads: ["Warning"], knowledge: "The warning is secret.", origin: "invented", quote: "" }],
    openQuestions: [],
  } satisfies WireDraft;
};
try {
  await client.connect();
  await database.collection("projects").insertOne({ id: projectId, owner_id: "local", title: "Flood Ledger baseline", deleted_at: null });
  const store = new DraftStore(database);
  const builder = live ? new DraftBuilder(store) : new DraftBuilder(store, deterministic);
  const stages = [];
  for (let i = 0; i < contents.length; i++) {
    await store.addTalk(projectId, randomUUID(), contents[i]!);
    const started = Date.now();
    const version = await builder.buildNow(projectId, "novel");
    if (version.status !== "complete" || !version.draft) throw new Error(version.error ?? "Build failed");
    stages.push({ durationMs: Date.now() - started, version });
  }
  const report = {
    createdAt: new Date().toISOString(), mode: live ? "live" : "deterministic",
    inputs: inputs.map((name, i) => ({ path: `tests/fixtures/storymatic/inputs/${name}`, sha256: createHash("sha256").update(contents[i]!).digest("hex") })),
    stages, diff: diffDrafts(stages[0]!.version.draft!, stages[1]!.version.draft!),
    limitations: ["Human review required for creative quality and disclosure.", "Provider usage is not currently returned by the draft builder."],
  };
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const path = resolve(outputDir, `draft-baseline-${randomUUID()}.json`);
  await writeFile(path, JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(`Baseline saved to ${path}`);
} finally {
  await database.dropDatabase().catch(() => undefined);
  await client.close();
}
