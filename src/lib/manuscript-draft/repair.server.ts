import type { Db, Document } from "mongodb";
import { DraftStore } from "../draft/store.server";
import { countWords } from "../prose";
import {
  sceneStructurePatchSchema,
  relatedPlanEditsSchema,
  type RelatedPlanEdit,
  validateSceneStructure,
  type SceneStructurePatch,
} from "./plan-structure";
import type { ProseRepair, ProseRun, ScenePlanFields, PlanSuggestion } from "./service.server";

/** A finding is only a suggestion; the author chooses the exact scene to propose changing. */
export async function requestProseRepair(
  db: Db,
  projectId: string,
  runId: string,
  findingIndex: number,
  sceneId: string,
  requestId: string,
  direction = "",
  relatedFindingIndices: number[] = [],
) {
  if (direction.length > 2000) throw Error("The correction direction is too long.");
  if (!Number.isInteger(findingIndex) || findingIndex < -1)
    throw Error("Choose a valid finding or author request.");
  const direct = findingIndex === -1;
  if (direct && (!direction.trim() || relatedFindingIndices.length))
    throw Error("An author request needs a direction and cannot include review findings.");
  if (
    relatedFindingIndices.length > 9 ||
    relatedFindingIndices.some(
      (item) => !Number.isInteger(item) || item < 0 || item === findingIndex,
    ) ||
    new Set(relatedFindingIndices).size !== relatedFindingIndices.length
  )
    throw Error("Choose up to nine distinct additional concerns.");
  const relatedIndices = [...relatedFindingIndices].sort((a, b) => a - b);
  await new DraftStore(db).project(projectId);
  const runs = db.collection<ProseRun>("story_prose_runs");
  const run = await runs.findOne({ _id: runId, projectId });
  if (!run) throw Error("Working manuscript not found.");
  const existing = [run.repair, ...(run.repairHistory ?? [])].find(
    (item) => item?.id === requestId,
  );
  if (existing) {
    if (
      existing.sceneId !== sceneId ||
      existing.findingIndex !== findingIndex ||
      (existing.direction ?? "") !== direction ||
      JSON.stringify((existing.relatedFindings ?? []).map((item) => item.index)) !==
        JSON.stringify(relatedIndices)
    )
      throw Error("That correction request was already used for a different finding.");
    return existing;
  }
  if (run.state !== "complete" || run.adoption)
    throw Error("Review changes before adding the draft to Manuscript.");
  if (
    run.repair &&
    (run.repair.status === "queued" ||
      run.repair.status === "verifying" ||
      run.repair.status === "ready")
  )
    throw Error("Finish or dismiss the current proposed correction first.");
  const finding = direct
    ? {
        sceneIds: [sceneId],
        concern: "Author-requested scene revision",
        suggestion: direction,
        excerpt: "",
      }
    : run.review?.findings[findingIndex];
  const index = run.scenes.findIndex((scene) => scene.sceneId === sceneId);
  if (!finding || !finding.sceneIds.includes(sceneId) || index < 0)
    throw Error("That finding does not identify this scene.");
  const relatedFindings = relatedIndices.map((item) => ({
    index: item,
    finding: run.review?.findings[item],
  }));
  if (relatedFindings.some((item) => !item.finding || !item.finding.sceneIds.includes(sceneId)))
    throw Error("Each additional concern must name the selected scene.");
  const scopedIds = new Set([
    ...finding.sceneIds,
    ...relatedFindings.flatMap((item) => item.finding!.sceneIds),
  ]);
  if (scopedIds.size > 20)
    throw Error("The selected concerns name too many scenes for one correction.");
  const scene = run.scenes[index]!;
  const repair: ProseRepair = {
    id: requestId,
    sceneId,
    findingIndex,
    direction,
    ...(direct ? { source: "author" as const } : {}),
    finding,
    ...(relatedFindings.length
      ? {
          relatedFindings: relatedFindings.map((item) => ({
            index: item.index,
            finding: item.finding!,
          })),
        }
      : {}),
    originalText: scene.text,
    originalRecap: scene.recap,
    status: "queued",
  };
  const selector: Document = {
    _id: runId,
    projectId,
    state: "complete",
    adoption: { $exists: false },
    [`scenes.${index}.text`]: scene.text,
    ...(run.repair
      ? { "repair.id": run.repair.id, "repair.status": run.repair.status }
      : { repair: { $exists: false } }),
  };
  const update: Document = {
    $set: {
      repair,
      state: "queued",
      availableAt: new Date(),
      error: null,
      attempts: 0,
      updatedAt: new Date().toISOString(),
    },
  };
  if (run.repair) update["$push"] = { repairHistory: { $each: [run.repair], $slice: -20 } };
  const result = await db.collection("story_prose_runs").updateOne(selector, update);
  if (!result.modifiedCount) throw Error("The working manuscript changed. Refresh and try again.");
  return repair;
}

