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
