import { z } from "zod";

/**
 * A complete, low-resolution story draft built from everything the author has said.
 * Every element records its origin so bold invention stays reviewable:
 * "said" (the author's own words, with an exact quote), "deduced" (follows from what
 * the author said) or "invented" (Storymatic filled a gap).
 */
export const storyFormats = ["novel", "film", "series"] as const;
export type StoryFormat = (typeof storyFormats)[number];
export const formatLabels: Record<StoryFormat, string> = {
  novel: "Novel",
  film: "Film",
  series: "Series",
};
export const unitLabels: Record<StoryFormat, string> = {
  novel: "Chapter",
  film: "Act",
  series: "Episode",
};

export const origins = ["said", "deduced", "invented", "review"] as const;
export type Origin = (typeof origins)[number];
export const originLabels: Record<Origin, string> = {
  said: "You said it",
  deduced: "Deduced",
  invented: "Invented",
  review: "Attribution needs review",
};

const text = (max: number) => z.string().trim().max(max);
const names = z.array(text(120)).max(40);
const sourced = { origin: z.enum(origins), quote: text(1500) };

/**
 * What the model returns. It is deliberately flat (one list of story elements, one list of
 * scenes): a deeply typed schema compiles to a grammar too large for structured output.
 * `toStoryDraft` turns it into the typed draft the app stores and shows.
 */
export const elementKinds = [
  "premise",
  "ending",
  "ending_alternative",
  "theme",
  "character",
  "relationship",
  "world",
  "main_plot",
  "subplot",
  "secret",
  "unit",
] as const;

export const wireDraftSchema = z
  .object({
    title: text(200),
    logline: text(1000),
    notes: text(4000),
    elements: z
      .array(
        z
          .object({
            kind: z.enum(elementKinds),
            title: text(200),
            text: text(4000),
            detail: text(2500),
            people: names,
            ...sourced,
          })
          .strict(),
      )
      .max(400),
    scenes: z
      .array(
        z
          .object({
            unit: text(200),
            title: text(200),
            summary: text(2500),
            pov: text(120),
            people: names,
            threads: names,
            knowledge: text(1500),
            ...sourced,
          })
          .strict(),
      )
      .max(400),
    openQuestions: z
      .array(
        z
          .object({ question: text(1000), why: text(1500), options: z.array(text(600)).max(5) })
          .strict(),
      )
      .max(5),
  })
  .strict();
export type WireDraft = z.infer<typeof wireDraftSchema>;

/** Check required story structure before converting and publishing a draft. */
export function draftCompletenessErrors(draft: WireDraft): string[] {
  const errors: string[] = [];
  for (const kind of ["premise", "ending", "main_plot"] as const) {
    const matches = draft.elements.filter((element) => element.kind === kind);
    if (matches.length !== 1 || !matches[0]?.text.trim())
      errors.push(`Missing or duplicated ${kind.replace("_", " ")}`);
  }
  if (!draft.elements.some((e) => e.kind === "character" && e.title.trim() && e.text.trim()))
    errors.push("Missing central character");
  const units = draft.elements.filter((e) => e.kind === "unit");
  const keys = units.map((unit) => unit.title.trim().toLocaleLowerCase());
  if (
    !units.length ||
    units.some((unit) => !unit.title.trim() || !unit.text.trim()) ||
    new Set(keys).size !== keys.length
  )
    errors.push("Missing, empty or duplicated story units");
  const seenUnits = new Set<string>();
  const seenScenes = new Set<string>();
  for (const scene of draft.scenes) {
    const unit = scene.unit.trim().toLocaleLowerCase();
    const sceneKey = `${unit}\u0000${scene.title.trim().toLocaleLowerCase()}`;
    if (
      !keys.includes(unit) ||
      !scene.title.trim() ||
      !scene.summary.trim() ||
      !scene.pov.trim() ||
      !scene.knowledge.trim() ||
      seenScenes.has(sceneKey)
    )
      errors.push("Incomplete, duplicated or unplaced scene");
    seenUnits.add(unit);
    seenScenes.add(sceneKey);
  }
  if (keys.some((key) => !seenUnits.has(key))) errors.push("A story unit has no scenes");
  return [...new Set(errors)];
}

// JSON schema for structured output. Every property is required; "" means "none".
const str = { type: "string" };
const strArray = { type: "array", items: str };
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
const originProps = { origin: { type: "string", enum: origins }, quote: str };
export const STORY_DRAFT_JSON_SCHEMA = object({
  title: str,
  logline: str,
  notes: str,
  elements: {
    type: "array",
    items: object({
      kind: { type: "string", enum: elementKinds },
      title: str,
      text: str,
      detail: str,
      people: strArray,
      ...originProps,
    }),
  },
  scenes: {
    type: "array",
    items: object({
      unit: str,
      title: str,
      summary: str,
      pov: str,
      people: strArray,
      threads: strArray,
      knowledge: str,
      ...originProps,
    }),
  },
  openQuestions: {
    type: "array",
    items: object({ question: str, why: str, options: strArray }),
  },
});

