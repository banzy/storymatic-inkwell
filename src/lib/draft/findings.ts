import type { Work } from "./work";

export type FindingGroup = { findings: string[] };

// Grouping is a presentation and planning hint, never a claim of equivalence or a deletion.
const stop = new Set([
  "about",
  "after",
  "against",
  "also",
  "although",
  "another",
  "because",
  "before",
  "being",
  "both",
  "chapter",
  "character",
  "could",
  "does",
  "from",
  "have",
  "into",
  "must",
  "never",
  "only",
  "other",
  "scene",
  "says",
  "that",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "through",
  "when",
  "where",
  "while",
  "with",
  "would",
  "yet",
]);

function signatures(work: Work, finding: string) {
  const known = new Set([...work.elements, ...work.scenes].map((entry) => entry.id));
  const knownLower = new Set([...known].map((id) => id.toLowerCase()));
  const problem = finding.split(/\b(?:fix|correction)\s*:/i, 1)[0] ?? finding;
  const tokens = problem.match(/[\p{L}][\p{L}\p{N}_-]*/gu) ?? [];
  const ids = new Set(tokens.filter((token) => known.has(token)));
  const words = new Set(
    tokens
      .map((token) => token.toLowerCase())
      .filter(
        (token) =>
          token.length >= 4 && !stop.has(token) && !knownLower.has(token) && !/\d/.test(token),
      ),
  );
  return {
    ids,
    words,
    exact: problem
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim(),
  };
}

/** Preserve every item, grouping only strongly overlapping observations about the same entries. */
export function groupRelatedFindings(work: Work | undefined, findings: string[]): FindingGroup[] {
  if (!work) return findings.map((finding) => ({ findings: [finding] }));
  const groups: Array<FindingGroup & { signature: ReturnType<typeof signatures> }> = [];
  for (const finding of findings) {
    const signature = signatures(work, finding);
    const group = groups.find((candidate) => {
      const other = candidate.signature;
      if (signature.exact && signature.exact === other.exact) return true;
      const sharedIds = [...signature.ids].filter((id) => other.ids.has(id)).length;
      const sharedWords = [...signature.words].filter((word) => other.words.has(word)).length;
      const smaller = Math.min(signature.words.size, other.words.size);
      if (!smaller) return false;
      const overlap = sharedWords / smaller;
      return (
        (sharedIds >= 3 && sharedWords >= 3 && overlap >= 0.22) ||
        (sharedIds >= 2 && sharedWords >= 4 && overlap >= 0.27) ||
        (sharedIds === 1 && sharedWords >= 7 && overlap >= 0.8)
      );
    });
    if (group) group.findings.push(finding);
    else groups.push({ findings: [finding], signature });
  }
  return groups.map(({ findings: items }) => ({ findings: items }));
}
