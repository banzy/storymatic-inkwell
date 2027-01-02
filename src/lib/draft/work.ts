import { z } from "zod";
import { wireDraftSchema, STORY_DRAFT_JSON_SCHEMA, draftCompletenessErrors } from "./model";
import type { ChangeProposal } from "./change";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const line = z.string().trim().min(1).max(1200);
const common = { id, links: z.array(id).max(100) };
const states = ["suspects", "misled", "knows", "disinforms"] as const;
const element = wireDraftSchema.shape.elements.element.extend({
  ...common,
  desire: z.string().max(800),
  fear: z.string().max(800),
  contradiction: z.string().max(800),
  reveal: z.string().max(64),
  withheld: z.string().max(1800),
});
const scene = wireDraftSchema.shape.scenes.element.extend({
  ...common,
  when: line,
  chronology: z.number().int().positive(),
  turn: line,
  awareness: z
    .array(z.object({ who: id, secret: id, state: z.enum(states), evidence: line }).strict())
    .max(80),
});
export const workSchema = wireDraftSchema.extend({
  elements: z.array(element).max(400),
  scenes: z.array(scene).max(400),
  voice: line,
});
export type Work = z.infer<typeof workSchema>;
type Entry = Work["elements"][number] | Work["scenes"][number];

const str = { type: "string" };
function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  };
}
const refs = { id: str, links: { type: "array", items: str } };
const base = STORY_DRAFT_JSON_SCHEMA.properties as Record<
  string,
  { items: { properties: Record<string, unknown> } }
>;
export const workJSON = object({
  ...base,
  voice: str,
  elements: {
    type: "array",
    items: object({
      ...base["elements"]!.items.properties,
      ...refs,
      desire: str,
      fear: str,
      contradiction: str,
      reveal: str,
      withheld: str,
    }),
  },
  scenes: {
    type: "array",
    items: object({
      ...base["scenes"]!.items.properties,
      ...refs,
      when: str,
      chronology: { type: "integer" },
      turn: str,
      awareness: {
        type: "array",
        items: object({
          who: str,
          secret: str,
          state: { type: "string", enum: states },
          evidence: str,
        }),
      },
    }),
  },
});

export const workGuide = `Give each element and scene a short unique immutable id (ASCII letter then letters, digits, _ or -, max 64). Never use audience as an id. Reuse prior ids even after renames or moves. links contains other ids this entry depends on, including setups, relationships, and payoffs. people and threads still use exact character names and plot titles. List all named participants as characters. Keep titles unique per kind. Use a short title for every entry.
Characters require desire, fear and contradiction expressed through observable decisions. Relationships show how trust or power changes through specific events. For secrets set reveal to the scene id where the audience first knows, or never. For every withheld planning boundary include a secret with reveal never, copy its exact source quote to withheld, and describe only the boundary. Otherwise withheld is empty. All other extra element fields are empty strings.
Scenes follow unit order. when is a date or relative anchor. chronology is a positive integer in real event order (ties allowed). turn is the irreversible change or cost. awareness records changes only: who is a character id or audience, secret is a secret id, state is suspects, misled, disinforms or knows, evidence describes the trigger without exposing withheld information. Record audience knows at each scheduled reveal. Track characters in chronological order and audience in presentation order. voice gives actionable perspective, diction, rhythm and tonal limits.`;

