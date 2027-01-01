import { WorkReading } from "./work-reading";
import { ManuscriptDraft } from "./manuscript-draft";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { impactLabels, type ChangeProposal } from "@/lib/draft/change";
import { unitBrief } from "@/lib/draft/brief";
import { diffDrafts, type DraftChange } from "@/lib/draft/diff";
import { groupRelatedFindings, type FindingGroup } from "@/lib/draft/findings";
import { Textarea } from "@/components/ui/textarea";
import {
  addStoryTalk,
  applyStoryChange,
  buildStoryDraft,
  discardStoryChange,
  learnFromWrittenScenes,
  proposeStoryChange,
  getStoryDraftOverview,
  getStoryDraftVersion,
  restoreStoryDraftVersion,
} from "@/lib/draft.functions";
import {
  BUILD_TIMEOUT_MS,
  allElements,
  formatLabels,
  originLabels,
  origins,
  resolution,
  storyFormats,
  type DraftVersion,
  type Origin,
  type StoryDraft,
  type StoryFormat,
} from "@/lib/draft/model";

type VersionSummary = Omit<DraftVersion, "draft">;

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const isBuilding = (version: VersionSummary | undefined, now: number) =>
  version?.status === "building" &&
  now - Date.parse(version.lastOutputAt ?? version.stageStartedAt ?? version.createdAt) <
    BUILD_TIMEOUT_MS;

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function useDraftOverview(projectId: string) {
  const fetchOverview = useServerFn(getStoryDraftOverview);
  return useQuery({
    queryKey: ["story-draft", projectId],
    queryFn: () => fetchOverview({ data: { projectId } }),
    refetchInterval: (query) =>
      query.state.data?.versions[0]?.status === "building" ? 3000 : false,
  });
}