/** How the model is told to fill the flat element fields, per kind. */
export const ELEMENT_FIELD_GUIDE = `elements: one entry per story element. Fields by kind:
- premise (exactly one): title = short label, text = the premise.
- ending (exactly one): text = the working ending. Use ending_alternative entries (text) for other endings
  the author is considering or that are worth keeping open.
- theme, world: title, text.
- character: title = name, text = who they are (role, situation, what they want), detail = their arc.
- relationship: people = the two (or more) names, title = short label, text = what moves between them.
- main_plot (one) and subplot: title, text = what happens, detail = how it resolves.
- secret: title, text = the hidden truth, people = who knows it, detail = when and how it is revealed.
- unit: one per structure unit, in story order. title = unit name, text = what happens in it.
Unused fields are "" or [].
scenes: every scene, in presentation order. unit = the exact title of its unit. people = who is present,
threads = titles of main_plot/subplot entries it moves, knowledge = what the viewpoint character and the
audience know now, and what must not be revealed yet.`;

type Note = { title: string; text: string; origin: Origin; quote: string };
type Scene = {
  title: string;
  summary: string;
  pov: string;
  characters: string[];
  threads: string[];
  knowledge: string;
  origin: Origin;
  quote: string;
};

export type StoryDraft = {
  work?: import("./work").Work;
  editorial?: import("./ghostwriter.server").EditorialReport;
  title: string;
  logline: string;
  premise: Note;
  ending: { text: string; alternatives: string[]; origin: Origin; quote: string };
  themes: Note[];
  characters: { name: string; description: string; arc: string; origin: Origin; quote: string }[];
  relationships: {
    between: string[];
    title: string;
    description: string;
    origin: Origin;
    quote: string;
  }[];
  world: Note[];
  threads: {
    title: string;
    kind: "main" | "subplot";
    description: string;
    resolution: string;
    origin: Origin;
    quote: string;
  }[];
  secrets: {
    title: string;
    truth: string;
    knownBy: string[];
    revealPlan: string;
    origin: Origin;
    quote: string;
  }[];
  structure: { title: string; summary: string; scenes: Scene[]; origin: Origin; quote: string }[];
  openQuestions: { question: string; why: string; options: string[] }[];
  notes: string;
};

const keyOf = (value: string) => value.trim().toLocaleLowerCase();

/** Converts the flat model output into the typed draft. Scenes attach to their unit by title. */
export function toStoryDraft(wire: WireDraft): StoryDraft {
  const of = (kind: (typeof elementKinds)[number]) => wire.elements.filter((e) => e.kind === kind);
  const sourcedOf = (e: { origin: Origin; quote: string }) => ({
    origin: e.origin,
    quote: e.quote,
  });
  const premise = of("premise")[0];
  const ending = of("ending")[0];
  const units = of("unit").map((unit) => ({
    title: unit.title,
    summary: unit.text,
    scenes: [] as Scene[],
    ...sourcedOf(unit),
  }));
  const byTitle = new Map(units.map((unit) => [keyOf(unit.title), unit]));
  for (const scene of wire.scenes) {
    let unit = byTitle.get(keyOf(scene.unit));
    if (!unit) {
      // Keep scenes whose unit title doesn't match: never drop part of the story.
      unit = {
        title: scene.unit || "Unplaced scenes",
        summary: "",
        scenes: [],
        origin: "invented",
        quote: "",
      };
      units.push(unit);
      byTitle.set(keyOf(unit.title), unit);
    }
    unit.scenes.push({
      title: scene.title,
      summary: scene.summary,
      pov: scene.pov,
      characters: scene.people,
      threads: scene.threads,
      knowledge: scene.knowledge,
      ...sourcedOf(scene),
    });
  }
  const note = (e: WireDraft["elements"][number]) => ({
    title: e.title,
    text: e.text,
    ...sourcedOf(e),
  });
  return {
    title: wire.title,
    logline: wire.logline,
    premise: premise ? note(premise) : { title: "", text: "", origin: "invented", quote: "" },
    ending: {
      text: ending?.text ?? "",
      alternatives: of("ending_alternative").map((e) => e.text || e.title),
      origin: ending?.origin ?? "invented",
      quote: ending?.quote ?? "",
    },
    themes: of("theme").map(note),
    characters: of("character").map((e) => ({
      name: e.title,
      description: e.text,
      arc: e.detail,
      ...sourcedOf(e),
    })),
    relationships: of("relationship").map((e) => ({
      between: e.people,
      title: e.title,
      description: e.text,
      ...sourcedOf(e),
    })),
    world: of("world").map(note),
    threads: [...of("main_plot"), ...of("subplot")].map((e) => ({
      title: e.title,
      kind: e.kind === "main_plot" ? ("main" as const) : ("subplot" as const),
      description: e.text,
      resolution: e.detail,
      ...sourcedOf(e),
    })),
    secrets: of("secret").map((e) => ({
      title: e.title,
      truth: e.text,
      knownBy: e.people,
      revealPlan: e.detail,
      ...sourcedOf(e),
    })),
    structure: units,
    openQuestions: wire.openQuestions,
    notes: wire.notes,
  };
}

