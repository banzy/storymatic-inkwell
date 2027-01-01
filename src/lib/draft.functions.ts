import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { storyFormats } from "./draft/model";

const project = z.object({ projectId: z.string().uuid() });

async function services() {
  const [{ getDatabase }, { DraftStore }, { DraftBuilder }] = await Promise.all([
    import("@/integrations/mongodb/db"),
    import("./draft/store.server"),
    import("./draft/build.server"),
  ]);
  const store = new DraftStore(getDatabase());
  return { store, builder: new DraftBuilder(store) };
}

/** The author's talk and the list of draft versions (without bodies). */
export const getStoryDraftOverview = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => project.parse(input))
  .handler(async ({ data }) => {
    const { store } = await services();
    const [projectInfo, talk, versions, workers] = await Promise.all([
      store.project(data.projectId),
      store.authorSources(data.projectId),
      store.listVersions(data.projectId),
      store.database
        .collection("story_workers")
        .find({ expires: { $gt: new Date() } }, { projection: { _id: 0, model: 1 } })
        .toArray(),
    ]);
    return {
      project: projectInfo,
      talk,
      versions,
      excludedSourceIds:
        versions.find((version) => version.status === "complete")?.sourceManifest?.excludedIds ??
        [],
      workers: workers.map((w) => String(w["model"])),
    };
  });

export const getStoryDraftVersion = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) =>
    project.extend({ version: z.number().int().positive() }).parse(input),
  )
  .handler(async ({ data }) => {
    const { store } = await services();
    await store.project(data.projectId);
    return store.getVersion(data.projectId, data.version);
  });

/** Restore an earlier complete snapshot as a new version, retaining the original history. */
export const restoreStoryDraftVersion = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({ version: z.number().int().positive(), requestId: z.string().uuid() })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { store } = await services();
    const { draft: _body, ...version } = await store.restore(
      data.projectId,
      data.version,
      data.requestId,
    );
    return version;
  });

export const addStoryTalk = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({
        id: z.string().uuid(),
        text: z.string().trim().min(1).max(600_000),
        attribution: z.enum(["author", "mixed"]).default("author"),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { store } = await services();
    return store.addTalk(data.projectId, data.id, data.text, data.attribution);
  });

/** Step 1 of changing the fundamental: list the consequences. Nothing is rebuilt yet. */
export const proposeStoryChange = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project.extend({ text: z.string().trim().min(3).max(20_000) }).parse(input),
  )
  .handler(async ({ data }) => {
    const [{ ChangePlanner }, { store }] = await Promise.all([
      import("./draft/change.server"),
      services(),
    ]);
    return new ChangePlanner(store).propose(data.projectId, data.text);
  });

/** Step 2: the author approved the list; rebuild the draft with the change applied. */
export const applyStoryChange = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({
        changeId: z.string().uuid(),
        approved: z.array(z.number().int().nonnegative()).max(80).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { store, builder } = await services();
    const latest = await store.latestComplete(data.projectId);
    if (!latest) throw new Error("Build a draft first.");
    const { draft: _body, ...version } = await builder.start(
      data.projectId,
      latest.format,
      data.changeId,
      data.approved,
    );
    return version;
  });

/** Bottom-up: read the written Manuscript scenes and propose what the draft should learn. */
export const learnFromWrittenScenes = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.parse(input))
  .handler(async ({ data }) => {
    const [{ ChangePlanner }, { store }] = await Promise.all([
      import("./draft/change.server"),
      services(),
    ]);
    return new ChangePlanner(store).learn(data.projectId);
  });

export const discardStoryChange = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.extend({ changeId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const [{ ChangePlanner }, { store }] = await Promise.all([
      import("./draft/change.server"),
      services(),
    ]);
    await new ChangePlanner(store).discard(data.projectId, data.changeId);
    return { ok: true };
  });

export const buildStoryDraft = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.extend({ format: z.enum(storyFormats) }).parse(input))
  .handler(async ({ data }) => {
    const { builder } = await services();
    const { draft: _body, ...version } = await builder.start(data.projectId, data.format);
    return version;
  });