function elapsed(from: string, now: number) {
  const seconds = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Develop: the author tells the story; Storymatic builds the whole draft from it. */
export function StoryDevelop({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const overview = useDraftOverview(projectId);
  const save = useServerFn(addStoryTalk);
  const build = useServerFn(buildStoryDraft);
  const [text, setText] = useState("");
  const [mixed, setMixed] = useState(false);
  const [format, setFormat] = useState<StoryFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<{ id: string; text: string } | null>(null);
  const latest = overview.data?.versions[0];
  const latestComplete = overview.data?.versions.find((version) => version.status === "complete");
  const now = useNow(latest?.status === "building");
  const building = isBuilding(latest, now);
  const workerMissing = building && !overview.data?.workers?.includes(latest?.model ?? "");
  const chosenFormat = format ?? latest?.format ?? "novel";
  const talk = overview.data?.talk ?? [];
  const excludedSources = new Set(overview.data?.excludedSourceIds ?? []);
  const totalWords = talk.reduce((sum, entry) => sum + wordCount(entry.text), 0);

  const run = useMutation({
    mutationFn: async (andBuild: boolean) => {
      const trimmed = text.trim();
      if (trimmed) {
        const request =
          pending.current?.text === trimmed
            ? pending.current
            : { id: crypto.randomUUID(), text: trimmed };
        pending.current = request;
        await save({ data: { projectId, ...request, attribution: mixed ? "mixed" : "author" } });
        pending.current = null;
        setText((current) => (current.trim() === trimmed ? "" : current));
      }
      if (andBuild) await build({ data: { projectId, format: chosenFormat } });
    },
    onSuccess: () => setError(null),
    onError: (reason) =>
      setError(
        reason instanceof Error ? reason.message : "That didn't finish. Your words are kept here.",
      ),
    onSettled: () => void client.invalidateQueries({ queryKey: ["story-draft", projectId] }),
  });
  const busy = run.isPending || building;
  const nextVersion = (latestComplete?.version ?? 0) + 1;

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase text-muted-foreground">Develop</p>
        <h1 className="mt-2 font-serif text-4xl">Tell me your story.</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Talk for as long as you like: the plot, the people, a scene you can see, an ending you
          haven't settled. Storymatic builds the whole story as a first draft and invents what you
          haven't said yet. Everything stays marked, so you can see what came from you.
        </p>
      </div>

      {workerMissing && (
        <p role="status" className="rounded border border-amber-500 p-3 text-sm">
          No active worker is reporting the model for this build. Start the StoryMatic worker with
          the same model configuration.
        </p>
      )}
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          run.mutate(true);
        }}
      >
        <label className="block text-sm">
          <input
            type="checkbox"
            checked={mixed}
            onChange={(event) => setMixed(event.target.checked)}
            disabled={busy}
          />{" "}
          This text includes other speakers or editorial suggestions
        </label>
        {mixed && (
          <p className="text-sm text-muted-foreground">
            Label speaker turns with [author | Name], [editor | Name] or [unknown | Name] on
            separate lines. These are your explicit attributions. Unlabelled passages remain
            unidentified.
          </p>
        )}
        <label htmlFor="story-talk" className="sr-only">
          Your story, in your words
        </label>
        <Textarea
          id="story-talk"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              if (!busy) run.mutate(true);
            }
          }}
          disabled={run.isPending}
          maxLength={600000}
          className="min-h-56 font-serif text-lg leading-relaxed"
          placeholder={
            talk.length
              ? "Tell me more, or change anything: a motive, a character, the ending…"
              : "It's about… / There's a woman who… / I know how it ends, but…"
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <fieldset className="flex items-center gap-1" disabled={busy}>
            <legend className="sr-only">Format</legend>
            {storyFormats.map((value) => (
              <label
                key={value}
                className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary ${chosenFormat === value ? "border-primary bg-accent text-accent-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
              >
                <input
                  type="radio"
                  name="story-format"
                  value={value}
                  checked={chosenFormat === value}
                  onChange={() => setFormat(value)}
                  className="sr-only"
                />
                {formatLabels[value]}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={busy || !text.trim()}
              onClick={() => run.mutate(false)}
            >
              Save without building
            </Button>
            <Button type="submit" disabled={busy || (!text.trim() && talk.length === 0)}>
              {run.isPending
                ? "Saving…"
                : latestComplete
                  ? `Build version ${nextVersion}`
                  : "Build the complete draft"}
            </Button>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>

      <BuildStatus
        projectId={projectId}
        latest={latest}
        now={now}
        onRetry={() => run.mutate(true)}
        retryDisabled={busy}
      />

      {talk.length > 0 && (
        <details className="border-t border-border pt-6">
          <summary className="cursor-pointer text-sm font-medium">
            What you've told Storymatic · {talk.length} {talk.length === 1 ? "part" : "parts"},
            about {totalWords.toLocaleString()} words
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Kept word for word. Builds read active sources; messages excluded by a restoration stay
            visible here.
          </p>
          <ol className="mt-4 space-y-4">
            {talk.map((entry) => (
              <li key={entry.id} className="border-l-2 border-border pl-4">
                <p className="text-xs text-muted-foreground">
                  {new Date(entry.createdAt).toLocaleString()}
                  {excludedSources.has(entry.id) && " · excluded after restoration"}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{entry.text}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function BuildStatus({
  projectId,
  latest,
  now,
  onRetry,
  retryDisabled,
}: {
  projectId: string;
  latest: VersionSummary | undefined;
  now: number;
  onRetry: () => void;
  retryDisabled: boolean;
}) {
  if (!latest) return null;
  if (isBuilding(latest, now))
    return (
      <section role="status" className="rounded-md border border-primary/40 bg-accent/40 p-4">
        <p className="font-medium">
          {latest.stage ?? "Building the whole story"} · version {latest.version}…
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {elapsed(latest.createdAt, now)} so far. You can leave this page while the build
          continues.
          {latest.lastOutputAt && latest.outputCharacters ? (
            <span className="block">
              Received {latest.outputCharacters.toLocaleString()} characters this pass · last update{" "}
              {elapsed(latest.lastOutputAt, now)} ago
            </span>
          ) : null}
        </p>
      </section>
    );
  if (latest.status === "failed" || latest.status === "building")
    return (
      <section role="status" className="space-y-2 rounded-md border border-destructive/40 p-4">
        <p className="text-sm">
          {latest.status === "failed"
            ? (latest.error ?? "The draft build did not finish.")
            : "The draft build was interrupted."}{" "}
          Everything you said is saved.
        </p>
        <Button variant="outline" size="sm" disabled={retryDisabled} onClick={onRetry}>
          Try building again
        </Button>
      </section>
    );
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-4">
      <p className="text-sm">
        Version {latest.version} of your story is ready · {formatLabels[latest.format]} ·{" "}
        {new Date(latest.finishedAt ?? latest.createdAt).toLocaleString()}
      </p>
      <Link
        to="/book/$projectId"
        params={{ projectId }}
        search={{ view: "book" }}
        className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        Open the draft <ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </section>
  );
}

/** Develop sidebar: the current draft in brief. */
export function DraftAtGlance({ projectId }: { projectId: string }) {
  const overview = useDraftOverview(projectId);
  const latest = overview.data?.versions.find((version) => version.status === "complete");
  const fetchVersion = useServerFn(getStoryDraftVersion);
  const version = useQuery({
    queryKey: ["story-draft-version", projectId, latest?.version],
    queryFn: () => fetchVersion({ data: { projectId, version: latest!.version } }),
    enabled: Boolean(latest),
    staleTime: Infinity,
  });
  const draft = version.data?.draft;
  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-serif text-2xl">Your story so far</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          The latest draft, separate from the manuscript.
        </p>
      </div>
      {!latest && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Once you've told Storymatic something, build the draft. Even a few sentences give a
          complete first version to react to.
        </p>
      )}
      {draft && (
        <>
          <div>
            <p className="font-serif text-xl">{draft.title}</p>
            <p className="mt-2 text-sm leading-relaxed">{draft.logline}</p>
          </div>
          <ResolutionBar draft={draft} />
          <p className="text-xs text-muted-foreground">
            {draft.characters.length} characters · {draft.threads.length} plots ·{" "}
            {draft.structure.reduce((sum, unit) => sum + unit.scenes.length, 0)} scenes
          </p>
          <Link
            to="/book/$projectId"
            params={{ projectId }}
            search={{ view: "book" }}
            className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Open the full draft <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </>
      )}
    </div>
  );
}

const originStyles: Record<Origin, { dot: string; bar: string }> = {
  said: { dot: "bg-primary", bar: "bg-primary" },
  review: { dot: "bg-amber-500", bar: "bg-amber-500" },
  deduced: { dot: "bg-primary/45", bar: "bg-primary/45" },
  invented: {
    dot: "border border-dashed border-muted-foreground bg-transparent",
    bar: "bg-muted-foreground/25",
  },
};

function ResolutionBar({ draft }: { draft: StoryDraft }) {
  const counts = resolution(allElements(draft));
  if (!counts.total) return null;
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {origins.map((origin) =>
          counts[origin] ? (
            <div
              key={origin}
              className={originStyles[origin].bar}
              style={{ width: `${(counts[origin] / counts.total) * 100}%` }}
            />
          ) : null,
        )}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {origins.map((origin) => (
          <span key={origin} className="inline-flex items-center gap-1.5">
            <span
              className={`inline-block size-2 rounded-full ${originStyles[origin].dot}`}
              aria-hidden="true"
            />
            {originLabels[origin]} {Math.round((counts[origin] / counts.total) * 100)}%
          </span>
        ))}
      </p>
    </div>
  );
}

const FilterContext = createContext<Origin | null>(null);

function Origined({
  origin,
  quote,
  children,
  className = "",
}: {
  origin: Origin;
  quote: string;
  children: ReactNode;
  className?: string;
}) {
  const filter = useContext(FilterContext);
  const dimmed = filter !== null && filter !== origin;
  return (
    <div className={`transition-opacity ${dimmed ? "opacity-30" : ""} ${className}`}>
      {children}
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`inline-block size-2 rounded-full ${originStyles[origin].dot}`}
            aria-hidden="true"
          />
          {originLabels[origin]}
        </span>
        {quote && (
          <span>
            Matching author excerpt: <q className="italic">{quote}</q> · check surrounding details
          </span>
        )}
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 border-t border-border pt-6">
      <h2 className="text-xs font-semibold uppercase text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

type ProposalMode = "change" | "learn";

/**
 * Top-down ("change"): the author describes a fundamental change and reviews its consequences.
 * Bottom-up ("learn"): Storymatic reads the written Manuscript pages and proposes what the draft
 * should learn; the author picks which updates to keep. Nothing is rebuilt until approved.
 */
function ProposalPanel({
  projectId,
  disabled,
  mode,
  suggestions,
  findingGroups,
}: {
  suggestions?: NonNullable<StoryDraft["editorial"]>["review"]["proposals"];
  findingGroups?: FindingGroup[];
  projectId: string;
  disabled: boolean;
  mode: ProposalMode;
}) {
  const client = useQueryClient();
  const propose = useServerFn(proposeStoryChange);
  const learn = useServerFn(learnFromWrittenScenes);
  const apply = useServerFn(applyStoryChange);
  const discard = useServerFn(discardStoryChange);
  const [text, setText] = useState("");
  const [proposal, setProposal] = useState<ChangeProposal | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: ["story-draft", projectId] });
  const fail = (reason: unknown) =>
    setError(reason instanceof Error ? reason.message : "That didn't finish. Nothing changed.");
  const learning = mode === "learn";

  const analyse = useMutation({
    mutationFn: () =>
      learning ? learn({ data: { projectId } }) : propose({ data: { projectId, text } }),
    onSuccess: (result) => {
      setProposal(result);
      // Learned updates start selected, except open questions (growth or mistake?).
      setChosen(
        new Set(
          result.impact.impacts.flatMap((item, index) =>
            item.action === "diverges" ? [] : [index],
          ),
        ),
      );
      setError(null);
    },
    onError: fail,
  });
  const accept = useMutation({
    mutationFn: (changeId: string) =>
      apply({
        data: {
          projectId,
          changeId,
          ...(learning ? { approved: [...chosen].sort((a, b) => a - b) } : {}),
        },
      }),
    onSuccess: () => {
      setProposal(null);
      setText("");
      setError(null);
    },
    onError: fail,
    onSettled: refresh,
  });
  const reject = useMutation({
    mutationFn: (changeId: string) => discard({ data: { projectId, changeId } }),
    onSuccess: () => setProposal(null),
    onError: fail,
  });
  const busy = analyse.isPending || accept.isPending || reject.isPending;
  const toggle = (index: number) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <details className="rounded-md border border-border px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold">
        {learning
          ? "Learn from the written pages"
          : suggestions?.length || findingGroups?.length
            ? "Explore Storymatic’s proposals or make a change"
            : "Change something fundamental"}
        <span className="ml-2 font-normal text-muted-foreground">
          {learning
            ? "what the scenes in Manuscript show about the story"
            : "a motive, an identity, the ending"}
        </span>
      </summary>
      <div className="mt-3 space-y-3">
        {!proposal && (
          <>
            {learning ? (
              <p className="text-sm text-muted-foreground">
                Storymatic reads every scene written in Manuscript and lists what the draft should
                learn from it: how characters actually behave, what has moved, and moments that may
                be growth or a mistake. You choose what to keep.
              </p>
            ) : (
              <>
                {suggestions?.map((idea, index) => (
                  <div key={index} className="space-y-2 border-b border-border pb-3 text-sm">
                    <p className="font-medium">{idea.change}</p>
                    <p>{idea.reason}</p>
                    <p className="text-muted-foreground">Trade-off — {idea.cost}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy || disabled}
                      onClick={() =>
                        setText((current) => [current, idea.change].filter(Boolean).join("\n"))
                      }
                    >
                      Add to my proposed change
                    </Button>
                  </div>
                ))}
                {findingGroups?.map((group, index) => (
                  <div key={index} className="space-y-2 border-b border-border pb-3 text-sm">
                    <p className="font-medium">{group.findings[0]}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy || disabled}
                      onClick={() =>
                        setText((current) =>
                          [current, group.findings[0]].filter(Boolean).join("\n"),
                        )
                      }
                    >
                      Add to my proposed change
                    </Button>
                    {group.findings.length > 1 && (
                      <details>
                        <summary className="cursor-pointer text-muted-foreground">
                          {group.findings.length - 1} potentially related{" "}
                          {group.findings.length === 2 ? "finding" : "findings"}
                        </summary>
                        {group.findings.slice(1).map((finding, relatedIndex) => (
                          <div key={relatedIndex} className="mt-2 space-y-2">
                            <p>{finding}</p>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy || disabled}
                              onClick={() =>
                                setText((current) => [current, finding].filter(Boolean).join("\n"))
                              }
                            >
                              Add this finding
                            </Button>
                          </div>
                        ))}
                      </details>
                    )}
                  </div>
                ))}
                <label htmlFor="story-change" className="sr-only">
                  The change you want
                </label>
                <Textarea
                  id="story-change"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={3}
                  placeholder="For example: the killer is actually the sister, and the ending is now a trial."
                  disabled={busy || disabled}
                />
              </>
            )}
            <Button
              type="button"
              disabled={busy || disabled || (!learning && text.trim().length < 3)}
              onClick={() => analyse.mutate()}
            >
              {analyse.isPending
                ? learning
                  ? "Reading the written scenes…"
                  : "Working out the consequences…"
                : learning
                  ? "Read the written scenes"
                  : "Show me what this would change"}
            </Button>
            {disabled && (
              <p className="text-xs text-muted-foreground">
                Available when the newest version is open and nothing is being built.
              </p>
            )}
          </>
        )}
        {proposal && (
          <div className="space-y-3">
            <p className="whitespace-pre-wrap text-sm italic">
              {learning ? proposal.text : `“${proposal.text}”`}
            </p>
            <p className="text-sm leading-relaxed">{proposal.impact.summary}</p>
            {!!proposal.dependencies?.length && (
              <details className="text-xs text-muted-foreground">
                <summary>Connected material to check for continuity</summary>
                {proposal.dependencies.join(" · ")}
              </details>
            )}
            {proposal.impact.impacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {learning
                  ? "The written pages agree with the draft. Nothing to learn yet."
                  : "Nothing else in the draft breaks."}
              </p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {proposal.impact.impacts.map((item, index) => {
                  const body = (
                    <>
                      <span className="mr-2 rounded border border-border px-1.5 py-0.5 text-xs font-semibold">
                        {impactLabels[item.action]}
                      </span>
                      <span className="text-muted-foreground">{item.section}: </span>
                      {item.label}
                      {item.placeAfter !== undefined &&
                        (item.action === "move" || item.action === "add") && (
                          <span className="block text-xs">
                            Placement:{" "}
                            {item.placeAfter === "^"
                              ? "beginning"
                              : item.placeAfter
                                ? `after ${item.placeAfter}`
                                : "end"}
                          </span>
                        )}
                      <span className="block pl-1 text-xs text-muted-foreground">{item.why}</span>
                    </>
                  );
                  return (
                    <li key={index}>
                      {learning ? (
                        <label className="flex cursor-pointer items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={chosen.has(index)}
                            onChange={() => toggle(index)}
                            disabled={busy}
                          />
                          <span>{body}</span>
                        </label>
                      ) : (
                        body
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {learning && proposal.impact.impacts.some((item) => item.action === "diverges") && (
              <p className="text-xs text-muted-foreground">
                Tick a “growth or mistake?” item if the page is right and the draft should follow
                it. Leave it unticked if the page is the mistake.
              </p>
            )}
            {proposal.impact.keeps && (
              <p className="text-xs text-muted-foreground">
                {learning ? "Confirmed by the pages" : "Stays as it is"}: {proposal.impact.keeps}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={busy || (learning && chosen.size === 0)}
                onClick={() => accept.mutate(proposal.id)}
              >
                {accept.isPending
                  ? "Starting the new version…"
                  : learning
                    ? `Apply ${chosen.size} ${chosen.size === 1 ? "update" : "updates"} and build a new version`
                    : "Apply and build a new version"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => reject.mutate(proposal.id)}
              >
                {learning ? "Keep the draft as it is" : "Not this"}
              </Button>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

/** Copies one unit's scene brief, the hand-off Draften writes the prose from. */
function CopyBrief({
  draft,
  unit,
  format,
}: {
  draft: StoryDraft;
  unit: string;
  format: StoryFormat;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      className="mt-2 text-xs font-medium text-primary underline-offset-2 hover:underline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(unitBrief(draft, unit, format));
          setState("copied");
        } catch {
          setState("failed");
        }
      }}
    >
      {state === "copied"
        ? "Brief copied"
        : state === "failed"
          ? "Couldn't copy; try again"
          : "Copy scene brief for Draften"}
    </button>
  );
}

function ChangeList({ title, items }: { title: string; items: DraftChange[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-semibold">
        {title} ({items.length})
      </p>
      <ul className="mt-1 space-y-0.5 text-sm">
        {items.map((item, index) => (
          <li key={index}>
            <span className="text-muted-foreground">{item.section}: </span>
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What this version changed compared with the one it refined. */
function WhatChanged({
  from,
  before,
  after,
}: {
  from: number;
  before: StoryDraft;
  after: StoryDraft;
}) {
  const diff = diffDrafts(before, after);
  const total =
    diff.added.length + diff.changed.length + diff.removed.length + diff.sharpened.length;
  return (
    <details className="rounded-md border border-border px-4 py-3" open={total <= 40}>
      <summary className="cursor-pointer text-sm font-semibold">
        What changed since version {from}
        <span className="ml-2 font-normal text-muted-foreground">
          {total === 0
            ? "nothing"
            : `${diff.added.length} new · ${diff.changed.length} reworked · ${diff.removed.length} removed · ${diff.sharpened.length} now yours`}
        </span>
      </summary>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <ChangeList title="New" items={diff.added} />
        <ChangeList title="Reworked" items={diff.changed} />
        <ChangeList title="Removed" items={diff.removed} />
        <ChangeList title="Now marked as yours" items={diff.sharpened} />
      </div>
    </details>
  );
}

/** Book: the complete draft, every element marked by origin. */
export function StoryDraftView({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const overview = useDraftOverview(projectId);
  const fetchVersion = useServerFn(getStoryDraftVersion);
  const restoreVersion = useServerFn(restoreStoryDraftVersion);
  const complete = overview.data?.versions.filter((version) => version.status === "complete") ?? [];
  const [selected, setSelected] = useState<number | null>(null);
  const shown = selected ?? complete[0]?.version ?? null;
  const version = useQuery({
    queryKey: ["story-draft-version", projectId, shown],
    queryFn: () => fetchVersion({ data: { projectId, version: shown! } }),
    enabled: shown !== null,
    staleTime: Infinity,
  });
  const basedOn = version.data?.basedOnVersion ?? null;
  const previous = useQuery({
    queryKey: ["story-draft-version", projectId, basedOn],
    queryFn: () => fetchVersion({ data: { projectId, version: basedOn! } }),
    enabled: basedOn !== null,
    staleTime: Infinity,
  });
  const [filter, setFilter] = useState<Origin | null>(null);
  const latest = overview.data?.versions[0];
  const now = useNow(latest?.status === "building");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const pendingRestore = useRef<{ version: number; requestId: string } | null>(null);
  const restore = useMutation({
    mutationFn: (number: number) => {
      const request =
        pendingRestore.current?.version === number
          ? pendingRestore.current
          : { version: number, requestId: crypto.randomUUID() };
      pendingRestore.current = request;
      return restoreVersion({ data: { projectId, ...request } });
    },
    onSuccess: (restored) => {
      pendingRestore.current = null;
      setRestoreError(null);
      setSelected(restored.version);
    },
    onError: (reason) =>
      setRestoreError(reason instanceof Error ? reason.message : "Could not restore that version."),
    onSettled: () => void client.invalidateQueries({ queryKey: ["story-draft", projectId] }),
  });

  if (overview.isLoading)
    return (
      <p role="status" className="p-8">
        Opening your story…
      </p>
    );
  if (shown === null)
    return (
      <div className="mx-auto max-w-3xl space-y-3 px-8 py-12">
        <h1 className="font-serif text-4xl">No draft yet</h1>
        <p className="text-sm text-muted-foreground">
          {isBuilding(latest, now)
            ? "The first draft is being built. It will appear here when it's ready."
            : "Tell Storymatic about your story in Develop, then build the complete draft."}
        </p>
        <Link
          to="/book/$projectId"
          params={{ projectId }}
          search={{}}
          className="text-sm font-medium text-primary underline"
        >
          Go to Develop
        </Link>
      </div>
    );
  const meta = version.data;
  const draft = meta?.draft;
  if (!meta || !draft)
    return (
      <p role="status" className="p-8">
        Opening version {shown}…
      </p>
    );
  const sceneCount = draft.structure.reduce((sum, unit) => sum + unit.scenes.length, 0);
  const findingGroups = groupRelatedFindings(draft.work, draft.editorial?.review.violations ?? []);

  return (
    <FilterContext.Provider value={filter}>
      <article className="mx-auto max-w-4xl space-y-8 px-5 py-10 sm:px-8">
        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span className="font-semibold uppercase">
              {formatLabels[meta.format]} · first draft
            </span>
            <label className="inline-flex items-center gap-1">
              <span className="sr-only">Version</span>
              <select
                className="rounded border border-border bg-background px-2 py-1 text-xs"
                value={shown}
                onChange={(event) => setSelected(Number(event.target.value))}
              >
                {complete.map((item) => (
                  <option key={item.version} value={item.version}>
                    Version {item.version} ·{" "}
                    {new Date(item.finishedAt ?? item.createdAt).toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
            {isBuilding(latest, now) && (
              <span role="status">Version {latest!.version} is being built…</span>
            )}
            {shown !== complete[0]?.version && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={restore.isPending || latest?.status === "building"}
                onClick={() => {
                  if (
                    window.confirm(
                      `Restore version ${shown} as a new version? Later decisions will be excluded from future builds, but remain in your history.`,
                    )
                  )
                    restore.mutate(shown);
                }}
              >
                {restore.isPending ? "Restoring…" : "Restore this version"}
              </Button>
            )}
          </div>
          {restoreError && (
            <p role="alert" className="text-sm text-destructive">
              {restoreError}
            </p>
          )}
          <h1 className="font-serif text-5xl leading-tight">{draft.title}</h1>
          <p className="max-w-3xl font-serif text-xl leading-relaxed">{draft.logline}</p>
          <p className="text-xs text-muted-foreground">
            Built from {meta.sourceEntries} {meta.sourceEntries === 1 ? "part" : "parts"} of your
            active words ({meta.sourceCharacters.toLocaleString()} characters, all read) ·{" "}
            {draft.characters.length} characters · {draft.threads.length} plots · {sceneCount}{" "}
            scenes
            {meta.restoredFromVersion
              ? ` · restored from version ${meta.restoredFromVersion}`
              : meta.basedOnVersion
                ? ` · refined from version ${meta.basedOnVersion}`
                : ""}
          </p>
          <div className="max-w-md">
            <ResolutionBar draft={draft} />
          </div>
          <div
            className="flex flex-wrap items-center gap-1 text-xs"
            role="group"
            aria-label="Highlight by origin"
          >
            <span className="mr-1 text-muted-foreground">Highlight:</span>
            {[null, ...origins].map((value) => (
              <button
                key={value ?? "all"}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={`rounded-md border px-2 py-1 ${filter === value ? "border-primary bg-accent text-accent-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
              >
                {value ? originLabels[value] : "Everything"}
              </button>
            ))}
          </div>
        </header>

        {(["change", "learn"] as const).map((mode) => (
          <ProposalPanel
            key={`${mode}-${meta.version}`}
            mode={mode}
            suggestions={draft.editorial?.review.proposals ?? []}
            findingGroups={mode === "change" ? findingGroups : []}
            projectId={projectId}
            disabled={shown !== complete[0]?.version || isBuilding(latest, now)}
          />
        ))}

        {basedOn !== null && previous.data?.draft && (
          <WhatChanged from={basedOn} before={previous.data.draft} after={draft} />
        )}

        {!!draft.editorial?.review.violations?.length && (
          <aside role="status" className="space-y-2 rounded-md border border-amber-500 p-4 text-sm">
            <p className="font-semibold">Editorial issues to review</p>
            <p>
              Storymatic completed its revision passes. These findings still need attention and may
              include suggestions for you to judge.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              {findingGroups.map((group, index) => (
                <li key={index}>
                  {group.findings[0]}
                  {group.findings.length > 1 && (
                    <details>
                      <summary className="cursor-pointer text-muted-foreground">
                        {group.findings.length - 1} potentially related{" "}
                        {group.findings.length === 2 ? "finding" : "findings"}
                      </summary>
                      <ul className="list-disc pl-5">
                        {group.findings.slice(1).map((finding, relatedIndex) => (
                          <li key={relatedIndex}>{finding}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </aside>
        )}
        {draft.work && <WorkReading key={meta.version} work={draft.work} />}
        {draft.editorial && (
          <details className="space-y-3 rounded-md border border-border p-4 text-sm">
            <summary className="cursor-pointer font-semibold">
              Ghostwriter’s reading{draft.editorial.revised ? " · revised after review" : ""}
            </summary>
            <p className="whitespace-pre-wrap">{draft.editorial.plan.interpretation}</p>
            <p className="whitespace-pre-wrap">{draft.editorial.plan.dramaticStrategy}</p>
            {draft.editorial.review.assessment?.map((a) => (
              <p key={a.dimension}>
                <strong className="capitalize">{a.dimension}</strong> — {a.finding}{" "}
                <span className="text-muted-foreground">{a.evidence}</span>
              </p>
            ))}
            {draft.editorial.review.nextPass && (
              <p>
                <strong>Suggested next pass</strong> — {draft.editorial.review.nextPass}
              </p>
            )}
            {!!draft.editorial.findingChecks?.length && (
              <details>
                <summary className="cursor-pointer font-semibold">Earlier findings checked</summary>
                <p className="text-muted-foreground">
                  These are the editor model’s judgments; cited text does not prove the judgment.
                </p>
                <ul className="space-y-2 py-2">
                  {draft.editorial.findingChecks.map((check, index) => (
                    <li key={index}>
                      <strong>{check.status}</strong> — {check.finding}
                      <p>{check.explanation}</p>
                      {(check.citations?.length
                        ? check.citations
                        : check.excerpt
                          ? [{ entryId: check.entryId, excerpt: check.excerpt }]
                          : []
                      ).map((citation, citationIndex) => (
                        <p key={citationIndex}>
                          Evidence in {citation.entryId}: “{citation.excerpt}”
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {draft.editorial.leads?.map((lead) => (
              <p key={lead.topic}>
                Background for {lead.topic} —{" "}
                <a className="underline" href={lead.url} target="_blank" rel="noreferrer">
                  {lead.title}
                </a>
              </p>
            ))}
            {!!draft.editorial.unresolved?.length && (
              <p>Topics still to check — {draft.editorial.unresolved.join(" · ")}</p>
            )}
            {draft.editorial.plan.boundaries.map((item, index) => (
              <blockquote key={index} className="border-l-2 border-primary pl-3">
                <p>
                  {item.kind} — {item.rule}
                </p>
                <p className="italic">“{item.quote}”</p>
              </blockquote>
            ))}
            {(
              [
                ["Working chronology", draft.editorial.plan.chronology],
                ["Ideas considered during planning", draft.editorial.plan.inventions],
                ["Details to verify", draft.editorial.review.research],
              ] as const
            ).map(
              ([title, items]) =>
                items.length > 0 && (
                  <div key={title}>
                    <p className="font-semibold">{title}</p>
                    <ol className="list-decimal space-y-1 pl-5">
                      {items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ol>
                  </div>
                ),
            )}
          </details>
        )}

        {draft.notes && (
          <aside className="rounded-md border-l-2 border-primary bg-accent/40 px-4 py-3">
            <p className="text-xs font-semibold">From Storymatic</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Attribution labels can differ from these notes. Check each label and its source
              excerpt.
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{draft.notes}</p>
          </aside>
        )}

        {meta.format === "novel" && draft.work && (
          <ManuscriptDraft projectId={projectId} version={meta.version} title={draft.title} />
        )}

        {draft.openQuestions.length > 0 && (
          <Section title="Choices worth your attention">
            {draft.openQuestions.map((question, index) => (
              <div key={index}>
                <p className="font-serif text-lg">{question.question}</p>
                <p className="mt-1 text-sm text-muted-foreground">{question.why}</p>
                {question.options.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                    {question.options.map((option, i) => (
                      <li key={i}>{option}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              Answer in Develop, then build the next version.
            </p>
          </Section>
        )}

        <Section title="Premise and ending">
          <Origined origin={draft.premise.origin} quote={draft.premise.quote}>
            <p className="whitespace-pre-wrap leading-relaxed">{draft.premise.text}</p>
          </Origined>
          <Origined origin={draft.ending.origin} quote={draft.ending.quote}>
            <p className="text-sm font-medium">Ending</p>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed">{draft.ending.text}</p>
          </Origined>
          {draft.ending.alternatives.length > 0 && (
            <div>
              <p className="text-sm font-medium">Other endings kept open</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                {draft.ending.alternatives.map((alternative, index) => (
                  <li key={index}>{alternative}</li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <Section title="Characters">
          <div className="grid gap-6 sm:grid-cols-2">
            {draft.characters.map((character, index) => (
              <Origined key={index} origin={character.origin} quote={character.quote}>
                <h3 className="font-serif text-xl">{character.name}</h3>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
                  {character.description}
                </p>
                {draft.work?.elements
                  .filter((e) => e.kind === "character" && e.title === character.name)
                  .map((e) => (
                    <div key={e.id} className="mt-2 space-y-1 text-sm">
                      <p>
                        <strong>Desire</strong> — {e.desire}
                      </p>
                      <p>
                        <strong>Fear</strong> — {e.fear}
                      </p>
                      <p>
                        <strong>Contradiction</strong> — {e.contradiction}
                      </p>
                    </div>
                  ))}
                {character.arc && (
                  <p className="mt-2 text-sm leading-relaxed">
                    <span className="font-medium">Arc: </span>
                    {character.arc}
                  </p>
                )}
              </Origined>
            ))}
          </div>
        </Section>

        {draft.relationships.length > 0 && (
          <Section title="Relationships">
            {draft.relationships.map((relationship, index) => (
              <Origined key={index} origin={relationship.origin} quote={relationship.quote}>
                <p className="text-sm font-medium">
                  {relationship.between.join(" · ")}
                  {relationship.title ? ` — ${relationship.title}` : ""}
                </p>
                <p className="mt-1 text-sm leading-relaxed">{relationship.description}</p>
              </Origined>
            ))}
          </Section>
        )}

        <Section title="Plot and subplots">
          {draft.threads.map((thread, index) => (
            <Origined key={index} origin={thread.origin} quote={thread.quote}>
              <h3 className="font-serif text-lg">
                {thread.title}{" "}
                <span className="text-xs font-sans text-muted-foreground">
                  {thread.kind === "main" ? "Main plot" : "Subplot"}
                </span>
              </h3>
              <p className="mt-1 text-sm leading-relaxed">{thread.description}</p>
              {thread.resolution && (
                <p className="mt-1 text-sm leading-relaxed">
                  <span className="font-medium">Resolves: </span>
                  {thread.resolution}
                </p>
              )}
            </Origined>
          ))}
        </Section>

        {draft.secrets.length > 0 && (
          <Section title="Secrets and reveals">
            <p className="text-xs text-muted-foreground">
              What is true but hidden, who knows it, and when the reader finds out.
            </p>
            {draft.secrets.map((secret, index) => (
              <Origined key={index} origin={secret.origin} quote={secret.quote}>
                <h3 className="font-serif text-lg">{secret.title}</h3>
                <p className="mt-1 text-sm leading-relaxed">{secret.truth}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Known by: {secret.knownBy.length ? secret.knownBy.join(", ") : "no one yet"}
                </p>
                {secret.revealPlan && (
                  <p className="mt-1 text-sm leading-relaxed">
                    <span className="font-medium">Revealed: </span>
                    {secret.revealPlan}
                  </p>
                )}
              </Origined>
            ))}
          </Section>
        )}

        {(draft.world.length > 0 || draft.themes.length > 0) && (
          <Section title="World and themes">
            <div className="grid gap-6 sm:grid-cols-2">
              {[...draft.world, ...draft.themes].map((note, index) => (
                <Origined key={index} origin={note.origin} quote={note.quote}>
                  <h3 className="font-medium">{note.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed">{note.text}</p>
                </Origined>
              ))}
            </div>
          </Section>
        )}

        <Section title={`Structure · ${draft.structure.length} units · ${sceneCount} scenes`}>
          <ol className="space-y-8">
            {draft.structure.map((unit, unitIndex) => (
              <li key={unitIndex}>
                <Origined origin={unit.origin} quote={unit.quote}>
                  <h3 className="font-serif text-2xl">{unit.title}</h3>
                  {unit.summary && <p className="mt-1 text-sm leading-relaxed">{unit.summary}</p>}
                </Origined>
                <CopyBrief draft={draft} unit={unit.title} format={meta.format} />
                <ol className="mt-4 space-y-4 border-l border-border pl-5">
                  {unit.scenes.map((scene, sceneIndex) => (
                    <li key={sceneIndex}>
                      <Origined origin={scene.origin} quote={scene.quote}>
                        <p className="font-medium">{scene.title}</p>
                        <p className="mt-1 text-sm leading-relaxed">{scene.summary}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {scene.pov && <>Viewpoint: {scene.pov}</>}
                          {scene.characters.length > 0 && (
                            <> · With: {scene.characters.join(", ")}</>
                          )}
                          {scene.threads.length > 0 && <> · Moves: {scene.threads.join(", ")}</>}
                        </p>
                        {scene.knowledge && (
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            <span className="font-medium">Knowledge: </span>
                            {scene.knowledge}
                          </p>
                        )}
                      </Origined>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        </Section>
      </article>
    </FilterContext.Provider>
  );
}
