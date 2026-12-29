import { entries, address } from "./work";
import type { Origin, StoryDraft } from "./model";

export type DraftChange = { section: string; label: string };
export type DraftDiff = {
  added: DraftChange[];
  changed: DraftChange[];
  removed: DraftChange[];
  /** Elements that kept their content but became more the author's (deduced/invented → said). */
  sharpened: DraftChange[];
};

const rank: Record<Origin, number> = { invented: 0, review: 0, deduced: 1, said: 2 };

type Item = { id?: string; section: string; label: string; content: string; origin: Origin };

const norm = (value: string | string[]) =>
  (Array.isArray(value) ? value.join("|") : value).replace(/\s+/g, " ").trim().toLocaleLowerCase();

function items(draft: StoryDraft): Item[] {
  const out: Item[] = [];
  const add = (section: string, label: string, parts: (string | string[])[], origin: Origin) =>
    out.push({ section, label, content: parts.map(norm).join("¦"), origin });

  add("Premise", "Premise", [draft.premise.text], draft.premise.origin);
  add("Ending", "Ending", [draft.ending.text, draft.ending.alternatives], draft.ending.origin);
  for (const n of draft.themes) add("Themes", n.title, [n.text], n.origin);
  for (const c of draft.characters) add("Characters", c.name, [c.description, c.arc], c.origin);
  for (const r of draft.relationships)
    add("Relationships", r.title, [r.between, r.description], r.origin);
  for (const n of draft.world) add("World", n.title, [n.text], n.origin);
  for (const t of draft.threads)
    add("Plots", t.title, [t.kind, t.description, t.resolution], t.origin);
  for (const s of draft.secrets)
    add("Secrets", s.title, [s.truth, s.knownBy, s.revealPlan], s.origin);
  for (const unit of draft.structure) {
    add("Structure", unit.title, [unit.summary], unit.origin);
    for (const scene of unit.scenes)
      add(
        "Scenes",
        `${unit.title} · ${scene.title}`,
        [scene.summary, scene.pov, scene.characters, scene.threads, scene.knowledge],
        scene.origin,
      );
  }
  return out;
}

/** What a new version changed compared with the one it refined. Pure and deterministic. */
export function diffDrafts(before: StoryDraft, after: StoryDraft): DraftDiff {
  const records = (draft: StoryDraft): Item[] => {
    if (!before.work || !after.work || !draft.work) return items(draft);
    return entries(draft.work).map(({ origin, quote, ...rest }) => ({
      ...address({ ...rest, origin, quote }),
      id: rest.id,
      origin,
      content: JSON.stringify(rest),
    }));
  };
  const key = (item: Item) => item.id ?? `${item.section}\u0000${norm(item.label)}`;
  const previous = new Map(records(before).map((item) => [key(item), item]));
  const diff: DraftDiff = { added: [], changed: [], removed: [], sharpened: [] };
  const seen = new Set<string>();
  for (const item of records(after)) {
    const k = key(item);
    seen.add(k);
    const old = previous.get(k);
    const change = { section: item.section, label: item.label };
    if (!old) diff.added.push(change);
    else if (old.content !== item.content) diff.changed.push(change);
    else if (rank[item.origin] > rank[old.origin]) diff.sharpened.push(change);
  }
  for (const [k, item] of previous)
    if (!seen.has(k)) diff.removed.push({ section: item.section, label: item.label });
  return diff;
}
