import { type StoryDraft } from "./model";

/**
 * Memory layers for the draft: the draft is the memory, and what an AI request sees depends
 * on how much resolution the task needs.
 *
 *  1. Fundamental: premise, ending, main plot, main characters, secrets, the author's own words.
 *  2. Summary: everything above plus every character, plot, relationship and unit in short form.
 *  3. Focus: summary plus full detail only around one unit (its scenes, the people present, the
 *     threads it moves, and the secrets that touch them).
 *
 * Every layer says what it left out, so an answer can honestly report what was consulted.
 */
export type MemoryLevel = "fundamental" | "summary" | "focus";

export type Memory = { text: string; level: MemoryLevel; consulted: string; omitted: string[] };

/** First sentence, capped, so an element can be included broadly without its full text. */
export function short(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const sentence = flat.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? flat;
  return sentence.length <= max ? sentence : `${sentence.slice(0, max - 1).trimEnd()}…`;
}

const keyOf = (value: string) => value.trim().toLocaleLowerCase();

/** Compact list of what the author actually said. Always included, never contradicted silently. */
function authorDecisions(draft: StoryDraft): string[] {
  const said: [string, string][] = [];
  const take = (label: string, e: { origin: string; quote: string }) => {
    if (e.quote) said.push([label, e.quote]);
  };
  take("Premise", draft.premise);
  take("Ending", draft.ending);
  for (const c of draft.characters) take(c.name, c);
  for (const t of draft.threads) take(t.title, t);
  for (const s of draft.secrets) take(s.title, s);
  for (const r of draft.relationships) take(r.title, r);
  return said.map(([label, quote]) => `- ${label}: "${short(quote, 200)}"`);
}

export function buildMemory(
  draft: StoryDraft,
  level: MemoryLevel = "fundamental",
  focusUnit?: string,
): Memory {
  const lines: string[] = [];
  const omitted: string[] = [];
  const main = draft.threads.filter((t) => t.kind === "main");
  const subplots = draft.threads.filter((t) => t.kind === "subplot");
  const focus =
    level === "focus" && focusUnit
      ? draft.structure.find((u) => keyOf(u.title) === keyOf(focusUnit))
      : undefined;

  lines.push(`# ${draft.title}`, draft.logline, "");
  lines.push(`PREMISE: ${draft.premise.text}`);
  lines.push(
    `ENDING: ${draft.ending.text}` +
      (draft.ending.alternatives.length
        ? ` (alternatives: ${draft.ending.alternatives.join("; ")})`
        : ""),
  );
  for (const t of main) lines.push(`MAIN PLOT — ${t.title}: ${t.description} → ${t.resolution}`);

  // Fundamental level: only the characters who carry the story, and every secret.
  const sorted = [...draft.characters].sort(
    (a, b) => Number(b.origin === "said") - Number(a.origin === "said"),
  );
  const leads = level === "fundamental" ? sorted.slice(0, 6) : sorted;
  for (const c of leads) {
    lines.push(
      level === "fundamental" || (focus && !isPresent(c.name, focus))
        ? `CHARACTER ${c.name}: ${short(c.description)}`
        : `CHARACTER ${c.name}: ${c.description} ARC: ${c.arc}`,
    );
  }
  if (leads.length < draft.characters.length)
    omitted.push(`${draft.characters.length - leads.length} minor characters`);
  for (const s of draft.secrets)
    lines.push(`SECRET ${s.title}: ${s.truth} (known by ${s.knownBy.join(", ") || "no one"})`);

  if (level !== "fundamental") {
    for (const t of subplots) lines.push(`SUBPLOT ${t.title}: ${short(t.description)}`);
    for (const r of draft.relationships)
      lines.push(`RELATIONSHIP ${r.between.join(" & ")}: ${short(r.description)}`);
    for (const unit of draft.structure) {
      if (unit === focus) continue;
      lines.push(`UNIT ${unit.title} (${unit.scenes.length} scenes): ${short(unit.summary)}`);
    }
  } else {
    omitted.push("subplots, relationships and the structure");
  }

  if (focus) {
    const present = new Set(focus.scenes.flatMap((s) => [s.pov, ...s.characters]).map(keyOf));
    const threads = new Set(focus.scenes.flatMap((s) => s.threads).map(keyOf));
    lines.push("", `FOCUS ${focus.title}: ${focus.summary}`);
    for (const scene of focus.scenes)
      lines.push(
        `SCENE ${scene.title} (POV ${scene.pov || "?"}; with ${scene.characters.join(", ") || "—"}): ${scene.summary} KNOWLEDGE: ${scene.knowledge}`,
      );
    for (const t of draft.threads.filter((t) => threads.has(keyOf(t.title))))
      lines.push(`THREAD IN PLAY ${t.title}: ${t.description}`);
    for (const s of draft.secrets.filter(
      (s) => s.knownBy.some((p) => present.has(keyOf(p))) || present.has(keyOf(s.title)),
    ))
      lines.push(`REVEAL RULE ${s.title}: ${s.revealPlan}`);
  } else if (level === "focus") {
    omitted.push("no unit was chosen, so no scene detail");
  }

  const decisions = authorDecisions(draft);
  if (decisions.length)
    lines.push(
      "",
      "THE AUTHOR'S OWN WORDS (source excerpts; do not assume every excerpt is a confirmed decision):",
      ...decisions,
    );

  const text = lines.join("\n");
  const consulted =
    level === "fundamental"
      ? "the fundamental only (premise, ending, main plot, main characters, secrets)"
      : level === "summary"
        ? "a short form of every element"
        : focus
          ? `a short form of everything, and full detail around "${focus.title}"`
          : "a short form of everything";
  return { text, level, consulted, omitted };
}

function isPresent(name: string, unit: StoryDraft["structure"][number]) {
  const key = keyOf(name);
  return unit.scenes.some(
    (s) => keyOf(s.pov) === key || s.characters.some((c) => keyOf(c) === key),
  );
}
