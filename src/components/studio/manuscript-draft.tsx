import { useState, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import type {
  SceneStructure,
  SceneStructurePatch,
  RelatedPlanEdit,
} from "@/lib/manuscript-draft/plan-structure";
import { countWords } from "@/lib/prose";
import {
  groupProseFindings,
  possibleEarlierAssessments,
  correctionFindingSelection,
} from "@/lib/manuscript-draft/findings";
import {
  getProseRuns,
  startProse,
  retryProse,
  adoptProse,
  requestProseCorrection,
  decideProseCorrection,
  recheckProseCorrection,
  decideWorkingPlanSuggestion,
} from "@/lib/manuscript-draft.functions";

function concernSelectionKey(
  runId: string,
  finding: {
    sceneIds: string[];
    concern: string;
    suggestion: string;
    excerpt: string;
    citations?: Array<{ sceneId: string; excerpt: string }>;
  },
) {
  return JSON.stringify([
    runId,
    finding.sceneIds,
    finding.concern,
    finding.suggestion,
    finding.excerpt,
    finding.citations ?? [],
  ]);
}

type StructureDraft = {
  chronology: string;
  people: string;
  threads: string;
  awareness: SceneStructure["awareness"];
};
function changedStructure(draft: StructureDraft, original: SceneStructure): SceneStructurePatch {
  const values = {
    chronology: Number(draft.chronology),
    people: draft.people
      .split("\n")
      .map((name) => name.trim())
      .filter(Boolean),
    threads: draft.threads
      .split("\n")
      .map((name) => name.trim())
      .filter(Boolean),
    awareness: draft.awareness,
  };
  return Object.fromEntries(
    (Object.keys(values) as Array<keyof SceneStructure>)
      .filter((field) => JSON.stringify(values[field]) !== JSON.stringify(original[field]))
      .map((field) => [field, values[field]]),
  ) as SceneStructurePatch;
}

type RelatedDraft = { enabled: boolean; summary: string; structure?: StructureDraft };
type RelatedSnapshot = {
  sceneId: string;
  title: string;
  summary: string;
  structure?: SceneStructure;
};
function relatedChanges(
  repairId: string,
  snapshots: RelatedSnapshot[],
  drafts: Record<string, RelatedDraft>,
): RelatedPlanEdit[] {
  return snapshots.flatMap((snapshot) => {
    const draft = drafts[`${repairId}:${snapshot.sceneId}`];
    if (!draft?.enabled) return [];
    const summary = draft.summary.trim();
    const structure =
      draft.structure && snapshot.structure
        ? changedStructure(draft.structure, snapshot.structure)
        : undefined;
    if (summary === snapshot.summary && (!structure || !Object.keys(structure).length)) return [];
    return [
      {
        sceneId: snapshot.sceneId,
        ...(summary !== snapshot.summary ? { summary } : {}),
        ...(structure && Object.keys(structure).length ? { structure } : {}),
      },
    ];
  });
}

/** A separate, reviewable working manuscript; it never replaces saved pages. */
export function ManuscriptDraft({
  projectId,
  version,
  title,
}: {
  projectId: string;
  version: number;
  title: string;
}) {
  const client = useQueryClient(),
    get = useServerFn(getProseRuns),
    start = useServerFn(startProse),
    retry = useServerFn(retryProse),
    adopt = useServerFn(adoptProse),
    requestCorrection = useServerFn(requestProseCorrection),
    decideCorrection = useServerFn(decideProseCorrection),
    recheckCorrection = useServerFn(recheckProseCorrection),
    decidePlan = useServerFn(decideWorkingPlanSuggestion);
  const [instruction, setInstruction] = useState("");
  const [minimum, setMinimum] = useState("");
  const [maximum, setMaximum] = useState("");
  const [correctionDirections, setCorrectionDirections] = useState<Record<string, string>>({});
  const [directDirections, setDirectDirections] = useState<Record<string, string>>({});
  const [includeRelated, setIncludeRelated] = useState<Record<string, boolean>>({});
  const [selectedConcerns, setSelectedConcerns] = useState<Record<string, boolean>>({});
  const [planUpdates, setPlanUpdates] = useState<Record<string, boolean>>({});
  const [planSummaries, setPlanSummaries] = useState<Record<string, string>>({});
  const [pendingSummaries, setPendingSummaries] = useState<Record<string, string>>({});
  const [pendingFields, setPendingFields] = useState<Record<string, Record<string, string>>>({});
  const [planFields, setPlanFields] = useState<Record<string, Record<string, string>>>({});
  const [structures, setStructures] = useState<Record<string, StructureDraft>>({});
  const [relatedDrafts, setRelatedDrafts] = useState<Record<string, RelatedDraft>>({});
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<{
    requestId: string;
    instruction: string;
    version: number;
    lengthTarget?: { min: number; max: number };
  } | null>(null);
  const pendingCorrection = useRef<{
    id: string;
    findingIndex: number;
    sceneId: string;
    requestId: string;
    direction: string;
    relatedFindingIndices: number[];
  } | null>(null);
  const hasTarget = minimum !== "" || maximum !== "";
  const min = Number(minimum),
    max = Number(maximum);
  const validTarget =
    !hasTarget ||
    (minimum !== "" &&
      maximum !== "" &&
      Number.isInteger(min) &&
      Number.isInteger(max) &&
      min >= 50 &&
      max <= 2000 &&
      min <= max);
  const key = ["prose-runs", projectId];
  const runs = useQuery({
    queryKey: key,
    queryFn: () => get({ data: { projectId } }),
    refetchInterval: (query) =>
      query.state.data?.some((r) => r.state === "queued" || r.state === "running") ? 3000 : false,
  });
  const write = useMutation({
    mutationFn: async () => {
      const text = instruction.trim();
      if (!validTarget)
        throw Error(
          "Choose both limits between 50 and 2,000 words, with the minimum no greater than the maximum.",
        );
      const lengthTarget = hasTarget ? { min, max } : undefined;
      const request =
        pending.current?.instruction === text &&
        pending.current.version === version &&
        JSON.stringify(pending.current.lengthTarget ?? null) ===
          JSON.stringify(lengthTarget ?? null)
          ? pending.current
          : {
              requestId: crypto.randomUUID(),
              instruction: text,
              version,
              ...(lengthTarget ? { lengthTarget } : {}),
            };
      pending.current = request;
      await start({ data: { projectId, ...request } });
      pending.current = null;
    },
    onSuccess: () => setError(null),
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : "Could not start writing."),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  const resume = useMutation({
    mutationFn: (id: string) => retry({ data: { projectId, id } }),
    onSuccess: () => setError(null),
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : "Could not resume writing."),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  const accept = useMutation({
    mutationFn: (id: string) => adopt({ data: { projectId, id } }),
    onSuccess: () => {
      setError(null);
      void client.invalidateQueries({ queryKey: ["workspace", projectId] });
    },
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : "Could not add the working manuscript."),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  const propose = useMutation({
    mutationFn: async (target: {
      id: string;
      findingIndex: number;
      sceneId: string;
      direction: string;
      relatedFindingIndices: number[];
    }) => {
      const current = pendingCorrection.current;
      const request =
        current &&
        current.id === target.id &&
        current.findingIndex === target.findingIndex &&
        current.sceneId === target.sceneId &&
        current.direction === target.direction &&
        JSON.stringify(current.relatedFindingIndices) ===
          JSON.stringify(target.relatedFindingIndices)
          ? current
          : { ...target, requestId: crypto.randomUUID() };
      pendingCorrection.current = request;
      await requestCorrection({ data: { projectId, ...request } });
      pendingCorrection.current = null;
    },
    onSuccess: () => {
      setError(null);
      setIncludeRelated({});
      setSelectedConcerns({});
    },
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : "Could not propose a correction."),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  const decide = useMutation({
    mutationFn: (data: {
      id: string;
      repairId: string;
      action: "apply" | "dismiss";
      planSummary?: string;
      planFields?: { when?: string; pov?: string; knowledge?: string; turn?: string };
      planStructure?: SceneStructurePatch;
      relatedPlans?: RelatedPlanEdit[];
    }) => decideCorrection({ data: { projectId, ...data } }),
    onSuccess: () => setError(null),
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : "Could not update the correction."),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  const decidePlanSuggestion = useMutation({
    mutationFn: (data: {
      id: string;
      suggestionId: string;
      action: "apply" | "dismiss";
      editedSummary?: string;
      editedFields?: { when?: string; pov?: string; knowledge?: string; turn?: string };
    }) => decidePlan({ data: { projectId, ...data } }),
    onSuccess: () => setError(null),
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : "Could not update the working plan."),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  const recheck = useMutation({
    mutationFn: (data: { id: string; repairId: string }) =>
      recheckCorrection({ data: { projectId, ...data } }),
    onSuccess: () => setError(null),
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : "Could not recheck the correction."),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
  const relevant = runs.data?.filter((run) => run.draftVersion === version) ?? [];
  const active = relevant.some((run) => run.state === "queued" || run.state === "running");
  const download = (run: NonNullable<typeof runs.data>[number]) => {
    let last = "";
    const lines = [`# ${title}`, ""];
    for (const scene of run.scenes) {
      if (scene.unit !== last) {
        last = scene.unit;
        lines.push(`## ${last}`, "");
      }
      lines.push(`### ${scene.title}`, "", scene.text || "[Not written yet]", "");
    }
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "storymatic-working-manuscript.md";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section
      className="space-y-3 rounded-md border border-border p-4"
      aria-label="Working manuscript"
    >
      <h2 className="font-serif text-xl">Write a working manuscript</h2>
      <p className="text-sm text-muted-foreground">
        Storymatic writes the scenes in order from this story version. The prose is a working draft
        for you to review; it does not change your saved manuscript. Each scene and the final review
        use model requests and may incur charges. A worker and model access are required.
      </p>
      <label htmlFor="prose-instruction" className="text-sm">
        Writing direction (optional)
      </label>
      <Textarea
        id="prose-instruction"
        value={instruction}
        onChange={(event) => setInstruction(event.target.value)}
        placeholder="For example: close third person, restrained dialogue, about 800 words per scene."
        maxLength={4000}
      />
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Minimum words per scene (optional)
          <Input
            type="number"
            min={50}
            max={2000}
            value={minimum}
            onChange={(event) => setMinimum(event.target.value)}
          />
        </label>
        <label className="text-sm">
          Maximum words per scene (optional)
          <Input
            type="number"
            min={50}
            max={2000}
            value={maximum}
            onChange={(event) => setMaximum(event.target.value)}
          />
        </label>
      </div>
      {hasTarget && (
        <p className="text-xs text-muted-foreground">
          Out-of-range scenes get one additional model revision; the original is kept for
          comparison. An extra request may incur charges.
        </p>
      )}
      {hasTarget && !validTarget && (
        <p role="alert" className="text-sm text-destructive">
          Enter both limits between 50 and 2,000 words; the minimum cannot exceed the maximum.
        </p>
      )}
      <Button onClick={() => write.mutate()} disabled={write.isPending || active || !validTarget}>
        Write from version {version}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {runs.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load working manuscripts.
        </p>
      )}
      {relevant.map((run) => (
        <div key={run._id} className="space-y-2 border-t border-border pt-3 text-sm">
          <p role="status">
            {run.state === "complete"
              ? "Working manuscript ready"
              : run.state === "failed"
                ? "Writing paused"
                : run.repair?.status === "verifying"
                  ? "Checking the proposed correction"
                  : run.repair?.status === "queued"
                    ? "Preparing a proposed correction"
                    : run.nextIndex === run.scenes.length
                      ? "Reviewing the manuscript"
                      : "Writing in progress"}{" "}
            · {run.nextIndex} of {run.scenes.length} scenes · {run.model}
          </p>
          {run.error && <p role="alert">{run.error}</p>}
          {run.state === "failed" && (
            <Button
              variant="outline"
              size="sm"
              disabled={resume.isPending}
              onClick={() => resume.mutate(run._id)}
            >
              Resume writing or review
            </Button>
          )}
          {run.nextIndex > 0 && (
            <Button variant="outline" size="sm" onClick={() => download(run)}>
              Download working manuscript
            </Button>
          )}
          {run.review && (
            <div className="space-y-2 rounded border border-border p-3">
              <p className="font-medium">
                Manuscript review ·{" "}
                {run.review.coverage === "full prose" ? "full prose" : "recap excerpts only"} ·{" "}
                {run.review.sceneCount} scenes
              </p>
              <p className="text-muted-foreground">
                Model findings are suggestions to judge. A matching quotation does not prove a
                concern is correct.
              </p>
              {run.review.correctionNoteCheck &&
                run.review.correctionNoteCheck.status !== "not_applicable" && (
                  <div className="space-y-1 rounded border border-border p-2">
                    <p className="font-medium">
                      Correction-note review: {run.review.correctionNoteCheck.status}
                    </p>
                    <p>{run.review.correctionNoteCheck.explanation}</p>
                    <details>
                      <summary className="cursor-pointer">Correction notes reviewed</summary>
                      <p className="whitespace-pre-wrap">
                        {run.review.correctionNoteCheck.sourceNotes}
                      </p>
                    </details>
                    {run.review.correctionNoteCheck.concern && (
                      <p>{run.review.correctionNoteCheck.concern}</p>
                    )}
                    {run.review.correctionNoteCheck.citations.map((citation, index) => (
                      <p key={index}>
                        {citation.sceneId}: “{citation.excerpt}”
                      </p>
                    ))}
                    <p className="text-muted-foreground">
                      This is a model assessment; quotations do not prove its interpretation.
                    </p>
                  </div>
                )}
              {!!run.review.priorChecks?.length && (
                <details>
                  <summary className="cursor-pointer">
                    Checks of earlier concerns · {run.review.priorChecks.length}
                  </summary>
                  <p className="text-muted-foreground">
                    These are model judgments. Concerns with missing or insufficient evidence remain
                    uncertain.
                  </p>
                  <ul className="space-y-2">
                    {run.review.priorChecks.map((check, index) => (
                      <li key={index}>
                        <p>
                          <strong>{check.status}</strong> — {check.finding.concern}
                        </p>
                        <p>{check.explanation}</p>
                        {check.citations.map((citation, n) => (
                          <p key={n}>
                            {citation.sceneId}: “{citation.excerpt}”
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {!run.adoption && run.state === "complete" && run.review.findings.length > 0 && (
                <label className="block">
                  Direction for the next correction (optional)
                  <Textarea
                    value={correctionDirections[run._id] ?? ""}
                    maxLength={2000}
                    onChange={(event) =>
                      setCorrectionDirections((previous) => ({
                        ...previous,
                        [run._id]: event.target.value,
                      }))
                    }
                    placeholder="For example: keep the deadline, but establish a delay before noon."
                  />
                </label>
              )}
              {run.review.findings.length > 0 && (
                <p className="text-muted-foreground">
                  You can select additional concerns for one correction. Up to ten may be considered
                  together, and each must name the scene being corrected.
                </p>
              )}
              {run.review.findings.length === 0 && (
                <p>No concerns reported; this does not establish that the draft is error-free.</p>
              )}
              {groupProseFindings(run.review.findings).map((group) => (
                <div key={group[0]!.index} className="space-y-2">
                  {group.length > 1 && (
                    <div>
                      <p className="font-medium">Possibly related findings · {group.length}</p>
                      {group.length <= 10 ? (
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={!!includeRelated[`${run._id}:${group[0]!.index}`]}
                            onChange={(event) =>
                              setIncludeRelated({
                                ...includeRelated,
                                [`${run._id}:${group[0]!.index}`]: event.target.checked,
                              })
                            }
                          />
                          Consider these findings together in the next correction
                        </label>
                      ) : (
                        <p>
                          Consider up to ten findings at a time; each remains available
                          individually.
                        </p>
                      )}
                    </div>
                  )}
                  {group.map(({ finding, index: i }, position) => (
                    <details key={i} open={position === 0}>
                      <summary className="cursor-pointer">{finding.concern}</summary>
                      {finding.carriedForward && (
                        <p className="text-muted-foreground">
                          Earlier concern retained for review.
                        </p>
                      )}
                      {possibleEarlierAssessments(finding, run.review!.resolvedHistory ?? []).map(
                        (check, index) => (
                          <div key={index} className="my-2 rounded border border-border p-2">
                            <p className="font-medium">
                              Possibly related earlier assessment: {check.status}
                            </p>
                            <p>{check.finding.concern}</p>
                            <p>{check.explanation}</p>
                            <p className="text-muted-foreground">
                              An earlier model made this judgment. The text may have changed;
                              compare both concerns before deciding.
                            </p>
                            {check.citations.map((citation, n) => (
                              <p key={n}>
                                {citation.sceneId}: “{citation.excerpt}”
                              </p>
                            ))}
                          </div>
                        ),
                      )}
                      {!run.adoption && run.state === "complete" && (
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={!!selectedConcerns[concernSelectionKey(run._id, finding)]}
                            onChange={(event) =>
                              setSelectedConcerns({
                                ...selectedConcerns,
                                [concernSelectionKey(run._id, finding)]: event.target.checked,
                              })
                            }
                          />
                          Include this concern in the next correction
                        </label>
                      )}
                      <p>{finding.suggestion}</p>
                      <p className="text-muted-foreground">
                        {finding.sceneIds.join(", ") || "Whole manuscript"}
                        {finding.excerpt ? ` · “${finding.excerpt}”` : ""} ·{" "}
                        {finding.quoteVerified
                          ? finding.citations
                            ? "evidence found for each cited scene"
                            : "quotation found in reviewed text"
                          : "evidence not verified for every cited scene"}
                      </p>
                      {finding.citations?.map((citation, index) => (
                        <p key={index} className="text-muted-foreground">
                          {citation.sceneId}: “{citation.excerpt}”
                        </p>
                      ))}
                      {!run.adoption &&
                        run.state === "complete" &&
                        finding.sceneIds
                          .filter((sceneId) =>
                            run.scenes.some((scene) => scene.sceneId === sceneId),
                          )
                          .map((sceneId) => {
                            const manuallySelected = run.review!.findings.flatMap((item, index) =>
                              selectedConcerns[concernSelectionKey(run._id, item)] ? [index] : [],
                            );
                            const grouped =
                              includeRelated[`${run._id}:${group[0]!.index}`] && group.length <= 10
                                ? group.map((item) => item.index)
                                : [];
                            const selection = correctionFindingSelection(
                              run.review!.findings,
                              i,
                              sceneId,
                              [...manuallySelected, ...grouped],
                            );
                            const relatedFindingIndices = selection.relatedIndices;
                            const incompatible = !selection.valid;
                            return (
                              <span key={sceneId}>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={
                                    propose.isPending ||
                                    run.repair?.status === "ready" ||
                                    incompatible
                                  }
                                  title={
                                    incompatible
                                      ? "Selected concerns must all name this scene; at most ten concerns and twenty scenes may be included."
                                      : undefined
                                  }
                                  onClick={() =>
                                    propose.mutate({
                                      id: run._id,
                                      findingIndex: i,
                                      sceneId,
                                      direction: (correctionDirections[run._id] ?? "").trim(),
                                      relatedFindingIndices,
                                    })
                                  }
                                >
                                  Propose a correction for {sceneId}
                                </Button>
                                {incompatible && (
                                  <span className="text-muted-foreground">
                                    {" "}
                                    Selected concerns cannot all be corrected in {sceneId}; adjust
                                    the selection or choose another scene.{" "}
                                  </span>
                                )}
                              </span>
                            );
                          })}
                    </details>
                  ))}
                </div>
              ))}
            </div>
          )}
          {!!run.pendingPlanSuggestions?.length && (
            <div className="space-y-2 rounded border border-border p-3">
              <p className="font-medium">Working-plan suggestions awaiting your decision</p>
              <p className="text-muted-foreground">
                These model suggestions were not applied with the scene correction. Applying one
                updates only the working plan and starts another review.
              </p>
              {run.pendingPlanSuggestions.map((suggestion) => (
                <div key={suggestion.id} className="space-y-1 rounded border border-border p-2">
                  <p className="font-medium">Scene {suggestion.sceneId}</p>
                  {suggestion.checkStatus && <p>Correction check: {suggestion.checkStatus}</p>}
                  {suggestion.checkConcerns?.map((concern, index) => (
                    <p key={index}>{concern}</p>
                  ))}
                  {suggestion.notes && <p className="whitespace-pre-wrap">{suggestion.notes}</p>}
                  {suggestion.suggestedSummary && (
                    <>
                      <p>Current summary: {suggestion.baseSummary}</p>
                      <label className="block">
                        Suggested summary (editable)
                        <Textarea
                          maxLength={4000}
                          value={pendingSummaries[suggestion.id] ?? suggestion.suggestedSummary}
                          onChange={(event) =>
                            setPendingSummaries({
                              ...pendingSummaries,
                              [suggestion.id]: event.target.value,
                            })
                          }
                        />
                      </label>
                    </>
                  )}
                  {Object.entries(suggestion.suggestedFields ?? {}).map(([field, value]) => (
                    <label key={field} className="block">
                      {field} · current:{" "}
                      {suggestion.baseFields[field as keyof typeof suggestion.baseFields]}
                      <Textarea
                        maxLength={field === "pov" ? 120 : field === "knowledge" ? 1500 : 1200}
                        value={pendingFields[suggestion.id]?.[field] ?? value}
                        onChange={(event) =>
                          setPendingFields({
                            ...pendingFields,
                            [suggestion.id]: {
                              ...pendingFields[suggestion.id],
                              [field]: event.target.value,
                            },
                          })
                        }
                      />
                    </label>
                  ))}
                  <Button
                    size="sm"
                    disabled={
                      decidePlanSuggestion.isPending ||
                      run.state !== "complete" ||
                      !!run.adoption ||
                      run.repair?.status === "ready" ||
                      (pendingSummaries[suggestion.id] !== undefined &&
                        !pendingSummaries[suggestion.id]!.trim()) ||
                      Object.values(pendingFields[suggestion.id] ?? {}).some(
                        (value) => !value.trim(),
                      )
                    }
                    onClick={() =>
                      decidePlanSuggestion.mutate({
                        id: run._id,
                        suggestionId: suggestion.id,
                        action: "apply",
                        ...(pendingSummaries[suggestion.id] !== undefined
                          ? { editedSummary: pendingSummaries[suggestion.id] }
                          : {}),
                        ...(pendingFields[suggestion.id] !== undefined
                          ? { editedFields: pendingFields[suggestion.id] }
                          : {}),
                      })
                    }
                  >
                    Apply to working plan
                  </Button>{" "}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      decidePlanSuggestion.isPending ||
                      run.state !== "complete" ||
                      !!run.adoption ||
                      run.repair?.status === "ready"
                    }
                    onClick={() =>
                      decidePlanSuggestion.mutate({
                        id: run._id,
                        suggestionId: suggestion.id,
                        action: "dismiss",
                      })
                    }
                  >
                    Dismiss suggestion
                  </Button>
                </div>
              ))}
            </div>
          )}
          {!!run.planAdjustments?.length && (
            <details className="rounded border border-border p-3">
              <summary className="cursor-pointer">Working scene plan adjustments</summary>
              {run.planAdjustments.map((item) => (
                <div key={item.sceneId} className="mt-2">
                  <p className="font-medium">{item.sceneId}</p>
                  <p className="whitespace-pre-wrap">{item.summary}</p>
                  {Object.entries(item.structure ?? {}).map(([field, value]) => (
                    <p key={field} className="whitespace-pre-wrap">
                      {field}:{" "}
                      {Array.isArray(value)
                        ? value
                            .map((entry) =>
                              typeof entry === "string"
                                ? entry
                                : `${entry.who} · ${entry.secret} · ${entry.state}: ${entry.evidence}`,
                            )
                            .join("; ")
                        : value}
                    </p>
                  ))}
                  {Object.entries(item.fields ?? {}).map(([field, value]) => (
                    <p key={field} className="whitespace-pre-wrap">
                      {field}: {value}
                    </p>
                  ))}
                </div>
              ))}
              <p className="text-muted-foreground">
                These apply only to this working manuscript; the original story version is
                unchanged.
              </p>
            </details>
          )}
          {run.repair?.status === "ready" && run.repair.candidate && (
            <div className="space-y-2 rounded border border-border p-3">
              <p className="font-medium">
                Proposed correction · {run.repair.sceneId}
                {run.repair.source === "author" ? " · your request" : ""}
              </p>
              {run.repair.candidate.needsDecision && (
                <p role="status">Storymatic indicates that an author decision is still needed.</p>
              )}
              {run.repair.candidate.notes && <p>{run.repair.candidate.notes}</p>}
              {!!run.repair.relatedFindings?.length && (
                <details>
                  <summary className="cursor-pointer">
                    Additional concerns considered · {run.repair.relatedFindings.length}
                  </summary>
                  {run.repair.relatedFindings.map(({ index, finding }) => (
                    <div key={index} className="my-2">
                      <p>{finding.concern}</p>
                      <p>{finding.suggestion}</p>
                      {finding.citations?.map((citation, n) => (
                        <p key={n}>
                          {citation.sceneId}: “{citation.excerpt}”
                        </p>
                      ))}
                    </div>
                  ))}
                </details>
              )}
              {run.repair.verification ? (
                <div className="space-y-1 rounded border border-border p-2">
                  <p className="font-medium">
                    Correction check: {run.repair.verification.status} ·{" "}
                    {run.repair.verification.coverage}
                  </p>
                  <p>{run.repair.verification.explanation}</p>
                  {run.repair.verification.concerns.map((concern, index) => (
                    <p key={index}>{concern}</p>
                  ))}
                  {!!run.repair.verification.concernChecks?.length && (
                    <details>
                      <summary className="cursor-pointer">Checks of selected concerns</summary>
                      {run.repair.verification.concernChecks.map((check, index) => (
                        <div key={index} className="my-2">
                          <p>
                            Concern {check.index + 1}: {check.status} ·{" "}
                            {check.quoteVerified ? "cited text found" : "evidence incomplete"}
                          </p>
                          <p>{check.explanation}</p>
                          {check.citations.map((citation, n) => (
                            <p key={n}>
                              {citation.sceneId}: “{citation.excerpt}”
                            </p>
                          ))}
                        </div>
                      ))}
                    </details>
                  )}
                  {run.repair.verification.citations.map((citation, index) => (
                    <p key={index} className="text-muted-foreground">
                      {citation.sceneId}: “{citation.excerpt}”
                    </p>
                  ))}
                  <p className="text-muted-foreground">
                    {run.repair.verification.quoteVerified
                      ? "Matching excerpts were found in every named scene."
                      : "Evidence was not verified for every named scene."}{" "}
                    This is a model assessment, not proof.
                  </p>
                </div>
              ) : (
                <p className="text-muted-foreground">
                  No separate correction check was recorded for this older proposal.
                </p>
              )}
              {!run.repair.candidate.needsDecision && (
                <div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={recheck.isPending || decide.isPending}
                    onClick={() => recheck.mutate({ id: run._id, repairId: run.repair!.id })}
                  >
                    Check this proposal again
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    Uses another model request.
                  </span>
                </div>
              )}
              <p className="text-muted-foreground">
                Compare before accepting. Using this suggestion changes only the working draft and
                triggers another review. The 20 most recent correction records are kept.
              </p>
              {run.lengthTarget &&
                (countWords(run.repair.candidate.text) < run.lengthTarget.min ||
                  countWords(run.repair.candidate.text) > run.lengthTarget.max) && (
                  <p role="status">
                    This proposal is outside the requested {run.lengthTarget.min}–
                    {run.lengthTarget.max}-word range.
                  </p>
                )}
              <details>
                <summary className="cursor-pointer">Current scene</summary>
                <p className="whitespace-pre-wrap">{run.repair.originalText}</p>
              </details>
              <details open>
                <summary className="cursor-pointer">
                  Proposed scene · {countWords(run.repair.candidate.text)} words
                </summary>
                <p className="whitespace-pre-wrap">{run.repair.candidate.text}</p>
              </details>
              {run.repair.originalPlanSummary !== undefined && (
                <div className="space-y-2 rounded border border-border p-2">
                  <p className="font-medium">Working scene plan</p>
                  <p className="whitespace-pre-wrap">Current: {run.repair.originalPlanSummary}</p>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!!planUpdates[run.repair.id]}
                      onChange={(event) =>
                        setPlanUpdates({ ...planUpdates, [run.repair!.id]: event.target.checked })
                      }
                    />
                    Update this working scene plan when accepting the correction
                  </label>
                  {planUpdates[run.repair.id] && (
                    <Textarea
                      aria-label="Updated working scene plan"
                      maxLength={4000}
                      value={
                        planSummaries[run.repair.id] ??
                        (run.repair.candidate.planSummary || run.repair.originalPlanSummary)
                      }
                      onChange={(event) =>
                        setPlanSummaries({ ...planSummaries, [run.repair!.id]: event.target.value })
                      }
                    />
                  )}
                  {planUpdates[run.repair.id] &&
                    run.repair.originalPlanFields &&
                    (["when", "pov", "knowledge", "turn"] as const).map((field) => (
                      <label key={field} className="block space-y-1">
                        <span className="font-medium">
                          {field === "when"
                            ? "Timing"
                            : field === "pov"
                              ? "Viewpoint"
                              : field === "knowledge"
                                ? "Knowledge"
                                : "Turning point"}
                        </span>
                        <Textarea
                          maxLength={field === "pov" ? 120 : field === "knowledge" ? 1500 : 1200}
                          value={
                            planFields[run.repair!.id]?.[field] ??
                            (run.repair!.candidate!.planFields?.[field] ||
                              run.repair!.originalPlanFields![field])
                          }
                          onChange={(event) =>
                            setPlanFields({
                              ...planFields,
                              [run.repair!.id]: {
                                ...planFields[run.repair!.id],
                                [field]: event.target.value,
                              },
                            })
                          }
                        />
                      </label>
                    ))}
                  {planUpdates[run.repair.id] &&
                    run.repair.originalPlanStructure &&
                    (() => {
                      const repairId = run.repair!.id;
                      const original = run.repair!.originalPlanStructure!;
                      const current = structures[repairId] ?? {
                        chronology: String(original.chronology),
                        people: original.people.join("\n"),
                        threads: original.threads.join("\n"),
                        awareness: original.awareness,
                      };
                      const update = (patch: Partial<typeof current>) =>
                        setStructures((previous) => ({
                          ...previous,
                          [repairId]: { ...current, ...patch },
                        }));
                      return (
                        <details className="space-y-2 rounded border border-border p-2">
                          <summary className="cursor-pointer font-medium">Scene structure</summary>
                          <p className="text-muted-foreground">
                            Use names already in the story plan. Awareness uses character and secret
                            IDs; use audience for the reader.
                          </p>
                          {run.repair?.planReferences && (
                            <details>
                              <summary className="cursor-pointer">
                                Available story references
                              </summary>
                              <p>
                                Characters:{" "}
                                {run.repair.planReferences.people
                                  .map((item) => `${item.title} (${item.ref})`)
                                  .join(", ") || "None"}
                              </p>
                              <p>
                                Plot threads:{" "}
                                {run.repair.planReferences.threads
                                  .map((item) => item.title)
                                  .join(", ") || "None"}
                              </p>
                              <p>
                                Secrets:{" "}
                                {run.repair.planReferences.secrets
                                  .map((item) => `${item.title} (${item.ref})`)
                                  .join(", ") || "None"}
                              </p>
                            </details>
                          )}
                          <label className="block">
                            Chronology{" "}
                            <Input
                              type="number"
                              min="1"
                              max="1000000"
                              value={current.chronology}
                              onChange={(event) => update({ chronology: event.target.value })}
                            />
                          </label>
                          <label className="block">
                            Participants, one name per line{" "}
                            <Textarea
                              value={current.people}
                              onChange={(event) => update({ people: event.target.value })}
                            />
                          </label>
                          <label className="block">
                            Plot threads, one name per line{" "}
                            <Textarea
                              value={current.threads}
                              onChange={(event) => update({ threads: event.target.value })}
                            />
                          </label>
                          <p className="font-medium">Awareness changes</p>
                          {current.awareness.map((entry, index) => (
                            <div key={index} className="space-y-1 rounded border border-border p-2">
                              <label className="block">
                                Observer ID{" "}
                                <Input
                                  value={entry.who}
                                  onChange={(event) =>
                                    update({
                                      awareness: current.awareness.map((item, n) =>
                                        n === index ? { ...item, who: event.target.value } : item,
                                      ),
                                    })
                                  }
                                />
                              </label>
                              <label className="block">
                                Secret ID{" "}
                                <Input
                                  value={entry.secret}
                                  onChange={(event) =>
                                    update({
                                      awareness: current.awareness.map((item, n) =>
                                        n === index
                                          ? { ...item, secret: event.target.value }
                                          : item,
                                      ),
                                    })
                                  }
                                />
                              </label>
                              <label className="block">
                                State{" "}
                                <select
                                  value={entry.state}
                                  onChange={(event) =>
                                    update({
                                      awareness: current.awareness.map((item, n) =>
                                        n === index
                                          ? {
                                              ...item,
                                              state: event.target.value as typeof entry.state,
                                            }
                                          : item,
                                      ),
                                    })
                                  }
                                >
                                  <option value="suspects">Suspects</option>
                                  <option value="misled">Misled</option>
                                  <option value="knows">Knows</option>
                                  <option value="disinforms">Disinforms</option>
                                </select>
                              </label>
                              <label className="block">
                                What establishes this{" "}
                                <Textarea
                                  value={entry.evidence}
                                  onChange={(event) =>
                                    update({
                                      awareness: current.awareness.map((item, n) =>
                                        n === index
                                          ? { ...item, evidence: event.target.value }
                                          : item,
                                      ),
                                    })
                                  }
                                />
                              </label>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  update({
                                    awareness: current.awareness.filter((_, n) => n !== index),
                                  })
                                }
                              >
                                Remove awareness change
                              </Button>
                            </div>
                          ))}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              update({
                                awareness: [
                                  ...current.awareness,
                                  { who: "", secret: "", state: "suspects", evidence: "" },
                                ],
                              })
                            }
                          >
                            Add awareness change
                          </Button>
                        </details>
                      );
                    })()}
                  <p className="text-muted-foreground">
                    These changes affect later checks for this working manuscript. The original
                    story version remains unchanged. Scene order and related story entries do not
                    change automatically. Structural checks validate references and disclosure
                    rules; the next manuscript review checks the accepted changes in context.
                  </p>
                </div>
              )}
              {!!run.repair.relatedPlanSnapshots?.length && (
                <details className="space-y-2 rounded border border-border p-2">
                  <summary className="cursor-pointer font-medium">Related scene plans</summary>
                  <p className="text-muted-foreground">
                    Choose any related plans to update with this correction. Their prose does not
                    change; the next review will check it against the plans. Chronology does not
                    move scenes.
                  </p>
                  {run.repair.planReferences && (
                    <details>
                      <summary className="cursor-pointer">Available names</summary>
                      <p>
                        Characters:{" "}
                        {run.repair.planReferences.people.map((item) => item.title).join(", ") ||
                          "None"}
                      </p>
                      <p>
                        Plot threads:{" "}
                        {run.repair.planReferences.threads.map((item) => item.title).join(", ") ||
                          "None"}
                      </p>
                    </details>
                  )}
                  {run.repair.relatedPlansTruncated && (
                    <p role="status">
                      Only the first ten related scene plans are shown. Review the others
                      separately.
                    </p>
                  )}
                  {run.repair.relatedPlanSnapshots.map((snapshot) => {
                    const key = `${run.repair!.id}:${snapshot.sceneId}`;
                    const current = relatedDrafts[key] ?? {
                      enabled: false,
                      summary: snapshot.summary,
                      ...(snapshot.structure
                        ? {
                            structure: {
                              chronology: String(snapshot.structure.chronology),
                              people: snapshot.structure.people.join("\n"),
                              threads: snapshot.structure.threads.join("\n"),
                              awareness: snapshot.structure.awareness,
                            },
                          }
                        : {}),
                    };
                    const update = (patch: Partial<RelatedDraft>) =>
                      setRelatedDrafts((previous) => ({
                        ...previous,
                        [key]: { ...current, ...patch },
                      }));
                    return (
                      <div
                        key={snapshot.sceneId}
                        className="space-y-1 rounded border border-border p-2"
                      >
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={current.enabled}
                            onChange={(event) => update({ enabled: event.target.checked })}
                          />
                          Update {snapshot.title} ({snapshot.sceneId})
                        </label>
                        {current.enabled && (
                          <>
                            <label className="block">
                              Scene summary{" "}
                              <Textarea
                                value={current.summary}
                                maxLength={4000}
                                onChange={(event) => update({ summary: event.target.value })}
                              />
                            </label>
                            {current.structure && (
                              <>
                                <label className="block">
                                  Chronology{" "}
                                  <Input
                                    type="number"
                                    min="1"
                                    max="1000000"
                                    value={current.structure.chronology}
                                    onChange={(event) =>
                                      update({
                                        structure: {
                                          ...current.structure!,
                                          chronology: event.target.value,
                                        },
                                      })
                                    }
                                  />
                                </label>
                                <label className="block">
                                  Participants, one name per line{" "}
                                  <Textarea
                                    value={current.structure.people}
                                    onChange={(event) =>
                                      update({
                                        structure: {
                                          ...current.structure!,
                                          people: event.target.value,
                                        },
                                      })
                                    }
                                  />
                                </label>
                                <label className="block">
                                  Plot threads, one name per line{" "}
                                  <Textarea
                                    value={current.structure.threads}
                                    onChange={(event) =>
                                      update({
                                        structure: {
                                          ...current.structure!,
                                          threads: event.target.value,
                                        },
                                      })
                                    }
                                  />
                                </label>
                                <p className="text-muted-foreground">
                                  Existing awareness records are preserved.
                                </p>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </details>
              )}
              <Button
                size="sm"
                disabled={
                  decide.isPending ||
                  (!!planUpdates[run.repair.id] &&
                    !(
                      planSummaries[run.repair.id] ??
                      (run.repair.candidate.planSummary || run.repair.originalPlanSummary || "")
                    ).trim()) ||
                  (!!planUpdates[run.repair.id] &&
                    Object.values(planFields[run.repair.id] ?? {}).some((value) => !value.trim()))
                }
                onClick={() =>
                  decide.mutate({
                    id: run._id,
                    repairId: run.repair!.id,
                    action: "apply",
                    relatedPlans: relatedChanges(
                      run.repair!.id,
                      run.repair!.relatedPlanSnapshots ?? [],
                      relatedDrafts,
                    ),
                    ...(planUpdates[run.repair!.id]
                      ? {
                          planSummary:
                            planSummaries[run.repair!.id] ??
                            (run.repair!.candidate!.planSummary || run.repair!.originalPlanSummary),
                          ...(structures[run.repair!.id] && run.repair!.originalPlanStructure
                            ? {
                                planStructure: changedStructure(
                                  structures[run.repair!.id]!,
                                  run.repair!.originalPlanStructure,
                                ),
                              }
                            : {}),
                          ...(run.repair!.originalPlanFields
                            ? {
                                planFields: Object.fromEntries(
                                  (["when", "pov", "knowledge", "turn"] as const)
                                    .map(
                                      (field) =>
                                        [
                                          field,
                                          planFields[run.repair!.id]?.[field] ??
                                            (run.repair!.candidate!.planFields?.[field] ||
                                              run.repair!.originalPlanFields![field]),
                                        ] as const,
                                    )
                                    .filter(
                                      ([field, value]) =>
                                        value.trim() !== run.repair!.originalPlanFields![field],
                                    ),
                                ),
                              }
                            : {}),
                        }
                      : {}),
                  })
                }
              >
                Use this correction
              </Button>{" "}
              <Button
                size="sm"
                variant="outline"
                disabled={decide.isPending}
                onClick={() =>
                  decide.mutate({ id: run._id, repairId: run.repair!.id, action: "dismiss" })
                }
              >
                Keep current scene
              </Button>
            </div>
          )}
          {run.repair?.status === "applied" && run.repair.priorReview && (
            <details>
              <summary className="cursor-pointer">Findings before this correction</summary>
              <ul className="list-disc pl-5">
                {run.repair.priorReview.findings.map((item, index) => (
                  <li key={index}>{item.concern}</li>
                ))}
              </ul>
              <details>
                <summary className="cursor-pointer">Scene before the correction</summary>
                <p className="whitespace-pre-wrap">{run.repair.originalText}</p>
              </details>
            </details>
          )}
          {run.state === "complete" && (
            <div className="space-y-2">
              {run.adoption?.status === "adopted" ? (
                <p>Added to Manuscript as new chapters.</p>
              ) : (
                <>
                  <p className="text-muted-foreground">
                    This adds new chapters after your existing chapters. It will not replace your
                    existing scenes.
                  </p>
                  {!!run.pendingPlanSuggestions?.length && (
                    <p role="status">
                      Working-plan suggestions are still awaiting a decision. Review them before
                      adding the draft if you want to apply them; the plan cannot be changed through
                      this working run afterward.
                    </p>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={accept.isPending || run.repair?.status === "ready"}
                    onClick={() => accept.mutate(run._id)}
                  >
                    {run.adoption?.status === "adopting"
                      ? "Finish adding to Manuscript"
                      : "Add working draft to Manuscript"}
                  </Button>
                </>
              )}
            </div>
          )}
          {run.scenes
            .filter((scene) => scene.text)
            .map((scene) => (
              <details key={scene.sceneId}>
                <summary className="cursor-pointer">
                  {scene.unit} · {scene.title} · {countWords(scene.text)} words
                </summary>
                {scene.lengthCheck && (
                  <p className="text-xs text-muted-foreground">
                    {scene.lengthCheck.withinRange
                      ? "Within the requested length."
                      : scene.lengthCheck.status === "failed"
                        ? "Length revision did not finish; the original is kept."
                        : "Outside the requested length after one revision."}
                  </p>
                )}
                <p className="mt-2 whitespace-pre-wrap leading-relaxed">{scene.text}</p>
                {!run.adoption && run.state === "complete" && (
                  <div className="space-y-2 rounded border border-border p-2">
                    <label className="block">
                      Request a change to this scene{" "}
                      <Textarea
                        maxLength={2000}
                        value={directDirections[`${run._id}:${scene.sceneId}`] ?? ""}
                        onChange={(event) =>
                          setDirectDirections({
                            ...directDirections,
                            [`${run._id}:${scene.sceneId}`]: event.target.value,
                          })
                        }
                        placeholder="Describe the change you want."
                      />
                    </label>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        propose.isPending ||
                        run.repair?.status === "ready" ||
                        !(directDirections[`${run._id}:${scene.sceneId}`] ?? "").trim()
                      }
                      onClick={() =>
                        propose.mutate({
                          id: run._id,
                          findingIndex: -1,
                          sceneId: scene.sceneId,
                          direction: (directDirections[`${run._id}:${scene.sceneId}`] ?? "").trim(),
                          relatedFindingIndices: [],
                        })
                      }
                    >
                      Propose my requested change
                    </Button>
                  </div>
                )}
                {scene.initial && (
                  <details>
                    <summary className="cursor-pointer">
                      Original before length revision · {countWords(scene.initial.text)} words
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap leading-relaxed">{scene.initial.text}</p>
                  </details>
                )}
              </details>
            ))}
        </div>
      ))}
    </section>
  );
}
