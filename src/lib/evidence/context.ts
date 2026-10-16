import { relevance } from "../engine/context";
import type { EvidenceClaim } from "./model";

export function selectPassages<T extends { id: string; title: string; plain_text: string }>(
  scenes: T[],
  question: string,
) {
  return scenes
    .map((scene, index) => ({
      scene,
      index,
      score: relevance(`${scene.title} ${scene.plain_text}`, question),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 6)
    .map(({ scene }) => {
      const terms = question.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
      const text = scene.plain_text;
      const positions = terms
        .map((term) => text.toLocaleLowerCase().indexOf(term))
        .filter((n) => n >= 0);
      const start =
        text.length > 4000 && positions.length ? Math.max(0, Math.min(...positions) - 600) : 0;
      return { scene, excerpt: text.slice(start, start + 4000), start };
    });
}

export function verifySources(
  sources: { scene_ref: string; quote: string }[],
  passages: { ref: string; sceneId: string; revisionId: string; excerpt: string }[],
) {
  return sources.flatMap((source) => {
    const passage = passages.find((item) => item.ref === source.scene_ref.trim().toUpperCase());
    const quote = source.quote.trim();
    return passage && quote && passage.excerpt.includes(quote)
      ? [{ sceneId: passage.sceneId, revisionId: passage.revisionId, quote }]
      : [];
  });
}

export function compactReadings(claims: EvidenceClaim[]) {
  return claims.map((claim) => ({
    assertion: claim.assertion.slice(0, 600),
    basis: claim.basis,
    truth_type: claim.truth_type,
    knowledge_holder: claim.knowledge_holder,
    quote: claim.evidence[0]?.quote.slice(0, 250),
  }));
}
