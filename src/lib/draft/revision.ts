import { address, entries, type Work } from "./work";
import type { ChangeProposal } from "./change";

/** Validate a whole candidate against the actual author-approved edit permit. */
export function revisionErrors(before: Work, after: Work, change: ChangeProposal) {
  const errors: string[] = [];
  const impacts =
    change.kind === "learned"
      ? (change.approved ?? []).map((i) => change.impact.impacts[i]!).filter(Boolean)
      : change.impact.impacts;
  const old = new Map(entries(before).map((e) => [e.id, e]));
  const next = new Map(entries(after).map((e) => [e.id, e]));
  const permits = (entry: ReturnType<typeof entries>[number], action: string) => {
    const a = address(entry);
    return impacts.some(
      (i) =>
        i.action === action &&
        i.section === a.section &&
        (i.label === a.label ||
          ("kind" in entry && ["premise", "ending"].includes(entry.kind) && i.label === a.section)),
    );
  };
  for (const [id, e] of old) {
    const n = next.get(id);
    if (!n) {
      if (!permits(e, "remove")) errors.push("Unapproved removal " + id);
      continue;
    }
    if (JSON.stringify(e) !== JSON.stringify(n) && !permits(e, "rework") && !permits(e, "diverges"))
      errors.push("Unapproved rewrite " + id);
    if (("kind" in e ? e.kind : "scene") !== ("kind" in n ? n.kind : "scene"))
      errors.push("Changed type " + id);
  }
  for (const [id, e] of next)
    if (!old.has(id) && !permits(e, "add")) errors.push("Unapproved addition " + id);
  for (const key of ["title", "logline", "voice"] as const)
    if (before[key] !== after[key]) errors.push("Unapproved project metadata change " + key);
  return errors;
}

export function structuralScope(before: Work, change: ChangeProposal) {
  const impacts =
    change.kind === "learned"
      ? (change.approved ?? []).map((i) => change.impact.impacts[i]!).filter(Boolean)
      : change.impact.impacts;
  const update: string[] = [],
    remove: string[] = [],
    add: typeof impacts = [];
  for (const i of impacts) {
    if (i.action === "add") {
      add.push(i);
      continue;
    }
    const matches = entries(before).filter((e) => {
      const a = address(e);
      return (
        a.section === i.section &&
        (a.label === i.label ||
          ("kind" in e && ["premise", "ending"].includes(e.kind) && i.label === a.section))
      );
    });
    if (matches.length !== 1) throw Error("The approved target is ambiguous: " + i.label);
    (i.action === "remove" ? remove : update).push(matches[0]!.id);
  }
  return { update, remove, add };
}

export function mergeStructural(before: Work, patch: Work, change: ChangeProposal) {
  const scope = structuralScope(before, change);
  const oldIds = new Set(entries(before).map((e) => e.id));
  const supplied = entries(patch);
  if (scope.update.some((id) => !supplied.some((e) => e.id === id)))
    throw Error("Missing approved update");
  if (supplied.some((e) => oldIds.has(e.id) && !scope.update.includes(e.id)))
    throw Error("Unexpected unchanged or removed entry");
  const merge = <T extends { id: string }>(original: T[], revised: T[]) =>
    original
      .filter((e) => !scope.remove.includes(e.id))
      .map((e) => revised.find((n) => n.id === e.id) ?? e)
      .concat(revised.filter((e) => !oldIds.has(e.id)));
  const merged = {
    ...before,
    notes: patch.notes,
    openQuestions: patch.openQuestions,
    elements: merge(before.elements, patch.elements),
    scenes: merge(before.scenes, patch.scenes),
  };
  // New scenes enter at the end of their unit. Reordering existing scenes requires a separate structural decision.
  const units = merged.elements.filter((e) => e.kind === "unit").map((e) => e.title);
  merged.scenes.sort((a, b) => units.indexOf(a.unit) - units.indexOf(b.unit));
  const errors = revisionErrors(before, merged, change);
  if (errors.length) throw Error(errors.join("; "));
  for (const i of scope.add)
    if (
      !supplied.some(
        (e) =>
          !oldIds.has(e.id) && address(e).section === i.section && address(e).label === i.label,
      )
    )
      throw Error("Missing approved addition " + i.label);
  return merged;
}
