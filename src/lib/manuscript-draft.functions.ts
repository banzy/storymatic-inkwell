import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
const project = z.object({ projectId: z.string().uuid() });
async function services() {
  const [{ getDatabase }, service] = await Promise.all([
    import("@/integrations/mongodb/db"),
    import("./manuscript-draft/service.server"),
  ]);
  return { db: getDatabase(), service };
}
export const getProseRuns = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => project.parse(input))
  .handler(async ({ data }) => {
    const { db, service } = await services();
    return service.listProseRuns(db, data.projectId);
  });
export const startProse = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({
        version: z.number().int().positive(),
        requestId: z.string().uuid(),
        instruction: z.string().trim().max(4000),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { db, service } = await services();
    return service.startProseRun(
      db,
      data.projectId,
      data.version,
      data.requestId,
      data.instruction,
    );
  });
export const retryProse = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.extend({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { db, service } = await services();
    await service.retryProseRun(db, data.projectId, data.id);
    return { ok: true };
  });

export const adoptProse = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.extend({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const [{ getDatabase }, { adoptWorkingManuscript }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./manuscript-draft/adopt.server"),
    ]);
    return adoptWorkingManuscript(getDatabase(), data.projectId, data.id);
  });