/** Accepting a proposal is explicit and triggers another review; it never edits Manuscript pages. */
export async function decideProseRepair(
  db: Db,
  projectId: string,
  runId: string,
  repairId: string,
  action: "apply" | "dismiss",
  planSummary?: string,
  planFields?: Partial<{ [K in keyof ScenePlanFields]: string | undefined }>,
  planStructure?: SceneStructurePatch,
  relatedPlans?: RelatedPlanEdit[],
) {
  if (
    planSummary !== undefined &&
    (!planSummary.trim() || planSummary.length > 4000 || action !== "apply")
  )
    throw Error("A plan adjustment must be nonempty and at most 4,000 characters.");
  const limits = { when: 1200, pov: 120, knowledge: 1500, turn: 1200 } as const;
  const fieldNames = Object.keys(limits) as Array<keyof ScenePlanFields>;
  if (
    planFields !== undefined &&
    (action !== "apply" ||
      Object.keys(planFields).some((key) => !fieldNames.includes(key as keyof ScenePlanFields)) ||
      fieldNames.some(
        (key) =>
          planFields[key] !== undefined &&
          (typeof planFields[key] !== "string" ||
            !planFields[key]!.trim() ||
            planFields[key]!.length > limits[key]),
      ))
  )
    throw Error("A working plan field is invalid.");
  const normalizedFields =
    planFields === undefined
      ? undefined
      : (Object.fromEntries(
          fieldNames
            .filter((key) => planFields[key] !== undefined)
            .map((key) => [key, planFields[key]!.trim()]),
        ) as Partial<ScenePlanFields>);
  if (planStructure !== undefined && action !== "apply")
    throw Error("A structural adjustment requires accepting the correction.");
  const normalizedStructure =
    planStructure === undefined ? undefined : sceneStructurePatchSchema.parse(planStructure);
  if (relatedPlans !== undefined && action !== "apply")
    throw Error("Related plan changes require accepting the correction.");
  const normalizedRelated =
    relatedPlans === undefined ? undefined : relatedPlanEditsSchema.parse(relatedPlans);
  const store = new DraftStore(db);
  await store.project(projectId);
  const runs = db.collection<ProseRun>("story_prose_runs");
  const run = await runs.findOne({ _id: runId, projectId });
  const repair = run?.repair;
  const prior = run?.repairHistory?.find((item) => item.id === repairId);
  const settled =
    prior?.status === (action === "apply" ? "applied" : "dismissed")
      ? prior
      : repair?.id === repairId && repair.status === (action === "apply" ? "applied" : "dismissed")
        ? repair
        : undefined;
  if (settled) {
    if (planSummary !== undefined && settled.appliedPlanSummary !== planSummary.trim())
      throw Error("That correction was already accepted with a different plan adjustment.");
    if (
      normalizedFields !== undefined &&
      JSON.stringify(settled.appliedPlanFields ?? {}) !== JSON.stringify(normalizedFields)
    )
      throw Error("That correction was already accepted with different plan fields.");
    if (
      normalizedStructure !== undefined &&
      JSON.stringify(settled.appliedPlanStructure ?? {}) !== JSON.stringify(normalizedStructure)
    )
      throw Error("That correction was already accepted with different structural fields.");
    if (
      normalizedRelated !== undefined &&
      JSON.stringify(settled.appliedRelatedPlans ?? []) !== JSON.stringify(normalizedRelated)
    )
      throw Error("That correction was already accepted with different related plan changes.");
    return;
  }
  if (
    !run ||
    run.state !== "complete" ||
    run.adoption ||
    !repair ||
    repair.id !== repairId ||
    repair.status !== "ready" ||
    !repair.candidate
  )
    throw Error("This correction is no longer available.");
  const index = run.scenes.findIndex((scene) => scene.sceneId === repair.sceneId);
  if (index < 0 || run.scenes[index]?.text !== repair.originalText)
    throw Error("This scene changed since the correction was proposed.");
  const selector: Document = {
    _id: runId,
    projectId,
    state: "complete",
    adoption: { $exists: false },
    "repair.id": repairId,
    "repair.status": "ready",
    [`scenes.${index}.text`]: repair.originalText,
  };
  if (action === "dismiss") {
    const result = await db
      .collection<Document & { _id: string }>("story_prose_runs")
      .updateOne(selector, {
        $set: { "repair.status": "dismissed", updatedAt: new Date().toISOString() },
      });
    if (!result.modifiedCount)
      throw Error("The working manuscript changed. Refresh and try again.");
    return;
  }
  const words = countWords(repair.candidate.text),
    target = run.lengthTarget;
  const set: Document = {
    [`scenes.${index}.text`]: repair.candidate.text,
    [`scenes.${index}.recap`]: repair.candidate.recap,
    "repair.status": "applied",
    "repair.priorReview": run.review,
    state: "queued",
    availableAt: new Date(),
    attempts: 0,
    error: null,
    reviewRequired: true,
    updatedAt: new Date().toISOString(),
  };
  if (
    planSummary !== undefined ||
    (normalizedFields && Object.keys(normalizedFields).length) ||
    (normalizedStructure && Object.keys(normalizedStructure).length)
  ) {
    if (
      repair.originalPlanSummary === undefined ||
      (normalizedFields && !repair.originalPlanFields) ||
      (normalizedStructure &&
        Object.keys(normalizedStructure).length > 0 &&
        !repair.originalPlanStructure)
    )
      throw Error("The original plan is unavailable for this proposal.");
    const existing = run.planAdjustments?.find((item) => item.sceneId === repair.sceneId);
    if (
      (existing?.summary ?? repair.originalPlanSummary) !== repair.originalPlanSummary ||
      fieldNames.some(
        (key) =>
          existing?.fields?.[key] !== undefined &&
          existing.fields[key] !== repair.originalPlanFields?.[key],
      )
    )
      throw Error("The working plan changed since this correction was proposed.");
    if (normalizedStructure && Object.keys(normalizedStructure).length) {
      const version = await store.getVersion(projectId, run.draftVersion);
      if (
        !version ||
        version.id !== run.draftId ||
        version.status !== "complete" ||
        !version.draft?.work
      )
        throw Error("The original story plan is unavailable.");
      const work = {
        ...version.draft.work,
        scenes: version.draft.work.scenes.map((item) => {
          const adjustment = run.planAdjustments?.find((entry) => entry.sceneId === item.id);
          return {
            ...item,
            ...adjustment?.fields,
            people: adjustment?.structure?.people ?? item.people,
            threads: adjustment?.structure?.threads ?? item.threads,
            chronology: adjustment?.structure?.chronology ?? item.chronology,
            awareness: adjustment?.structure?.awareness ?? item.awareness,
            summary: adjustment?.summary ?? item.summary,
          };
        }),
      };
      const scene = work.scenes.find((item) => item.id === repair.sceneId);
      if (
        !scene ||
        JSON.stringify({
          chronology: scene.chronology,
          people: scene.people,
          threads: scene.threads,
          awareness: scene.awareness,
        }) !== JSON.stringify(repair.originalPlanStructure)
      )
        throw Error("The working structure changed since this correction was proposed.");
      validateSceneStructure(work, repair.sceneId, normalizedStructure);
    }
    set["planAdjustments"] = [
      ...(run.planAdjustments ?? []).filter((item) => item.sceneId !== repair.sceneId),
      {
        sceneId: repair.sceneId,
        summary: planSummary?.trim() ?? repair.originalPlanSummary,
        previousSummary: repair.originalPlanSummary,
        fields: { ...existing?.fields, ...normalizedFields },
        previousFields: repair.originalPlanFields,
        structure: { ...existing?.structure, ...normalizedStructure },
        previousStructure: repair.originalPlanStructure,
        repairId,
      },
    ];
    if (planSummary !== undefined) set["repair.appliedPlanSummary"] = planSummary.trim();
    if (normalizedFields !== undefined) set["repair.appliedPlanFields"] = normalizedFields;
    if (normalizedStructure !== undefined) set["repair.appliedPlanStructure"] = normalizedStructure;
  }
  if (normalizedRelated?.length) {
    const version = await store.getVersion(projectId, run.draftVersion);
    if (
      !version ||
      version.id !== run.draftId ||
      version.status !== "complete" ||
      !version.draft?.work
    )
      throw Error("The original story plan is unavailable.");
    let adjustments = (set["planAdjustments"] as
      NonNullable<ProseRun["planAdjustments"]> | undefined) ?? [...(run.planAdjustments ?? [])];
    for (const edit of normalizedRelated) {
      const snapshot = repair.relatedPlanSnapshots?.find((item) => item.sceneId === edit.sceneId);
      if (
        !snapshot ||
        edit.sceneId === repair.sceneId ||
        ![
          ...repair.finding.sceneIds,
          ...(repair.relatedFindings ?? []).flatMap((item) => item.finding.sceneIds),
        ].includes(edit.sceneId)
      )
        throw Error("A related plan is outside the selected finding.");
      const work = {
        ...version.draft.work,
        scenes: version.draft.work.scenes.map((item) => {
          const adjustment = adjustments.find((entry) => entry.sceneId === item.id);
          return {
            ...item,
            ...adjustment?.fields,
            people: adjustment?.structure?.people ?? item.people,
            threads: adjustment?.structure?.threads ?? item.threads,
            chronology: adjustment?.structure?.chronology ?? item.chronology,
            awareness: adjustment?.structure?.awareness ?? item.awareness,
            summary: adjustment?.summary ?? item.summary,
          };
        }),
      };
      const scene = work.scenes.find((item) => item.id === edit.sceneId);
      if (
        !scene ||
        scene.summary !== snapshot.summary ||
        (snapshot.structure &&
          JSON.stringify({
            chronology: scene.chronology,
            people: scene.people,
            threads: scene.threads,
            awareness: scene.awareness,
          }) !== JSON.stringify(snapshot.structure))
      )
        throw Error("A related working plan changed since this correction was proposed.");
      if (edit.structure && !snapshot.structure)
        throw Error("The related structural plan is unavailable for this proposal.");
      if (edit.structure) validateSceneStructure(work, edit.sceneId, edit.structure);
      const existing = adjustments.find((item) => item.sceneId === edit.sceneId);
      adjustments = [
        ...adjustments.filter((item) => item.sceneId !== edit.sceneId),
        {
          sceneId: edit.sceneId,
          summary: edit.summary ?? scene.summary,
          previousSummary: scene.summary,
          ...(existing?.fields ? { fields: existing.fields } : {}),
          previousFields: {
            when: scene.when,
            pov: scene.pov,
            knowledge: scene.knowledge,
            turn: scene.turn,
          },
          structure: { ...existing?.structure, ...edit.structure },
          ...(snapshot.structure ? { previousStructure: snapshot.structure } : {}),
          repairId,
        },
      ];
    }
    set["planAdjustments"] = adjustments;
    set["repair.appliedRelatedPlans"] = normalizedRelated;
  }
  // Preserve unapplied model suggestions for an explicit later author decision.
  if (repair.originalPlanSummary !== undefined && repair.originalPlanFields) {
    const effectiveSummary = planSummary?.trim() ?? repair.originalPlanSummary;
    const effectiveFields = { ...repair.originalPlanFields, ...normalizedFields };
    const suggestedSummary = repair.candidate.planSummary?.trim();
    const proposedFields = repair.candidate.planFields ?? {};
    const remainingFields = Object.fromEntries(
      fieldNames
        .filter(
          (key) =>
            proposedFields[key]?.trim() && proposedFields[key]!.trim() !== effectiveFields[key],
        )
        .map((key) => [key, proposedFields[key]!.trim()]),
    ) as Partial<ScenePlanFields>;
    if (
      (suggestedSummary && suggestedSummary !== effectiveSummary) ||
      Object.keys(remainingFields).length
    ) {
      if ((run.pendingPlanSuggestions?.length ?? 0) >= 20)
        throw Error(
          "Review the pending working-plan suggestions before accepting another correction.",
        );
      const suggestion: PlanSuggestion = {
        id: repairId,
        sceneId: repair.sceneId,
        baseSummary: effectiveSummary,
        baseFields: effectiveFields,
        ...(repair.candidate.notes ? { notes: repair.candidate.notes } : {}),
        ...(repair.verification?.status ? { checkStatus: repair.verification.status } : {}),
        ...(repair.verification?.concerns.length
          ? { checkConcerns: repair.verification.concerns }
          : {}),
        ...(suggestedSummary && suggestedSummary !== effectiveSummary ? { suggestedSummary } : {}),
        ...(Object.keys(remainingFields).length ? { suggestedFields: remainingFields } : {}),
      };
      set["pendingPlanSuggestions"] = [...(run.pendingPlanSuggestions ?? []), suggestion];
    }
  }
  if (target)
    set[`scenes.${index}.lengthCheck`] = {
      status: "revised",
      words,
      withinRange: words >= target.min && words <= target.max,
    };
  const result = await db
    .collection<Document & { _id: string }>("story_prose_runs")
    .updateOne(selector, { $set: set, $unset: { review: "" } });
  if (!result.modifiedCount) throw Error("The working manuscript changed. Refresh and try again.");
}

