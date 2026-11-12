import { z } from "zod";

/**
 * "Change the fundamental": the author states a structural change (a motive, an identity, the
 * ending). Storymatic first lists the consequences; only after the author approves does it
 * rebuild the draft, keeping what is compatible and reworking what breaks.
 */
export const impactActions = ["rework", "remove", "add"] as const;
export type ImpactAction = (typeof impactActions)[number];
export const impactLabels: Record<ImpactAction, string> = {
  rework: "Rework",
  remove: "Remove",
  add: "Add",
};

export const impactSchema = z
  .object({
    summary: z.string().trim().max(1500),
    keeps: z.string().trim().max(1500),
    impacts: z
      .array(
        z
          .object({
            section: z.string().trim().max(60),
            label: z.string().trim().max(240),
            action: z.enum(impactActions),
            why: z.string().trim().max(800),
          })
          .strict(),
      )
      .max(80),
  })
  .strict();
export type ChangeImpact = z.infer<typeof impactSchema>;

const str = { type: "string" };
export const IMPACT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "keeps", "impacts"],
  properties: {
    summary: str,
    keeps: str,
    impacts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["section", "label", "action", "why"],
        properties: {
          section: str,
          label: str,
          action: { type: "string", enum: impactActions },
          why: str,
        },
      },
    },
  },
};

export type ChangeProposal = {
  id: string;
  projectId: string;
  text: string;
  status: "proposed" | "applied" | "discarded";
  basedOnVersion: number;
  model: string;
  createdAt: string;
  impact: ChangeImpact;
};
