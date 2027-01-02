/** Live synthetic scoped revision with interruption and restoration in an isolated database. */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { activeModel, generateStructuredResponse } from "../src/lib/engine/provider.server";
import { DraftBuilder } from "../src/lib/draft/build.server";
import { ChangePlanner } from "../src/lib/draft/change.server";
import { DraftStore, sourceManifest } from "../src/lib/draft/store.server";
import { entries } from "../src/lib/draft/work";

const uri = process.env["STORYMATIC_TEST_MONGODB_URI"];
if (!uri) throw Error("Set STORYMATIC_TEST_MONGODB_URI to an isolated local database.");
const dir = process.env["STORYMATIC_AUTHOR_JOURNEY_DIR"] ?? ".author-journey-live.local";
const source = await readFile(".author-cozy.local/input.txt", "utf8");
const saved = JSON.parse(await readFile(".author-cozy.local/version.json", "utf8"));
const decision =
  "Add to Jo Mercer's character description that she once taught apprentices at the bakery. Keep every other element and every scene unchanged.";
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const db = client.db(`storymatic_live_journey_${randomUUID().replaceAll("-", "")}`);
const projectId = randomUUID();
const trace: Array<{ stage: string; seconds: number }> = [];
let report: Record<string, unknown> = {
  model: activeModel(),
  source: "saved synthetic cozy manuscript; live impact analysis, plan, scoped revision and review",
  outcome: "started",
};
await mkdir(dir, { recursive: true, mode: 0o700 });
try {
  await client.connect();
  await db.collection("projects").insertOne({
    id: projectId,
    title: "Synthetic author journey",
    owner_id: "local",
    deleted_at: null,
  });
  const store = new DraftStore(db);
  await store.addTalk(projectId, randomUUID(), source);
  const sources = await store.authorSources(projectId);
  const initial = await store.start({
    projectId,
    format: "novel",
    model: activeModel(),
    sourceCharacters: source.length,
    sourceEntries: 1,
    basedOnVersion: null,
    sourceManifest: sourceManifest(sources),
  });
  await store.complete(initial.id, saved.draft, saved.saidCheck ?? { claimed: 0, confirmed: 0 });
  console.log("Running live impact analysis with", activeModel());
  const proposal = await new ChangePlanner(store).propose(projectId, decision);
  report = { ...report, proposal: proposal.impact };
  const permitted = proposal.impact.impacts;
  if (
    permitted.length !== 1 ||
    permitted[0]?.section !== "Characters" ||
    permitted[0]?.label !== "Jo Mercer" ||
    permitted[0]?.action !== "rework"
  ) {
    report = { ...report, outcome: "impact-needs-review" };
    throw Error("Impact analysis did not respect the requested single-character scope.");
  }
  let interrupt = true;
  const builder = new DraftBuilder(store, undefined, async (options) => {
    if (options.schemaName === "storymatic_review" && interrupt) {
      interrupt = false;
      console.log("Simulating interruption before review");
      throw Error("Synthetic provider interruption");
    }
    console.log("Live", options.schemaName, "with", activeModel());
    const started = Date.now();
    const value = await generateStructuredResponse(options);
    trace.push({ stage: options.schemaName, seconds: Math.round((Date.now() - started) / 1000) });
    await writeFile(
      `${dir}/${trace.length}-${options.schemaName}.json`,
      JSON.stringify(value, null, 2),
      { mode: 0o600 },
    );
    return value;
  });
  const failed = await builder.buildNow(projectId, "novel", proposal.id);
  report = { ...report, interruptedStatus: failed.status, interruptedError: failed.error, trace };
  if (failed.status !== "failed" || failed.error !== "Synthetic provider interruption")
    throw Error("The scoped build did not reach the simulated review interruption.");
  const completed = await builder.buildNow(projectId, "novel");
  report = { ...report, retriedStatus: completed.status, retriedError: completed.error, trace };
  if (completed.status !== "complete" || !completed.draft?.work)
    throw Error("The interrupted scoped build did not complete on retry.");
  const before = saved.draft.work;
  const after = completed.draft.work;
  const beforeMap = new Map(entries(before).map((entry) => [entry.id, entry]));
  const afterMap = new Map(entries(after).map((entry) => [entry.id, entry]));
  const outsideUnchanged =
    [...beforeMap]
      .filter(([id]) => id !== "c_jo")
      .every(([id, entry]) => JSON.stringify(entry) === JSON.stringify(afterMap.get(id))) &&
    beforeMap.size === afterMap.size;
  const targetChanged =
    JSON.stringify(beforeMap.get("c_jo")) !== JSON.stringify(afterMap.get("c_jo"));
  const restored = await store.restore(projectId, initial.version);
  const active = await store.activeSources(projectId, restored);
  const abandonedExcluded =
    !active.sources.some((item) => item.id === proposal.id) &&
    restored.sourceManifest?.excludedIds.includes(proposal.id);
  const restoredMatches = JSON.stringify(restored.draft) === JSON.stringify(saved.draft);
  await writeFile(`${dir}/completed-version.json`, JSON.stringify(completed, null, 2), {
    mode: 0o600,
  });
  await writeFile(`${dir}/restored-version.json`, JSON.stringify(restored, null, 2), {
    mode: 0o600,
  });
  const valid = outsideUnchanged && targetChanged && abandonedExcluded && restoredMatches;
  report = {
    ...report,
    outcome: valid ? "complete" : "validation-failed",
    outsideUnchanged,
    targetChanged,
    abandonedExcluded,
    restoredMatches,
    restoredFromVersion: restored.restoredFromVersion,
    preservedVersions: (await store.listVersions(projectId)).map((item) => ({
      version: item.version,
      status: item.status,
    })),
    remainingFindings: completed.draft.editorial?.review.violations.length,
    trace,
  };
  console.log(
    JSON.stringify({
      outcome: report.outcome,
      outsideUnchanged,
      targetChanged,
      abandonedExcluded,
      restoredMatches,
      remainingFindings: report.remainingFindings,
      trace,
    }),
  );
  if (!valid) throw Error("The author journey did not satisfy its preservation checks.");
} finally {
  await writeFile(`${dir}/report.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
  await db.dropDatabase().catch(() => undefined);
  await client.close();
}
