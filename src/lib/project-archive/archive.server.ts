import { createHash, randomUUID } from "node:crypto";
import { BSON, ObjectId, type Db, type Document } from "mongodb";
import { DraftStore, sourceManifest, type AuthorSource } from "../draft/store.server";
import { docToMarkdown } from "../prose";

const camel = ["story_talk", "story_changes", "story_drafts", "story_prose_runs"] as const;
const snake = [
  "chapters",
  "scenes",
  "scene_revisions",
  "scene_readings",
  "author_directions",
  "observations",
  "outline_beats",
  "relationship_beats",
  "research_notes",
  "story_claims",
  "story_entities",
  "story_events",
  "story_possibilities",
  "story_promises",
  "story_relationships",
  "story_synopses",
  "story_thread_beats",
  "story_threads",
] as const;
const collections = [...camel, ...snake, "story_jobs"] as const;
type Name = (typeof collections)[number];
type Archive = {
  format: "storymatic-project";
  version: 1;
  exportedAt: string;
  project: Document;
  engine: Document | null;
  collections: Record<Name, Document[]>;
};
const maxBytes = 64 * 1024 * 1024;
const { EJSON } = BSON;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const plain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;

function validateValue(value: unknown, depth = 0): void {
  if (depth > 100) throw Error("The backup contains data nested too deeply.");
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw Error("The backup contains an invalid date.");
    return;
  }
  if (value instanceof ObjectId) return;
  if (Array.isArray(value)) {
    for (const item of value) validateValue(item, depth + 1);
    return;
  }
  if (!plain(value)) throw Error("The backup contains an unsupported value.");
  for (const [key, item] of Object.entries(value)) {
    if (
      key.startsWith("$") ||
      key.includes(".") ||
      ["__proto__", "constructor", "prototype"].includes(key)
    )
      throw Error("The backup contains an unsafe field name.");
    validateValue(item, depth + 1);
  }
}
function validateArchive(value: unknown): Archive {
  validateValue(value);
  if (
    !plain(value) ||
    value["format"] !== "storymatic-project" ||
    value["version"] !== 1 ||
    typeof value["exportedAt"] !== "string" ||
    !plain(value["project"]) ||
    !plain(value["collections"])
  )
    throw Error("This is not a supported StoryMatic project backup.");
  if (value["engine"] !== null && !plain(value["engine"]))
    throw Error("The backup's book memory is invalid.");
  const id = value["project"]["id"];
  if (typeof id !== "string" || !uuid.test(id) || typeof value["project"]["title"] !== "string")
    throw Error("The backup's project identity is invalid.");
  const grouped = value["collections"];
  // Version 1 archives made before manuscript drafting have no prose runs.
  if (!("story_prose_runs" in grouped)) grouped["story_prose_runs"] = [];
  if (
    Object.keys(grouped).some((name) => !collections.includes(name as Name)) ||
    collections.some((name) => !Array.isArray(grouped[name]))
  )
    throw Error("The backup's collection list is invalid.");
  let count = 0;
  for (const name of collections) {
    const records = grouped[name] as unknown[];
    count += records.length;
    for (const record of records) {
      if (!plain(record)) throw Error(`The backup contains an invalid ${name} record.`);
      const projectId =
        name === "story_jobs"
          ? plain(record["payload"])
            ? record["payload"]["projectId"]
            : null
          : (camel as readonly string[]).includes(name)
            ? record["projectId"]
            : record["project_id"];
      if (projectId !== id) throw Error(`A ${name} record belongs to a different project.`);
    }
  }
  if (count > 100_000) throw Error("The backup contains too many records.");
  if (value["engine"] && (value["engine"]["_id"] !== id || value["engine"]["projectId"] !== id))
    throw Error("The backup's book memory belongs to a different project.");
  return value as unknown as Archive;
}
function checkQuiescent(archive: Archive) {
  if (
    archive.collections.story_drafts.some((item) => item["status"] === "building") ||
    archive.collections.story_prose_runs.some(
      (item) => item["state"] === "queued" || item["state"] === "running",
    ) ||
    archive.collections.story_jobs.some(
      (item) => item["state"] === "queued" || item["state"] === "running",
    )
  )
    throw Error("Wait for the story worker to finish before exporting a backup.");
  if (
    archive.collections.story_prose_runs.some(
      (item) => plain(item["adoption"]) && item["adoption"]["status"] === "adopting",
    )
  )
    throw Error("Finish adding the working manuscript before exporting a backup.");
  if (archive.collections.scene_readings.some((item) => item["status"] === "processing"))
    throw Error("Wait for the scene reading to finish before exporting a backup.");
  const turns = archive.engine?.["turns"];
  if (
    Array.isArray(turns) &&
    turns.some((turn) => turn?.status === "processing" || turn?.draft?.status === "adopting")
  )
    throw Error("Wait for the current book operation to finish before exporting a backup.");
}
async function snapshot(db: Db, projectId: string): Promise<Omit<Archive, "exportedAt">> {
  const project = await db
    .collection("projects")
    .findOne({ id: projectId, owner_id: "local", deleted_at: null });
  if (!project) throw Error("Project not found.");
  const engine = await db.collection("book_engines").findOne({ _id: projectId as never });
  const rows = await Promise.all(
    collections.map(async (name) => {
      const selector =
        name === "story_jobs"
          ? { "payload.projectId": projectId }
          : (camel as readonly string[]).includes(name)
            ? { projectId }
            : { project_id: projectId };
      const docs = await db.collection(name).find(selector).toArray();
      docs.sort((a, b) =>
        EJSON.stringify(a["id"] ?? a._id).localeCompare(EJSON.stringify(b["id"] ?? b._id)),
      );
      return [name, docs] as const;
    }),
  );
  return {
    format: "storymatic-project",
    version: 1,
    project,
    engine,
    collections: Object.fromEntries(rows) as unknown as Record<Name, Document[]>,
  };
}
export async function exportProjectArchive(db: Db, projectId: string): Promise<string> {
  const first = await snapshot(db, projectId);
  checkQuiescent({ ...first, exportedAt: "" });
  const second = await snapshot(db, projectId);
  checkQuiescent({ ...second, exportedAt: "" });
  if (EJSON.stringify(first) !== EJSON.stringify(second))
    throw Error("The project changed during export. Save your work and try again.");
  const text = EJSON.stringify({ ...second, exportedAt: new Date().toISOString() }, null, 2);
  if (Buffer.byteLength(text, "utf8") > maxBytes)
    throw Error("This project is too large for a single backup yet.");
  return text;
}

