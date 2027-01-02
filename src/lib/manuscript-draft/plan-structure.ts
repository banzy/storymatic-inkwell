import { z } from "zod";
import type { Work } from "../draft/work";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const awareness = z
  .object({
    who: id,
    secret: id,
    state: z.enum(["suspects", "misled", "knows", "disinforms"]),
    evidence: z.string().trim().min(1).max(1200),
  })
  .strict();
const names = z
  .array(z.string().trim().min(1).max(120))
  .max(40)
  .refine((items) => new Set(items).size === items.length, "Names must be unique.");
export const sceneStructureSchema = z
  .object({
    chronology: z.number().int().positive().max(1000000),
    people: names,
    threads: names,
    awareness: z.array(awareness).max(80),
  })
  .strict();
export const sceneStructurePatchSchema = sceneStructureSchema.partial().strict();
export const relatedPlanEditSchema = z
  .object({
    sceneId: id,
    summary: z.string().trim().min(1).max(4000).optional(),
    structure: sceneStructurePatchSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.summary !== undefined ||
      (value.structure !== undefined && Object.keys(value.structure).length > 0),
    "Choose a related plan change.",
  );
export const relatedPlanEditsSchema = z
  .array(relatedPlanEditSchema)
  .max(10)
  .refine(
    (items) => new Set(items.map((item) => item.sceneId)).size === items.length,
    "Each related scene may be changed once.",
  );
export type RelatedPlanEdit = z.infer<typeof relatedPlanEditSchema>;
export type SceneStructure = z.infer<typeof sceneStructureSchema>;
export type SceneStructurePatch = z.infer<typeof sceneStructurePatchSchema>;

/** Validate changes against existing story identities and disclosure boundaries. */
export function validateSceneStructure(work: Work, sceneId: string, patch: SceneStructurePatch) {
  const sceneIndex = work.scenes.findIndex((scene) => scene.id === sceneId);
  if (sceneIndex < 0) throw Error("The scene is missing from the working plan.");
  const scene = work.scenes[sceneIndex]!;
  const byId = new Map(work.elements.map((item) => [item.id, item]));
  const names = new Set(
    work.elements.filter((item) => item.kind === "character").map((item) => item.title),
  );
  const plots = new Set(
    work.elements
      .filter((item) => item.kind === "main_plot" || item.kind === "subplot")
      .map((item) => item.title),
  );
  if (patch.people?.some((name) => !names.has(name)))
    throw Error("Each participant must name an existing character.");
  if (patch.threads?.some((name) => !plots.has(name)))
    throw Error("Each thread must name an existing plot.");
  if (patch.awareness) {
    for (const entry of patch.awareness) {
      const secret = byId.get(entry.secret),
        observer = byId.get(entry.who);
      if (!secret || secret.kind !== "secret")
        throw Error("Each awareness record must reference an existing secret ID.");
      if (entry.who !== "audience" && (!observer || observer.kind !== "character"))
        throw Error("Each awareness observer must be a character ID or audience.");
      if (
        entry.who === "audience" &&
        entry.state === "knows" &&
        (secret.reveal === "never" ||
          work.scenes.findIndex((item) => item.id === secret.reveal) < 0 ||
          work.scenes.findIndex((item) => item.id === secret.reveal) > sceneIndex)
      )
        throw Error("This awareness record reveals a secret before its permitted scene.");
    }
    for (const secret of work.elements.filter(
      (item) => item.kind === "secret" && item.reveal === sceneId,
    )) {
      const wasRequired = scene.awareness.some(
        (entry) =>
          entry.who === "audience" && entry.secret === secret.id && entry.state === "knows",
      );
      if (
        wasRequired &&
        !patch.awareness.some(
          (entry) =>
            entry.who === "audience" && entry.secret === secret.id && entry.state === "knows",
        )
      )
        throw Error(
          "Keep the audience awareness record required by this scene's scheduled reveal.",
        );
    }
  }
}
