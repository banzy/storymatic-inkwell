import { useState, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { countWords } from "@/lib/prose";
import { getProseRuns, startProse, retryProse, adoptProse } from "@/lib/manuscript-draft.functions";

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
    adopt = useServerFn(adoptProse);
  const [instruction, setInstruction] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<{ requestId: string; instruction: string; version: number } | null>(null);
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
      const request =
        pending.current?.instruction === text && pending.current.version === version
          ? pending.current
          : { requestId: crypto.randomUUID(), instruction: text, version };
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
      <Button onClick={() => write.mutate()} disabled={write.isPending || active}>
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
              {run.review.findings.length === 0 && (
                <p>No concerns reported; this does not establish that the draft is error-free.</p>
              )}
              {run.review.findings.map((finding, i) => (
                <div key={i}>
                  <p>{finding.concern}</p>
                  <p>{finding.suggestion}</p>
                  <p className="text-muted-foreground">
                    {finding.sceneIds.join(", ") || "Whole manuscript"}
                    {finding.excerpt ? ` · “${finding.excerpt}”` : ""} ·{" "}
                    {finding.quoteVerified
                      ? "quotation found in reviewed text"
                      : "quotation not verified"}
                  </p>
                </div>
              ))}
            </div>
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
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={accept.isPending}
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
                <p className="mt-2 whitespace-pre-wrap leading-relaxed">{scene.text}</p>
              </details>
            ))}
        </div>
      ))}
    </section>
  );
}
