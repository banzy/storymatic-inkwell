import { z } from "zod";

export const ANALYSIS_VERSION = 1;
export const entityKinds = ["character", "location", "object", "faction", "thread"] as const;
export const analysisSchema = z
  .object({
    entities: z
      .array(
        z
          .object({
            kind: z.enum(entityKinds),
            name: z.string().trim().min(1).max(160),
            identity: z.string().max(2000).nullable(),
            current_state: z.string().max(2000).nullable(),
          })
          .strict(),
      )
      .max(24),
    claims: z
      .array(
        z
          .object({
            subject: z.string().trim().min(1).max(160),
            assertion: z.string().trim().min(1).max(2000),
            claim_kind: z.enum(["fact", "knowledge", "relationship", "event", "thread", "world"]),
            basis: z.enum(["explicit", "inferred", "speculative"]),
            truth_type: z.enum(["canonical", "inferred", "possible", "planned"]),
            knowledge_holder: z.string().max(160).nullable(),
            knowledge_state: z
              .enum(["knows", "believes", "suspects", "misunderstands", "does_not_know"])
              .nullable(),
            quote: z.string().trim().min(1).max(4000),
          })
          .strict(),
      )
      .max(40),
  })
  .strict();
export type Analysis = z.infer<typeof analysisSchema>;
export type EvidenceSource = {
  scene_id: string;
  quote: string;
  revision_id?: string;
  start?: number;
  end?: number;
};
export type EvidenceClaim = {
  id: string;
  entity_id: string | null;
  scene_id: string;
  revision_id: string;
  claim_kind: string;
  subject: string;
  assertion: string;
  basis: string;
  truth_type: string;
  validity: string;
  knowledge_holder: string | null;
  knowledge_state: string | null;
  story_position: number | null;
  evidence: EvidenceSource[];
  author_confirmed: boolean;
  judgement?: "confirm" | "reject" | "review" | "reopen";
};

/** A quote match proves provenance, not the truth of the interpretation. */
export function supportedClaims(analysis: Analysis, text: string) {
  const seen = new Set<string>();
  return analysis.claims.flatMap((claim) => {
    const start = text.indexOf(claim.quote);
    if (start < 0) return [];
    const key = JSON.stringify([
      claim.subject,
      claim.assertion,
      claim.claim_kind,
      claim.knowledge_holder,
      claim.knowledge_state,
      claim.quote,
    ]);
    if (seen.has(key)) return [];
    seen.add(key);
    const truth_type =
      claim.basis === "speculative"
        ? "possible"
        : claim.basis === "inferred" && claim.truth_type === "canonical"
          ? "inferred"
          : claim.truth_type;
    return [{ ...claim, truth_type, start, end: start + claim.quote.length }];
  });
}
