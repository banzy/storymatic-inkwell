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
    const [projectInfo, talk, versions] = await Promise.all([
      store.project(data.projectId),
      store.authorSources(data.projectId),
      store.listVersions(data.projectId),
    ]);
    return { project: projectInfo, talk, versions };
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

export const addStoryTalk = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({ id: z.string().uuid(), text: z.string().trim().min(1).max(600_000) })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { store } = await services();
    return store.addTalk(data.projectId, data.id, data.text);
  });

export const buildStoryDraft = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.extend({ format: z.enum(storyFormats) }).parse(input))
  .handler(async ({ data }) => {
    const { builder } = await services();
    const { draft: _body, ...version } = await builder.start(data.projectId, data.format);
    return version;
  });