const sections = {
  premise: "Premise",
  ending: "Ending",
  ending_alternative: "Ending",
  theme: "Themes",
  character: "Characters",
  relationship: "Relationships",
  world: "World",
  main_plot: "Plots",
  subplot: "Plots",
  secret: "Secrets",
  unit: "Structure",
};
export function address(e: Entry) {
  return "kind" in e
    ? { section: sections[e.kind], label: e.title }
    : { section: "Scenes", label: e.unit + " · " + e.title };
}
export function entries(w: Work): Entry[] {
  return [...w.elements, ...w.scenes];
}
export function dependencies(w: Work, e: Entry) {
  const ids = new Set(e.links);
  for (const n of w.elements) {
    if (n.kind === "character" && (e.people.includes(n.title) || ("pov" in e && n.title === e.pov)))
      ids.add(n.id);
    if (
      "unit" in e &&
      ((n.kind === "unit" && n.title === e.unit) ||
        ((n.kind === "main_plot" || n.kind === "subplot") && e.threads.includes(n.title)))
    )
      ids.add(n.id);
  }
  if ("awareness" in e)
    for (const a of e.awareness) {
      ids.add(a.secret);
      if (a.who !== "audience") ids.add(a.who);
    }
  if ("kind" in e && e.reveal && e.reveal !== "never") ids.add(e.reveal);
  return [...ids];
}
export function affected(w: Work, roots: string[]) {
  const seen = new Set(roots);
  const reverse = new Map<string, string[]>();
  for (const e of entries(w))
    for (const id of dependencies(w, e)) {
      const list = reverse.get(id) ?? [];
      list.push(e.id);
      reverse.set(id, list);
    }
  for (const id of seen) for (const other of reverse.get(id) ?? []) seen.add(other);
  return entries(w).filter((e) => seen.has(e.id));
}

export function workErrors(w: Work, prior?: Work, protectedQuotes: string[] = []) {
  const problems = draftCompletenessErrors(w);
  for (const quote of protectedQuotes)
    if (
      !w.elements.some((e) => e.kind === "secret" && e.reveal === "never" && e.withheld === quote)
    )
      problems.push("Missing permanent secret for " + quote);
  const all = entries(w),
    byId = new Map(all.map((e) => [e.id, e]));
  if (all.length !== byId.size || byId.has("audience")) problems.push("Duplicate or reserved id");
  const labels = new Set<string>();
  const names = new Set(w.elements.filter((e) => e.kind === "character").map((e) => e.title));
  const plots = new Set(
    w.elements.filter((e) => ["main_plot", "subplot"].includes(e.kind)).map((e) => e.title),
  );
  const units = w.elements.filter((e) => e.kind === "unit").map((e) => e.title);
  const old = new Map(prior && entries(prior).map((e) => [e.id, e]));
  const oldLabels = new Map(prior && entries(prior).map((p) => [JSON.stringify(address(p)), p.id]));
  let last = -1;
  for (const e of all) {
    const key = JSON.stringify(address(e));
    if (!e.title || labels.has(key)) problems.push(e.id + " needs a distinct title");
    labels.add(key);
    const former = old.get(e.id);
    if (former && ("kind" in former ? former.kind : "scene") !== ("kind" in e ? e.kind : "scene"))
      problems.push(e.id + " changed kind");
    if (oldLabels.has(key) && oldLabels.get(key) !== e.id)
      problems.push(e.id + " must reuse the previous id for " + e.title);
    for (const ref of dependencies(w, e))
      if (!byId.has(ref) || ref === e.id) problems.push(e.id + " invalid link " + ref);
    for (const person of e.people)
      if (!names.has(person)) problems.push(e.id + " unknown character " + person);
    if ("kind" in e) {
      if (e.withheld && (e.kind !== "secret" || e.reveal !== "never"))
        problems.push(e.id + " must remain withheld");
      if (e.kind === "character" && ![e.desire, e.fear, e.contradiction].every((v) => v.trim()))
        problems.push(e.id + " missing motivation");
      if (e.kind === "relationship" && new Set(e.people).size < 2)
        problems.push(e.id + " needs participants");
      if (
        e.kind === "secret" &&
        e.reveal !== "never" &&
        !w.scenes.some(
          (s) =>
            s.id === e.reveal &&
            s.awareness.some(
              (a) => a.who === "audience" && a.secret === e.id && a.state === "knows",
            ),
        )
      )
        problems.push(e.id + " missing audience reveal");
      continue;
    }
    const pos = units.indexOf(e.unit);
    if (pos < 0 || pos < last) problems.push(e.id + " is out of unit order");
    last = pos;
    for (const plot of e.threads)
      if (!plots.has(plot)) problems.push(e.id + " unknown plot " + plot);
    for (const a of e.awareness) {
      const secret = byId.get(a.secret),
        who = byId.get(a.who);
      if (!secret || !("kind" in secret) || secret.kind !== "secret") {
        problems.push(e.id + " unknown secret " + a.secret);
        continue;
      }
      if (a.who !== "audience" && (!who || !("kind" in who) || who.kind !== "character"))
        problems.push(e.id + " unknown observer " + a.who);
      if (
        a.who === "audience" &&
        a.state === "knows" &&
        (secret.reveal === "never" ||
          w.scenes.findIndex((s) => s.id === secret.reveal) > w.scenes.indexOf(e))
      )
        problems.push(
          e.id + " reveals " + secret.id + " too early or against a permanent restriction",
        );
    }
  }
  return [...new Set(problems)];
}

