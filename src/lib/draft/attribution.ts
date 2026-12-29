export type SourcePart = {
  speaker: string;
  role: "author" | "editor" | "unknown";
  text: string;
  start: number;
  end: number;
};
/** Explicit role markers only. Unlabelled text stays unknown; never infer identity from style. */
export function transcriptParts(text: string): SourcePart[] {
  const markers = [...text.matchAll(/^\[(author|editor|unknown)(?:\s*\|\s*([^\]\n]+))?\]\s*$/gm)];
  const parts: SourcePart[] = [];
  const add = (start: number, end: number, role: SourcePart["role"], speaker: string) => {
    if (text.slice(start, end).trim())
      parts.push({ start, end, role, speaker, text: text.slice(start, end) });
  };
  if (!markers.length) {
    add(0, text.length, "unknown", "Unidentified");
    return parts;
  }
  add(0, markers[0]!.index!, "unknown", "Unidentified");
  markers.forEach((m, i) =>
    add(
      m.index! + m[0].length,
      markers[i + 1]?.index ?? text.length,
      m[1] as SourcePart["role"],
      m[2]?.trim() || m[1]!,
    ),
  );
  return parts;
}
export function authorEvidence(text: string, mixed: boolean) {
  return mixed
    ? transcriptParts(text)
        .filter((p) => p.role === "author")
        .map((p) => p.text)
    : [text];
}
