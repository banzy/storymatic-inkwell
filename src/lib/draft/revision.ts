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
  const moves: { id: string; after: string; section: string }[] = [];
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
    if (i.action === "move") {
      if (!["Scenes", "Structure"].includes(i.section))
        throw Error("Only scenes and units can be moved");
      moves.push({ id: matches[0]!.id, after: i.placeAfter ?? "", section: i.section });
    } else (i.action === "remove" ? remove : update).push(matches[0]!.id);
  }
  return { update, remove, add, moves };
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
  const position = (list: { id: string }[], id: string, after: string) => {
    const index = list.findIndex((e) => e.id === id);
    if (index < 0) throw Error("Missing moved entry " + id);
    const [item] = list.splice(index, 1);
    if (after === id) throw Error("Cannot place an item after itself");
    const anchor =
      after === "^" ? -1 : after === "" ? list.length - 1 : list.findIndex((e) => e.id === after);
    if (after !== "^" && after !== "" && anchor < 0)
      throw Error("Unknown placement anchor " + after);
    list.splice(anchor + 1, 0, item!);
  };
  const unitAnchor = (after: string) => {
    if (after && after !== "^" && !merged.elements.some((e) => e.kind === "unit" && e.id === after))
      throw Error("Unknown unit placement anchor " + after);
  };
  for (const impact of scope.add) {
    const added = supplied.find(
      (e) =>
        !oldIds.has(e.id) &&
        address(e).section === impact.section &&
        address(e).label === impact.label,
    );
    if (!added) throw Error("Missing approved addition " + impact.label);
    if (impact.section === "Structure")
      position(merged.elements, added.id, impact.placeAfter ?? "");
  }
  for (const move of scope.moves.filter((m) => m.section === "Structure")) {
    unitAnchor(move.after);
    position(merged.elements, move.id, move.after);
  }
  const units = merged.elements.filter((e) => e.kind === "unit").map((e) => e.title);
  merged.scenes.sort((a, b) => units.indexOf(a.unit) - units.indexOf(b.unit));
  for (const impact of scope.add.filter((i) => i.section === "Scenes")) {
    const added = merged.scenes.find(
      (e) => !oldIds.has(e.id) && address(e).label === impact.label,
    )!;
    if (!added) throw Error("Missing approved scene " + impact.label);
    const peers = merged.scenes.filter((e) => e.unit === added.unit);
    position(peers, added.id, impact.placeAfter ?? "");
    let n = 0;
    merged.scenes = merged.scenes.map((e) => (e.unit === added.unit ? peers[n++]! : e));
  }
  for (const move of scope.moves.filter((m) => m.section === "Scenes")) {
    const scene = merged.scenes.find((e) => e.id === move.id)!;
    const peers = merged.scenes.filter((e) => e.unit === scene.unit);
    position(peers, move.id, move.after);
    let n = 0;
    merged.scenes = merged.scenes.map((e) => (e.unit === scene.unit ? peers[n++]! : e));
  }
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
