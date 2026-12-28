import { useState } from "react";
import { knowledgeAt, type Work } from "@/lib/draft/work";

export function WorkReading({ work }: { work: Work }) {
  const [chronological, setChronological] = useState(false);
  const [observer, setObserver] = useState("audience");
  const cast = work.elements.filter((e) => e.kind === "character");
  const scenes = chronological
    ? [...work.scenes].sort((a, b) => a.chronology - b.chronology)
    : work.scenes;
  const titles = new Map(work.elements.map((e) => [e.id, e.title]));
  return (
    <details className="space-y-4 rounded-md border border-border p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Story chronology and who knows what
      </summary>
      <p>{work.voice}</p>
      <div className="flex flex-wrap gap-4">
        <label>
          Follow{" "}
          <select
            value={observer}
            className="rounded border bg-background p-1"
            onChange={(event) => setObserver(event.target.value)}
          >
            <option value="audience">The audience</option>
            {cast.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={chronological}
            onChange={(event) => setChronological(event.target.checked)}
          />{" "}
          Sort by event chronology
        </label>
      </div>
      <p className="text-muted-foreground">
        {observer === "audience"
          ? "Audience knowledge follows the order of the scenes in the book."
          : "Character knowledge follows the order events happened, including flashbacks."}
      </p>
      <ol className="space-y-3">
        {scenes.map((scene) => (
          <li key={scene.id} className="border-l-2 border-border pl-3">
            <p className="font-medium">
              {scene.when} · {scene.unit} · {scene.title}
            </p>
            <p>{scene.turn}</p>
            {knowledgeAt(work, scene.id, observer).map((a) => (
              <p key={a.secret} className="text-muted-foreground">
                {titles.get(a.secret)} — {a.state} · {a.evidence}
              </p>
            ))}
          </li>
        ))}
      </ol>
    </details>
  );
}
