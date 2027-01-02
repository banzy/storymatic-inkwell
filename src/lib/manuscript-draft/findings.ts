/** Display hints only: keep every original finding and its original index available. */
export function groupProseFindings<T extends { sceneIds: string[]; concern: string }>(
  findings: T[],
  minOverlapRatio = 0.4,
): Array<Array<{ finding: T; index: number }>> {
  const stop = new Set([
    "about",
    "after",
    "also",
    "because",
    "before",
    "both",
    "chapter",
    "could",
    "does",
    "from",
    "have",
    "into",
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
    "when",
    "where",
    "while",
    "with",
    "would",
  ]);
  const signature = (finding: T) => ({
    ids: [...new Set(finding.sceneIds)].sort().join("\u0000"),
    words: new Set(
      (finding.concern.toLocaleLowerCase().match(/[\p{L}][\p{L}\p{N}_-]*/gu) ?? []).filter(
        (word) => word.length >= 4 && !stop.has(word),
      ),
    ),
  });
  const groups: Array<{
    signature: ReturnType<typeof signature>;
    items: Array<{ finding: T; index: number }>;
  }> = [];
  findings.forEach((finding, index) => {
    const current = signature(finding);
    const group =
      current.ids &&
      groups.find((candidate) => {
        if (candidate.signature.ids !== current.ids) return false;
        const shared = [...current.words].filter((word) =>
          candidate.signature.words.has(word),
        ).length;
        const smaller = Math.min(current.words.size, candidate.signature.words.size);
        return smaller > 0 && shared >= 5 && shared / smaller >= minOverlapRatio;
      });
    if (group) group.items.push({ finding, index });
    else groups.push({ signature: current, items: [{ finding, index }] });
  });
  return groups.map((group) => group.items);
}

/** Possible matches only; never merge, dismiss, or decide that two concerns are identical. */
export function possibleEarlierAssessments<T extends { sceneIds: string[]; concern: string }>(
  finding: T,
  history: Array<{
    finding: T;
    status: string;
    explanation: string;
    citations: Array<{ sceneId: string; excerpt: string }>;
  }>,
) {
  return history
    .filter((check) => groupProseFindings([finding, check.finding], 0.2).length === 1)
    .slice(-3)
    .reverse();
}

/** Interleave possible groups to give distinct concerns a turn without removing any finding. */
export function balancedFindingOrder<T extends { sceneIds: string[]; concern: string }>(
  findings: T[],
): number[] {
  const groups = groupProseFindings(findings);
  const order: number[] = [];
  for (let position = 0; order.length < findings.length; position++) {
    for (const group of groups) if (group[position]) order.push(group[position]!.index);
  }
  return order;
}

/** Validate an author's explicit selection without deciding whether the concerns are duplicates. */
export function correctionFindingSelection<T extends { sceneIds: string[] }>(
  findings: T[],
  primaryIndex: number,
  sceneId: string,
  selectedIndices: number[],
) {
  const primary = findings[primaryIndex];
  const relatedIndices = [...new Set(selectedIndices)]
    .filter((index) => index !== primaryIndex)
    .sort((a, b) => a - b);
  const selected = relatedIndices.map((index) => findings[index]);
  const sceneIds = new Set([
    ...(primary?.sceneIds ?? []),
    ...selected.flatMap((item) => item?.sceneIds ?? []),
  ]);
  const valid =
    !!primary &&
    primary.sceneIds.includes(sceneId) &&
    relatedIndices.length <= 9 &&
    sceneIds.size <= 20 &&
    selected.every((item) => !!item && item.sceneIds.includes(sceneId));
  return { relatedIndices, valid };
}
