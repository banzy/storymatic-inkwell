import { short } from "./memory";
import { formatLabels, type StoryDraft, type StoryFormat } from "./model";

const keyOf = (value: string) => value.trim().toLocaleLowerCase();

/**
 * The hand-off to Draften for one structure unit: what happens in each scene, whose viewpoint,
 * who is present, what the characters and the reader know, and what must not be revealed yet.
 * Storymatic stops here; Draften writes the prose. Plain Markdown, so the exact Draften input
 * format can change without touching the draft.
 */
export function unitBrief(draft: StoryDraft, unitTitle: string, format: StoryFormat): string {
  const index = draft.structure.findIndex((unit) => keyOf(unit.title) === keyOf(unitTitle));
  const unit = draft.structure[index];
  if (!unit) throw new Error(`No unit called "${unitTitle}".`);
  const before = draft.structure[index - 1];
  const after = draft.structure[index + 1];
  const people = new Set(unit.scenes.flatMap((s) => [s.pov, ...s.characters]).map(keyOf));
  const threads = new Set(unit.scenes.flatMap((s) => s.threads).map(keyOf));

  const out: string[] = [
    `# ${draft.title} — ${unit.title}`,
    `*${formatLabels[format]}.* ${draft.logline}`,
    "",
    "## Where we are",
    before
      ? `- Before: **${before.title}**. ${short(before.summary, 300)}`
      : "- This is the opening.",
    `- Now: ${unit.summary}`,
    after ? `- Next: **${after.title}**. ${short(after.summary, 300)}` : "- This is the end.",
    "",
    "## Scenes",
  ];
  unit.scenes.forEach((scene, i) => {
    out.push(
      `### ${i + 1}. ${scene.title}`,
      `- Viewpoint: ${scene.pov || "not set"}`,
      `- Present: ${scene.characters.join(", ") || "—"}`,
      scene.threads.length ? `- Moves: ${scene.threads.join(", ")}` : "",
      `- What happens: ${scene.summary}`,
      scene.knowledge ? `- Who knows what / do not reveal yet: ${scene.knowledge}` : "",
      "",
    );
  });

  const cast = draft.characters.filter((c) => people.has(keyOf(c.name)));
  if (cast.length) {
    out.push("## People in this part");
    for (const c of cast)
      out.push(`- **${c.name}**: ${c.description}${c.arc ? ` Arc: ${c.arc}` : ""}`);
    out.push("");
  }
  const moving = draft.threads.filter((t) => threads.has(keyOf(t.title)));
  if (moving.length) {
    out.push("## Plots in play");
    for (const t of moving) out.push(`- **${t.title}**: ${t.description}`);
    out.push("");
  }
  const secrets = draft.secrets.filter((s) => s.knownBy.some((p) => people.has(keyOf(p))));
  if (secrets.length) {
    out.push("## Secrets to protect");
    for (const s of secrets)
      out.push(
        `- **${s.title}**: ${s.truth} Known by ${s.knownBy.join(", ")}. Reveal: ${s.revealPlan || "not planned yet"}`,
      );
    out.push("");
  }
  return (
    out
      .filter((line, i, all) => !(line === "" && all[i - 1] === ""))
      .join("\n")
      .trim() + "\n"
  );
}