/** Normalize text for quote matching: case, whitespace, and typographic quotes/dashes. */
export function normalizeForMatch(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

type Sourced = { origin: Origin; quote: string };

/**
 * A matching quotation alone does not establish surrounding details. A claimed
 * author element is marked for review unless its substantive fields also occur
 * verbatim. This conservative check does not prove meaning or approval.
 */
export function claimsAreVerbatim(authorWords: string, claims: string[]) {
  const haystack = normalizeForMatch(authorWords);
  return claims
    .filter((c) => c.trim())
    .every((claim) => {
      const fragments = claim.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [claim];
      return fragments.every((fragment) => haystack.includes(normalizeForMatch(fragment)));
    });
}

export function verifyOrigins(draft: StoryDraft, authorWords: string): StoryDraft {
  const check = <T extends Sourced>(element: T, claims: string[]): T => {
    const quote = element.quote.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "");
    const anchored = quote.length >= 3 && claimsAreVerbatim(authorWords, [quote]);
    if (element.origin !== "said") return { ...element, quote: anchored ? element.quote : "" };
    if (anchored && claimsAreVerbatim(authorWords, claims)) return element;
    return { ...element, origin: "review", quote: anchored ? element.quote : "" };
  };
  return {
    ...draft,
    premise: check(draft.premise, [draft.premise.text]),
    ending: check(draft.ending, [draft.ending.text, ...draft.ending.alternatives]),
    themes: draft.themes.map((e) => check(e, [e.text])),
    characters: draft.characters.map((e) => check(e, [e.name, e.description, e.arc])),
    relationships: draft.relationships.map((e) => check(e, [...e.between, e.description])),
    world: draft.world.map((e) => check(e, [e.text])),
    threads: draft.threads.map((e) => check(e, [e.description, e.resolution])),
    secrets: draft.secrets.map((e) => check(e, [e.truth, ...e.knownBy, e.revealPlan])),
    structure: draft.structure.map((e) => ({
      ...check(e, [e.summary]),
      scenes: e.scenes.map((s) =>
        check(s, [s.summary, s.pov, ...s.characters, ...s.threads, s.knowledge]),
      ),
    })),
  };
}

export type Resolution = Record<Origin, number> & { total: number };

/** How much of the draft comes from the author versus invention ("sharp" vs "blurry"). */
export function resolution(elements: Sourced[]): Resolution {
  const counts: Resolution = {
    said: 0,
    deduced: 0,
    invented: 0,
    review: 0,
    total: elements.length,
  };
  for (const element of elements) counts[element.origin] += 1;
  return counts;
}

export function allElements(draft: StoryDraft): Sourced[] {
  return [
    draft.premise,
    draft.ending,
    ...draft.themes,
    ...draft.characters,
    ...draft.relationships,
    ...draft.world,
    ...draft.threads,
    ...draft.secrets,
    ...draft.structure,
    ...draft.structure.flatMap((unit) => unit.scenes),
  ];
}

export type TalkEntry = {
  attribution?: "author" | "mixed";
  id: string;
  projectId: string;
  text: string;
  createdAt: string;
};

/** Hashes bind each version to the exact author sources it used. */
export type SourceManifest = {
  included: Array<{ id: string; hash: string }>;
  excludedIds: string[];
};

export type DraftVersion = {
  sourceManifest?: SourceManifest;
  restoredFromVersion?: number;
  restoreRequestId?: string;
  retryChange?: import("./change").ChangeProposal;
  stage?: string;
  stageStartedAt?: string;
  outputCharacters?: number;
  lastOutputAt?: string;
  id: string;
  projectId: string;
  version: number;
  status: "building" | "complete" | "failed";
  format: StoryFormat;
  model: string;
  createdAt: string;
  finishedAt: string | null;
  /** Characters of author text the build used, for honest coverage reporting. */
  sourceCharacters: number;
  sourceEntries: number;
  basedOnVersion: number | null;
  /** "You said it" claims made by the model, and how many survived the exact-quote check. */
  saidCheck?: { claimed: number; confirmed: number };
  draft: StoryDraft | null;
  error: string | null;
};

/** A build that has run this long without finishing is treated as interrupted. */
export const BUILD_TIMEOUT_MS = 20 * 60 * 1000;

export function isStale(version: DraftVersion, now = Date.now()) {
  return (
    version.status === "building" &&
    now - Date.parse(version.lastOutputAt ?? version.stageStartedAt ?? version.createdAt) >
      BUILD_TIMEOUT_MS
  );
}
