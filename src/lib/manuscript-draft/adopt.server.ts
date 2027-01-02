import { randomUUID } from "node:crypto";
import type { Db } from "mongodb";
import { DraftStore } from "../draft/store.server";
import { countWords, textToDoc } from "../prose";
import type { ProseRun } from "./service.server";

type Target = {
  unit: string;
  chapterId: string;
  sceneRecordId: string;
  revisionId: string;
  chapterPosition: number;
  scenePosition: number;
};
export type Adoption = {
  status: "adopting" | "adopted";
  targets: Target[];
  startedAt: string;
  completedAt?: string;
};

/** Appends new chapters, never replacing an existing scene; stable IDs make interrupted adoption resumable. */
export async function adoptWorkingManuscript(db: Db, projectId: string, runId: string) {
  await new DraftStore(db).project(projectId);
  const runs = db.collection<ProseRun>("story_prose_runs");
  let run = await runs.findOne({ _id: runId, projectId });
  if (
    !run ||
    run.state !== "complete" ||
    run.nextIndex !== run.scenes.length ||
    !run.scenes.length ||
    run.scenes.some((scene) => !scene.text.trim())
  )
    throw Error("Only a complete working manuscript can be added.");
  if (
    run.repair?.status === "queued" ||
    run.repair?.status === "verifying" ||
    run.repair?.status === "ready"
  )
    throw Error("Apply or dismiss the proposed correction before adding the manuscript.");
  if (run.adoption?.status === "adopted") return run.adoption;
  if (!run.adoption) {
    const last = await db
      .collection("chapters")
      .find({ project_id: projectId })
      .sort({ position: -1 })
      .limit(1)
      .next();
    const base = Number(last?.["position"] ?? 0);
    let lastUnit = "",
      chapterId = "",
      chapterPosition = base,
      scenePosition = 0;
    const targets = run.scenes.map((scene) => {
      if (!chapterId || scene.unit !== lastUnit) {
        lastUnit = scene.unit;
        chapterId = randomUUID();
        chapterPosition++;
        scenePosition = 0;
      }
      return {
        unit: scene.unit,
        chapterId,
        sceneRecordId: randomUUID(),
        revisionId: randomUUID(),
        chapterPosition,
        scenePosition: ++scenePosition,
      };
    });
    await runs.updateOne(
      { _id: runId, projectId, state: "complete", adoption: { $exists: false } },
      { $set: { adoption: { status: "adopting", targets, startedAt: new Date().toISOString() } } },
    );
    run = await runs.findOne({ _id: runId, projectId });
  }
  if (!run?.adoption || run.adoption.targets.length !== run.scenes.length)
    throw Error("The manuscript acceptance record is incomplete.");
  if (run.adoption.status === "adopted") return run.adoption;
  const now = new Date().toISOString();
  for (let index = 0; index < run.scenes.length; index++) {
    const scene = run.scenes[index]!,
      target = run.adoption.targets[index]!;
    const content = textToDoc(scene.text),
      wordCount = countWords(scene.text);
    const base = { project_id: projectId, created_at: now, updated_at: now, prose_run_id: runId };
    const chapters = db.collection<{
        _id: string;
        project_id: string;
        prose_run_id: string;
        deleted_at?: string | null;
      }>("chapters"),
      scenes = db.collection<{
        _id: string;
        project_id: string;
        prose_run_id: string;
        deleted_at?: string | null;
      }>("scenes"),
      revisions = db.collection<{
        _id: string;
        project_id: string;
        prose_run_id: string;
        deleted_at?: string | null;
      }>("scene_revisions");
    await chapters.updateOne(
      { _id: target.chapterId },
      {
        $setOnInsert: {
          ...base,
          id: target.chapterId,
          title: target.unit,
          position: target.chapterPosition,
          deleted_at: null,
        },
      },
      { upsert: true },
    );
    const chapter = await chapters.findOne({ _id: target.chapterId });
    if (chapter?.["project_id"] !== projectId || chapter?.["prose_run_id"] !== runId)
      throw Error("A chapter identifier belongs to another record; acceptance stopped.");
    if (chapter["deleted_at"] != null)
      throw Error("An added chapter was moved to trash. Restore it before finishing acceptance.");
    await revisions.updateOne(
      { _id: target.revisionId },
      {
        $setOnInsert: {
          ...base,
          id: target.revisionId,
          scene_id: target.sceneRecordId,
          content,
          plain_text: scene.text,
          word_count: wordCount,
          source: "assistant",
          label: "Accepted working manuscript",
        },
      },
      { upsert: true },
    );
    const revision = await revisions.findOne({ _id: target.revisionId });
    if (revision?.["project_id"] !== projectId || revision?.["prose_run_id"] !== runId)
      throw Error("A revision identifier belongs to another record; acceptance stopped.");
    await scenes.updateOne(
      { _id: target.sceneRecordId },
      {
        $setOnInsert: {
          ...base,
          id: target.sceneRecordId,
          chapter_id: target.chapterId,
          title: scene.title,
          position: target.scenePosition,
          content,
          plain_text: scene.text,
          word_count: wordCount,
          deleted_at: null,
          summary: null,
          pov: null,
          location: null,
          story_time: null,
        },
      },
      { upsert: true },
    );
    const written = await scenes.findOne({ _id: target.sceneRecordId });
    if (written?.["project_id"] !== projectId || written?.["prose_run_id"] !== runId)
      throw Error("A scene identifier belongs to another record; acceptance stopped.");
    if (written["deleted_at"] != null)
      throw Error("An added scene was moved to trash. Restore it before finishing acceptance.");
  }
  await runs.updateOne(
    { _id: runId, projectId, "adoption.status": "adopting" },
    { $set: { "adoption.status": "adopted", "adoption.completedAt": new Date().toISOString() } },
  );
  return (await runs.findOne({ _id: runId, projectId }))!.adoption!;
}