/** Retry the check without regenerating or changing the saved proposal. */
export async function retryProseRepairCheck(
  db: Db,
  projectId: string,
  runId: string,
  repairId: string,
) {
  await new DraftStore(db).project(projectId);
  const runs = db.collection<ProseRun>("story_prose_runs");
  const run = await runs.findOne({ _id: runId, projectId });
  if (
    run?.repair?.id === repairId &&
    run.repair.status === "verifying" &&
    (run.state === "queued" || run.state === "running")
  )
    return;
  if (
    !run ||
    run.state !== "complete" ||
    run.adoption ||
    run.repair?.id !== repairId ||
    run.repair.status !== "ready" ||
    !run.repair.candidate ||
    run.repair.candidate.needsDecision
  )
    throw Error("This proposal cannot be checked again yet.");
  const result = await runs.updateOne(
    {
      _id: runId,
      projectId,
      state: "complete",
      adoption: { $exists: false },
      "repair.id": repairId,
      "repair.status": "ready",
    },
    {
      $set: {
        state: "queued",
        "repair.status": "verifying",
        availableAt: new Date(),
        attempts: 0,
        error: null,
        updatedAt: new Date().toISOString(),
      },
      $unset: { "repair.verification": "" },
    },
  );
  if (!result.modifiedCount) throw Error("The working manuscript changed. Refresh and try again.");
}