// An impact list is an edit permit. Dependency closure informs analysis, never broadens approval.
export function targets(w: Work, change: ChangeProposal) {
  const ids = new Set<string>();
  const impacts =
    change.kind === "learned"
      ? (change.approved ?? []).map((i) => change.impact.impacts[i]!)
      : change.impact.impacts;
  if (!impacts.length) return [];
  for (const impact of impacts) {
    if (impact.action === "add" || impact.action === "remove") return [];
    const match = entries(w).filter((e) => {
      const { section, label } = address(e);
      return (
        section === impact.section &&
        (label === impact.label ||
          ("kind" in e &&
            (e.kind === "premise" || e.kind === "ending") &&
            section === impact.label))
      );
    });
    if (match.length !== 1) return [];
    ids.add(match[0]!.id);
  }
  return [...ids];
}
export function mergeRevision(w: Work, patch: Work, ids: string[]) {
  const selected = entries(patch);
  if (selected.length !== ids.length || ids.some((id) => !selected.some((e) => e.id === id)))
    throw new Error("Revision must return exactly the approved ids.");
  const merged = {
    ...w,
    notes: patch.notes,
    openQuestions: patch.openQuestions,
    elements: w.elements.map((e) => patch.elements.find((n) => n.id === e.id) ?? e),
    scenes: w.scenes.map((e) => patch.scenes.find((n) => n.id === e.id) ?? e),
  };
  for (const e of selected)
    if (!entries(merged).includes(e)) throw new Error("Revision changed an entry type.");
  return merged;
}

export function knowledgeAt(work: Work, sceneId: string, observer: string) {
  const target = work.scenes.find((s) => s.id === sceneId);
  if (!target) throw new Error("Unknown scene");
  const order =
    observer === "audience"
      ? work.scenes
      : [...work.scenes].sort((a, b) => a.chronology - b.chronology);
  const states = new Map<string, Work["scenes"][number]["awareness"][number]>();
  for (const scene of order) {
    for (const a of scene.awareness) if (a.who === observer) states.set(a.secret, a);
    if (scene === target) break;
  }
  return [...states.values()];
}

/** Resolve exact, unambiguous character names emitted where a character ID was requested. */
export function normalizeAwarenessReferences(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const input = value as { elements?: unknown; scenes?: unknown };
  if (!Array.isArray(input.elements) || !Array.isArray(input.scenes)) return value;
  const ids = new Map<string, string[]>();
  for (const item of input.elements) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    if (e["kind"] !== "character" || typeof e["title"] !== "string" || typeof e["id"] !== "string")
      continue;
    const key = e["title"].trim().toLocaleLowerCase();
    ids.set(key, [...(ids.get(key) ?? []), e["id"]]);
  }
  const copy = structuredClone(value) as {
    scenes: Array<{ awareness?: Array<{ who?: unknown }> }>;
  };
  for (const scene of copy.scenes) {
    if (!scene || !Array.isArray(scene.awareness)) continue;
    for (const a of scene.awareness) {
      if (!a || typeof a.who !== "string" || a.who === "audience") continue;
      const matches = ids.get(a.who.trim().toLocaleLowerCase());
      if (
        matches?.length === 1 &&
        !input.elements.some(
          (e) => e && typeof e === "object" && (e as Record<string, unknown>)["id"] === a.who,
        )
      )
        a.who = matches[0]!;
    }
  }
  return copy;
}
