import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const project = z.object({ projectId: z.string().uuid() });

export const exportStoryProject = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.parse(input))
  .handler(async ({ data }) => {
    const [{ getDatabase }, { exportProjectArchive }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./project-archive/archive.server"),
    ]);
    return exportProjectArchive(getDatabase(), data.projectId);
  });

export const importStoryProject = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z
      .object({
        text: z
          .string()
          .min(1)
          .max(64 * 1024 * 1024),
        requestId: z.string().uuid(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const [{ getDatabase }, { importProjectArchive }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./project-archive/archive.server"),
    ]);
    return importProjectArchive(getDatabase(), data.text, data.requestId);
  });

export const exportManuscript = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => project.parse(input))
  .handler(async ({ data }) => {
    const [{ getDatabase }, { exportManuscriptMarkdown }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./project-archive/archive.server"),
    ]);
    return exportManuscriptMarkdown(getDatabase(), data.projectId);
  });