/** Apply or dismiss a saved plan suggestion without changing manuscript text. */
export async function decidePlanSuggestion(
  db: Db,
  projectId: string,
  runId: string,
  suggestionId: string,
  action: "apply" | "dismiss",
  editedSummary?: string,
  editedFields?: Partial<{ [K in keyof ScenePlanFields]: string | undefined }>,
) {
  if ((editedSummary !== undefined || editedFields !== undefined) && action !== "apply")
    throw Error("Edits require applying the suggestion.");
  if (editedSummary !== undefined && (!editedSummary.trim() || editedSummary.length > 4000))
    throw Error("The plan summary must be nonempty and at most 4,000 characters.");
  const limits = { when: 1200, pov: 120, knowledge: 1500, turn: 1200 } as const;
  const fieldNames = Object.keys(limits) as Array<keyof ScenePlanFields>;
  if (
    editedFields &&
    (Object.keys(editedFields).some((key) => !fieldNames.includes(key as keyof ScenePlanFields)) ||
      fieldNames.some(
        (key) =>
          editedFields[key] !== undefined &&
          (typeof editedFields[key] !== "string" ||
            !editedFields[key]!.trim() ||
            editedFields[key]!.length > limits[key]),
      ))
  )
    throw Error("A working plan field is invalid.");
  const normalizedEdits =
    editedFields === undefined
      ? undefined
      : (Object.fromEntries(
          fieldNames
            .filter((key) => editedFields[key] !== undefined)
            .map((key) => [key, editedFields[key]!.trim()]),
        ) as Partial<ScenePlanFields>);
  const store = new DraftStore(db);
  await store.project(projectId);
  const runs = db.collection<ProseRun>("story_prose_runs");
  const run = await runs.findOne({ _id: runId, projectId });
  const prior = run?.planSuggestionHistory?.find((item) => item.id === suggestionId);
  if (prior) {
    if (prior.outcome !== (action === "apply" ? "applied" : "dismissed"))
      throw Error("That plan suggestion was already decided.");
    if (editedSummary !== undefined && prior.appliedSummary !== editedSummary.trim())
      throw Error("That suggestion was already applied with a different summary.");
    if (
      normalizedEdits !== undefined &&
      Object.entries(normalizedEdits).some(
        ([key, value]) => prior.appliedFields?.[key as keyof ScenePlanFields] !== value,
      )
    )
      throw Error("That suggestion was already applied with different fields.");
    return;
  }
  const suggestion = run?.pendingPlanSuggestions?.find((item) => item.id === suggestionId);
  if (
    !run ||
    run.state !== "complete" ||
    run.adoption ||
    !suggestion ||
    (run.repair && ["queued", "verifying", "ready"].includes(run.repair.status))
  )
    throw Error("This plan suggestion is not available yet.");
  if (editedSummary !== undefined && !suggestion.suggestedSummary)
    throw Error("This suggestion does not include a summary change.");
  if (
    normalizedEdits &&
    Object.keys(normalizedEdits).some(
      (key) =>
        !suggestion.suggestedFields ||
        suggestion.suggestedFields[key as keyof ScenePlanFields] === undefined,
    )
  )
    throw Error("Only suggested plan fields can be edited here.");
  const appliedSummary = editedSummary?.trim() ?? suggestion.suggestedSummary;
  const appliedFields = suggestion.suggestedFields
    ? { ...suggestion.suggestedFields, ...normalizedEdits }
    : undefined;
  const remaining = run.pendingPlanSuggestions!.filter((item) => item.id !== suggestionId);
  const set: Document = { pendingPlanSuggestions: remaining, updatedAt: new Date().toISOString() };
  if (action === "apply") {
    const version = await store.getVersion(projectId, run.draftVersion);
    if (
      !version ||
      version.id !== run.draftId ||
      version.status !== "complete" ||
      !version.draft?.work
    )
      throw Error("The original story plan is unavailable.");
    const original = version.draft.work.scenes.find((item) => item.id === suggestion.sceneId);
    const existing = run.planAdjustments?.find((item) => item.sceneId === suggestion.sceneId);
    if (!original) throw Error("The scene is unavailable in the story plan.");
    const fields = {
      when: original.when,
      pov: original.pov,
      knowledge: original.knowledge,
      turn: original.turn,
      ...existing?.fields,
    };
    if (
      (existing?.summary ?? original.summary) !== suggestion.baseSummary ||
      JSON.stringify(fields) !== JSON.stringify(suggestion.baseFields)
    )
      throw Error(
        "The working scene plan changed. Dismiss this suggestion and make a new correction.",
      );
    set["planAdjustments"] = [
      ...(run.planAdjustments ?? []).filter((item) => item.sceneId !== suggestion.sceneId),
      {
        sceneId: suggestion.sceneId,
        summary: appliedSummary ?? suggestion.baseSummary,
        previousSummary: suggestion.baseSummary,
        fields: { ...existing?.fields, ...appliedFields },
        previousFields: suggestion.baseFields,
        ...(existing?.structure ? { structure: existing.structure } : {}),
        ...(existing?.previousStructure ? { previousStructure: existing.previousStructure } : {}),
        repairId: suggestion.id,
      },
    ];
    if (run.review) set["reviewBaseline"] = run.review;
    set["reviewRequired"] = true;
    set["state"] = "queued";
    set["availableAt"] = new Date();
    set["attempts"] = 0;
    set["error"] = null;
  }
  const selector: Document = {
    _id: runId,
    projectId,
    state: "complete",
    adoption: { $exists: false },
    pendingPlanSuggestions: run.pendingPlanSuggestions,
    ...(run.repair
      ? { "repair.id": run.repair.id, "repair.status": run.repair.status }
      : { repair: { $exists: false } }),
  };
  const update: Document = {
    $set: set,
    $push: {
      planSuggestionHistory: {
        $each: [
          {
            ...suggestion,
            outcome: action === "apply" ? "applied" : "dismissed",
            ...(action === "apply" && appliedSummary !== undefined ? { appliedSummary } : {}),
            ...(action === "apply" && appliedFields !== undefined ? { appliedFields } : {}),
          },
        ],
        $slice: -20,
      },
    },
  };
  if (action === "apply") update["$unset"] = { review: "" };
  const result = await db.collection("story_prose_runs").updateOne(selector, update);
  if (!result.modifiedCount) throw Error("The working manuscript changed. Refresh and try again.");
}