const idKey = (key: string) =>
  key === "id" ||
  key === "_id" ||
  /(?:_id|_ids|Id|Ids)$/.test(key) ||
  ["content_version", "source_version", "sourceVersion"].includes(key);
function remapper(projectId: string, importedId: string) {
  const ids = new Map<string, string>([[projectId, importedId]]);
  function map(
    value: unknown,
    key: string,
    collection: Name | "engine" | "project",
    insideDraft = false,
  ): unknown {
    if (value === null || value instanceof Date) return value;
    if (value instanceof ObjectId) return key === "_id" ? undefined : value;
    if (typeof value === "string") {
      // These identify entries inside the immutable story plan, not database records.
      if (collection === "story_prose_runs" && (key === "sceneId" || key === "sceneIds"))
        return value;
      if (!insideDraft && idKey(key) && uuid.test(value)) {
        if (!ids.has(value)) ids.set(value, randomUUID());
        return ids.get(value);
      }
      return value;
    }
    if (Array.isArray(value)) return value.map((item) => map(item, key, collection, insideDraft));
    if (!plain(value)) return value;
    const output: Record<string, unknown> = {};
    for (const [field, item] of Object.entries(value)) {
      const keep =
        insideDraft || field === "content" || (field === "draft" && collection !== "engine");
      const mapped = map(item, field, collection, keep);
      if (mapped !== undefined) output[field] = mapped;
    }
    return output;
  }
  return { map, ids };
}
function sourceMap(archive: Archive): Map<string, AuthorSource> {
  const sources: AuthorSource[] = archive.collections.story_talk.map((item) => ({
    id: item["id"],
    text: item["text"],
    createdAt: item["createdAt"],
    attribution: item["attribution"] ?? "author",
  }));
  const turns = archive.engine?.["turns"];
  if (Array.isArray(turns))
    for (const turn of turns)
      sources.push({ id: turn.id, text: turn.text, createdAt: turn.createdAt });
  return new Map(sources.map((source) => [source.id, source]));
}
function adjustManifests(original: Archive, mapped: Archive, ids: Map<string, string>) {
  const sources = sourceMap(original);
  for (let index = 0; index < original.collections.story_drafts.length; index++) {
    const before = original.collections.story_drafts[index]!;
    const after = mapped.collections.story_drafts[index]!;
    if (
      !plain(before["sourceManifest"]) ||
      !Array.isArray(before["sourceManifest"]["included"]) ||
      !plain(after["sourceManifest"]) ||
      !Array.isArray(after["sourceManifest"]["included"])
    )
      continue;
    for (let n = 0; n < before["sourceManifest"]["included"].length; n++) {
      const old = before["sourceManifest"]["included"][n];
      const current = after["sourceManifest"]["included"][n];
      if (
        !plain(old) ||
        !plain(current) ||
        typeof old["id"] !== "string" ||
        typeof old["hash"] !== "string"
      )
        throw Error("The backup has an invalid source manifest.");
      const source = sources.get(old["id"]);
      if (source && sourceManifest([source]).included[0]?.["hash"] === old["hash"]) {
        current["hash"] = sourceManifest([
          { ...source, id: ids.get(old["id"]) ?? old["id"] },
        ]).included[0]!.hash;
      }
    }
  }
}
export async function importProjectArchive(
  db: Db,
  text: string,
  requestId: string,
): Promise<{ projectId: string }> {
  if (!uuid.test(requestId)) throw Error("Invalid import request identifier.");
  if (Buffer.byteLength(text, "utf8") > maxBytes)
    throw Error("This backup is too large to import.");
  let archive: Archive;
  try {
    archive = validateArchive(EJSON.parse(text));
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "The backup could not be read.");
  }
  checkQuiescent(archive);
  const digest = createHash("sha256").update(text).digest("hex");
  const registry = db.collection<{
    _id: string;
    digest: string;
    status: string;
    projectId: string;
    token: string;
    startedAt: Date;
  }>("story_project_imports");
  const token = randomUUID();
  let projectId = randomUUID();
  try {
    await registry.insertOne({
      _id: requestId,
      digest,
      status: "running",
      projectId,
      token,
      startedAt: new Date(),
    });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === 11000))
      throw error;
    const existing = await registry.findOne({ _id: requestId });
    if (!existing || existing.digest !== digest)
      throw Error("That import request was used for a different backup.");
    const published = await db
      .collection("projects")
      .findOne({ id: existing.projectId, import_request_id: requestId, deleted_at: null });
    if (published) {
      await registry.updateOne(
        { _id: requestId, token: existing.token },
        { $set: { status: "complete" } },
      );
      return { projectId: existing.projectId };
    }
    if (existing.status === "complete") throw Error("The imported project is no longer available.");
    if (
      ["running", "publishing"].includes(existing.status) &&
      Date.now() - existing.startedAt.getTime() < 600_000
    )
      throw Error("This import is still running. Try again shortly.");
    const claimed = await registry.updateOne(
      { _id: requestId, token: existing.token, status: existing.status },
      { $set: { status: "running", projectId, token, startedAt: new Date() } },
    );
    if (!claimed.modifiedCount)
      throw Error("Another import attempt is running. Try again shortly.");
  }
  let published = false;
  try {
    const remap = remapper(String(archive.project["id"]), projectId);
    const mappedCollections = Object.fromEntries(
      collections.map((name) => [
        name,
        archive.collections[name].map((item) => remap.map(item, "", name)),
      ]),
    ) as Record<Name, Document[]>;
    const mappedEngine = archive.engine
      ? (remap.map(archive.engine, "", "engine") as Document)
      : null;
    const mappedProject = remap.map(archive.project, "", "project") as Document;
    delete mappedProject["_id"];
    const mapped: Archive = {
      ...archive,
      project: mappedProject,
      engine: mappedEngine,
      collections: mappedCollections,
    };
    adjustManifests(archive, mapped, remap.ids);
    for (const name of collections) {
      const rows = mappedCollections[name];
      if (name === "story_jobs") for (const job of rows) job["state"] = "done";
      if (rows.length) await db.collection(name).insertMany(rows);
    }
    if (mappedEngine) await db.collection("book_engines").insertOne(mappedEngine);
    const claim = await registry.updateOne(
      { _id: requestId, token, status: "running" },
      { $set: { status: "publishing" } },
    );
    if (!claim.modifiedCount) throw Error("This import attempt was superseded.");
    await db.collection("projects").insertOne({
      ...mappedProject,
      id: projectId,
      owner_id: "local",
      is_sample: false,
      deleted_at: null,
      import_request_id: requestId,
    });
    published = true;
    await registry.updateOne(
      { _id: requestId, token, status: "publishing" },
      { $set: { status: "complete" } },
    );
    return { projectId };
  } catch (error) {
    if (!published) {
      await Promise.all(
        collections.map((name) =>
          db
            .collection(name)
            .deleteMany(
              name === "story_jobs"
                ? { "payload.projectId": projectId }
                : (camel as readonly string[]).includes(name)
                  ? { projectId }
                  : { project_id: projectId },
            )
            .catch(() => undefined),
        ),
      );
      await db
        .collection("book_engines")
        .deleteOne({ _id: projectId as never })
        .catch(() => undefined);
      await registry
        .updateOne({ _id: requestId, token }, { $set: { status: "failed" } })
        .catch(() => undefined);
    }
    throw error;
  }
}

export async function exportManuscriptMarkdown(db: Db, projectId: string): Promise<string> {
  await new DraftStore(db).project(projectId);
  const chapters = await db
    .collection("chapters")
    .find({ project_id: projectId, deleted_at: null })
    .sort({ position: 1 })
    .toArray();
  const scenes = await db
    .collection("scenes")
    .find({ project_id: projectId, deleted_at: null })
    .sort({ position: 1 })
    .toArray();
  const project = await db
    .collection("projects")
    .findOne({ id: projectId, owner_id: "local", deleted_at: null });
  const lines = [`# ${String(project?.["title"] ?? "Untitled")}`, ""];
  for (const chapter of chapters) {
    lines.push(`## ${chapter["title"]}`, "");
    for (const scene of scenes.filter((item) => item["chapter_id"] === chapter["id"]))
      lines.push(
        `### ${scene["title"]}`,
        "",
        scene["content"] ? docToMarkdown(scene["content"]) : String(scene["plain_text"] ?? ""),
        "",
      );
  }
  return lines.join("\n");
}
