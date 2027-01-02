import {
  sceneStructurePatchSchema,
  relatedPlanEditsSchema,
} from "./manuscript-draft/plan-structure";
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
        lengthTarget: z
          .object({ min: z.number().int().min(50), max: z.number().int().max(2000) })
          .refine((value) => value.min <= value.max)
          .optional(),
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
      data.lengthTarget,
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

export const requestProseCorrection = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({
        id: z.string().uuid(),
        requestId: z.string().uuid(),
        findingIndex: z.number().int().nonnegative().max(100000),
        sceneId: z.string().min(1).max(64),
        direction: z.string().trim().max(2000).default(""),
        relatedFindingIndices: z
          .array(z.number().int().nonnegative().max(100000))
          .max(9)
          .default([]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const [{ getDatabase }, { requestProseRepair }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./manuscript-draft/repair.server"),
    ]);
    return requestProseRepair(
      getDatabase(),
      data.projectId,
      data.id,
      data.findingIndex,
      data.sceneId,
      data.requestId,
      data.direction,
      data.relatedFindingIndices,
    );
  });
export const decideProseCorrection = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({
        id: z.string().uuid(),
        repairId: z.string().uuid(),
        action: z.enum(["apply", "dismiss"]),
        planSummary: z.string().trim().min(1).max(4000).optional(),
        planStructure: sceneStructurePatchSchema.optional(),
        relatedPlans: relatedPlanEditsSchema.optional(),
        planFields: z
          .object({
            when: z.string().trim().min(1).max(1200).optional(),
            pov: z.string().trim().min(1).max(120).optional(),
            knowledge: z.string().trim().min(1).max(1500).optional(),
            turn: z.string().trim().min(1).max(1200).optional(),
          })
          .strict()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const [{ getDatabase }, { decideProseRepair }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./manuscript-draft/repair.server"),
    ]);
    await decideProseRepair(
      getDatabase(),
      data.projectId,
      data.id,
      data.repairId,
      data.action,
      data.planSummary,
      data.planFields,
      data.planStructure,
      data.relatedPlans,
    );
    return { ok: true };
  });

export const decideWorkingPlanSuggestion = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project
      .extend({
        id: z.string().uuid(),
        suggestionId: z.string().uuid(),
        action: z.enum(["apply", "dismiss"]),
        editedSummary: z.string().trim().min(1).max(4000).optional(),
        editedFields: z
          .object({
            when: z.string().trim().min(1).max(1200).optional(),
            pov: z.string().trim().min(1).max(120).optional(),
            knowledge: z.string().trim().min(1).max(1500).optional(),
            turn: z.string().trim().min(1).max(1200).optional(),
          })
          .strict()
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const [{ getDatabase }, { decidePlanSuggestion }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./manuscript-draft/repair.server"),
    ]);
    await decidePlanSuggestion(
      getDatabase(),
      data.projectId,
      data.id,
      data.suggestionId,
      data.action,
      data.editedSummary,
      data.editedFields,
    );
    return { ok: true };
  });

export const recheckProseCorrection = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    project.extend({ id: z.string().uuid(), repairId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }) => {
    const [{ getDatabase }, { retryProseRepairCheck }] = await Promise.all([
      import("@/integrations/mongodb/db"),
      import("./manuscript-draft/repair.server"),
    ]);
    await retryProseRepairCheck(getDatabase(), data.projectId, data.id, data.repairId);
    return { ok: true };
  });
