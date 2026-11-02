import { createHash, randomUUID } from "node:crypto";
import type { Db } from "mongodb";
import {
  ANALYSIS_VERSION,
  analysisSchema,
  supportedClaims,
  type Analysis,
  type EvidenceClaim,
} from "./model";
import { selectPassages } from "./context";
import { relevance } from "../engine/context";
import type { MongoCollections } from "../../integrations/mongodb/collections";

type Scene = MongoCollections["scenes"] & {
  content_version?: string;
  evidence_reading_id?: string;
};
type Reading = {
  _id: string;
  project_id: string;
  scene_id: string;
  source_version: string | null;
  source_updated_at: string | null;
  plain_text: string;
  title: string;
  created_at: string;
  analysis_version: number;
  status: "processing" | "complete" | "failed" | "stale";
  claims: EvidenceClaim[];
  unverified: number;
};

function stableId(value: string) {
  const hex = createHash("sha256").update(value).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export class EvidenceStore {
  constructor(readonly database: Db) {}

  async project(projectId: string) {
    if (
      !(await this.database
        .collection("projects")
        .findOne({ id: projectId, owner_id: "local", deleted_at: null }))
    ) {
      throw new Error("Project not found.");
    }
  }

  async scenes(projectId: string) {
    await this.project(projectId);
    const chapters = await this.database
      .collection("chapters")
      .find({ project_id: projectId, deleted_at: null })
      .sort({ position: 1 })
      .toArray();
    const order = new Map(chapters.map((chapter, index) => [String(chapter["id"]), index]));
    return (
      await this.database
        .collection<Scene>("scenes")
        .find({ project_id: projectId, deleted_at: null, chapter_id: { $in: [...order.keys()] } })
        .toArray()
    ).sort(
      (a, b) =>
        order.get(a.chapter_id)! - order.get(b.chapter_id)! ||
        a.position - b.position ||
        a.id.localeCompare(b.id),
    );
  }

  private current(scene: Scene, reading: Reading) {
    return (
      reading.scene_id === scene.id &&
      reading.project_id === scene.project_id &&
      reading.source_version === (scene.content_version ?? null) &&
      reading.plain_text === scene.plain_text
    );
  }

  async read(projectId: string, sceneId: string, generate: (text: string) => Promise<unknown>) {
    const scene = (await this.scenes(projectId)).find((row) => row.id === sceneId);
    if (!scene) throw new Error("Scene not found in this project.");
    const readings = this.database.collection<Reading>("scene_readings");
    if (scene.evidence_reading_id) {
      const previous = await readings.findOne({
        _id: scene.evidence_reading_id,
        project_id: projectId,
      });
      if (
        previous?.status === "complete" &&
        previous.analysis_version === ANALYSIS_VERSION &&
        this.current(scene, previous)
      ) {
        return {
          ok: true as const,
          claims: previous.claims.length,
          unverified: previous.unverified,
          revisionId: previous._id,
        };
      }
    }
    // shortcut: read one bounded scene at a time; add chunked extraction before supporting longer scenes.
    if (scene.plain_text.length > 24000)
      throw new Error(
        "This scene is too long to read in one pass. Split it into shorter scenes first.",
      );
    const id = randomUUID();
    const now = new Date().toISOString();
    const reading: Reading = {
      _id: id,
      project_id: projectId,
      scene_id: sceneId,
      source_version: scene.content_version ?? null,
      source_updated_at: scene.updated_at ?? null,
      plain_text: scene.plain_text,
      title: scene.title,
      created_at: now,
      analysis_version: ANALYSIS_VERSION,
      status: "processing",
      claims: [],
      unverified: 0,
    };
    // The snapshot is written before inference and never replaced by a later autosave.
    await this.database.collection("scene_revisions").insertOne({
      id,
      project_id: projectId,
      scene_id: sceneId,
      content: scene.content,
      plain_text: scene.plain_text,
      word_count: scene.word_count,
      source: "analysis",
      label: "Source for story reading",
      created_at: now,
    });
    await readings.insertOne(reading);
    try {
      const result: Analysis = scene.plain_text.trim()
        ? analysisSchema.parse(await generate(scene.plain_text))
        : { entities: [], claims: [] };
      const verified = supportedClaims(result, scene.plain_text);
      const entities = await this.database
        .collection("story_entities")
        .find({ project_id: projectId })
        .toArray();
      const entityIds = new Map<string, string>();
      const ambiguous = new Set<string>();
      for (const entity of entities) {
        const name = String(entity["name"]).toLocaleLowerCase();
        if (entityIds.has(name)) ambiguous.add(name);
        entityIds.set(name, String(entity["id"]));
      }
      for (const entity of result.entities) {
        if (
          !verified.some((claim) => claim.subject === entity.name) ||
          entityIds.has(entity.name.toLocaleLowerCase())
        )
          continue;
        const entityId = stableId(`${projectId}:${entity.kind}:${entity.name.toLocaleLowerCase()}`);
        await this.database.collection<{ _id: string }>("story_entities").updateOne(
          { _id: entityId },
          {
            $setOnInsert: {
              id: entityId,
              project_id: projectId,
              kind: entity.kind,
              name: entity.name,
              aliases: [],
              identity: null,
              current_state: null,
              notes: null,
              truth_type: "inferred",
              author_confirmed: false,
              first_scene_id: sceneId,
              evidence_managed: true,
              created_at: now,
              updated_at: now,
            },
          },
          { upsert: true },
        );
        entityIds.set(entity.name.toLocaleLowerCase(), entityId);
      }
      reading.claims = verified.map((claim) => ({
        id: randomUUID(),
        entity_id: ambiguous.has(claim.subject.toLocaleLowerCase())
          ? null
          : (entityIds.get(claim.subject.toLocaleLowerCase()) ?? null),
        scene_id: sceneId,
        revision_id: id,
        claim_kind: claim.claim_kind,
        subject: claim.subject,
        assertion: claim.assertion,
        basis: claim.basis,
        truth_type: claim.truth_type,
        validity: "current",
        knowledge_holder: claim.knowledge_holder,
        knowledge_state: claim.knowledge_state,
        story_position: scene.position,
        author_confirmed: false,
        evidence: [
          {
            scene_id: sceneId,
            revision_id: id,
            quote: claim.quote,
            start: claim.start,
            end: claim.end,
          },
        ],
      }));
      reading.unverified = result.claims.length - verified.length;
      await readings.updateOne(
        { _id: id },
        { $set: { claims: reading.claims, unverified: reading.unverified, status: "complete" } },
      );
      // Publishing is one atomic scene update, guarded against edits, restores and competing reads.
      const published = await this.database.collection<Scene>("scenes").updateOne(
        {
          id: sceneId,
          project_id: projectId,
          deleted_at: null,
          plain_text: scene.plain_text,
          content_version: scene.content_version ?? { $exists: false },
          updated_at: scene.updated_at ?? { $exists: false },
          evidence_reading_id: scene.evidence_reading_id ?? { $exists: false },
        },
        { $set: { evidence_reading_id: id } },
      );
      if (!published.matchedCount) {
        await readings.updateOne({ _id: id }, { $set: { status: "stale" } });
        return {
          ok: false as const,
          kind: "stale",
          message:
            "The scene changed while Storymatic was reading. Read it again to use the saved text.",
        };
      }
      return {
        ok: true as const,
        claims: reading.claims.length,
        unverified: reading.unverified,
        revisionId: id,
      };
    } catch (error) {
      await readings.updateOne({ _id: id }, { $set: { status: "failed" } });
      throw error;
    }
  }

  async model(projectId: string) {
    const scenes = await this.scenes(projectId);
    const readings = await this.database
      .collection<Reading>("scene_readings")
      .find({
        project_id: projectId,
        _id: {
          $in: scenes.flatMap((scene) =>
            scene.evidence_reading_id ? [scene.evidence_reading_id] : [],
          ),
        },
        status: "complete",
      })
      .toArray();
    const claims = readings.flatMap((reading) => {
      const scene = scenes.find((row) => row.id === reading.scene_id)!;
      return reading.claims.map((claim) => ({
        ...claim,
        story_position: scenes.indexOf(scene),
        validity: !this.current(scene, reading)
          ? "superseded"
          : claim.judgement === "reject"
            ? "superseded"
            : claim.judgement === "review"
              ? "needs_review"
              : "current",
        truth_type: claim.judgement === "reject" ? "rejected" : claim.truth_type,
      }));
    });
    return {
      scenes,
      claims,
      managedSceneIds: scenes.filter((scene) => scene.evidence_reading_id).map((scene) => scene.id),
    };
  }

  async context(projectId: string, question: string, sceneIds?: string[]) {
    const model = await this.model(projectId);
    const scenes = sceneIds
      ? model.scenes.filter((scene) => sceneIds.includes(scene.id))
      : model.scenes;
    const selected = selectPassages(scenes, question);
    const passages = await Promise.all(
      selected.map(async ({ scene, excerpt }, index) => {
        const currentClaims = model.claims.filter(
          (claim) =>
            claim.scene_id === scene.id &&
            claim.validity === "current" &&
            claim.truth_type !== "rejected",
        );
        const revisionId =
          currentClaims[0]?.revision_id ??
          stableId(
            JSON.stringify([
              projectId,
              scene.id,
              scene.content_version,
              scene.content,
              scene.plain_text,
            ]),
          );
        if (!currentClaims.length) {
          await this.database.collection<{ _id: string }>("scene_revisions").updateOne(
            { _id: revisionId },
            {
              $setOnInsert: {
                id: revisionId,
                project_id: projectId,
                scene_id: scene.id,
                content: scene.content,
                plain_text: scene.plain_text,
                word_count: scene.word_count,
                source: "analysis",
                label: "Source for manuscript question",
                created_at: new Date().toISOString(),
              },
            },
            { upsert: true },
          );
        }
        return {
          ref: `S${index + 1}`,
          sceneId: scene.id,
          revisionId,
          title: scene.title,
          excerpt,
          sourceVersion: scene.content_version ?? null,
          claims: currentClaims
            .filter((claim) => claim.evidence.some((source) => excerpt.includes(source.quote)))
            .sort(
              (a, b) =>
                relevance(`${b.assertion} ${b.subject}`, question) -
                relevance(`${a.assertion} ${a.subject}`, question),
            )
            .slice(0, 8),
        };
      }),
    );
    return {
      passages,
      coverage: {
        totalScenes: scenes.length,
        selectedScenes: passages.length,
        complete:
          selected.length === scenes.length &&
          selected.every(({ scene, excerpt }) => scene.plain_text === excerpt),
      },
    };
  }

  async stillCurrent(
    projectId: string,
    passages: { sceneId: string; sourceVersion: string | null; revisionId: string }[],
  ) {
    const scenes = await this.scenes(projectId);
    const revisions = await this.database
      .collection("scene_revisions")
      .find({ project_id: projectId, id: { $in: passages.map((passage) => passage.revisionId) } })
      .toArray();
    return passages.every((passage) => {
      const scene = scenes.find((row) => row.id === passage.sceneId);
      const revision = revisions.find(
        (row) => row["id"] === passage.revisionId && row["scene_id"] === passage.sceneId,
      );
      return (
        scene &&
        revision &&
        (scene.content_version ?? null) === passage.sourceVersion &&
        scene.plain_text === revision["plain_text"]
      );
    });
  }

  async judge(
    projectId: string,
    claimId: string,
    action: "confirm" | "reject" | "reopen" | "review",
  ) {
    await this.project(projectId);
    const result = await this.database.collection<Reading>("scene_readings").updateOne(
      {
        project_id: projectId,
        "claims.id": claimId,
      },
      {
        $set: {
          "claims.$.judgement": action,
          "claims.$.author_confirmed": action === "confirm" || action === "reject",
        },
      },
    );
    return Boolean(result.matchedCount);
  }

  async source(projectId: string, sceneId: string, revisionId: string, quote: string) {
    await this.project(projectId);
    const snapshot = await this.database
      .collection("scene_revisions")
      .findOne({ id: revisionId, project_id: projectId, scene_id: sceneId });
    if (!snapshot || !quote || !String(snapshot["plain_text"]).includes(quote))
      throw new Error("This source could not be verified.");
    const scene = (await this.scenes(projectId)).find((row) => row.id === sceneId);
    const reading = await this.database.collection<Reading>("scene_readings").findOne({
      _id: revisionId,
      project_id: projectId,
      scene_id: sceneId,
    });
    return {
      text: String(snapshot["plain_text"]),
      quote,
      revisionId,
      createdAt: String(snapshot["created_at"]),
      current: Boolean(
        scene &&
        (reading
          ? reading.status === "complete" && this.current(scene, reading)
          : scene.plain_text === snapshot["plain_text"]),
      ),
      title: scene?.title ?? "Earlier scene",
    };
  }
}
