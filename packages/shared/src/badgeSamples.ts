import { z } from "zod";

// Opt-in badge samples from the web screen tracker: a small picture of the
// World Tour badge plus what the tracker and the user made of it. Used only to
// improve badge reading (see the Badge Lab metrics app). Sent only after the
// user turns on sharing in the tracker card.

export const BADGE_METALS = [
  "Bronze",
  "Silver",
  "Gold",
  "Platinum",
  "Diamond",
  "Emerald",
] as const;
export const BadgeMetalSchema = z.enum(BADGE_METALS);

/** "Platinum 4" etc.: a metal and a tier 1-4. */
export const BadgeLabelSchema = z
  .string()
  .regex(/^(Bronze|Silver|Gold|Platinum|Diamond|Emerald) [1-4]$/);

/**
 * prompt: the user was asked (userLabel = their answer, null = skipped).
 * auto: the tracker named the badge itself at "/ 24,000".
 * known: below 24,000, where the readout alone gives the badge (free ground truth).
 */
export const BadgeSampleKindSchema = z.enum(["prompt", "auto", "known"]);

export const BADGE_IMAGE_MAX_CHARS = 60_000; // base64, ~45 KB

export const BadgeSampleModeSchema = z.enum(["world-tour", "ranked"]);

export const CreateBadgeSampleInputSchema = z.object({
  consent: z.literal(true),
  // Older clients send World Tour samples without it.
  mode: BadgeSampleModeSchema.default("world-tour"),
  kind: BadgeSampleKindSchema,
  image: z.string().min(1).max(BADGE_IMAGE_MAX_CHARS).regex(/^[A-Za-z0-9+/=]+$/),
  imageType: z.enum(["image/webp", "image/png"]),
  required: z.number().int().min(0).max(100_000),
  inRank: z.number().int().min(0).max(100_000),
  tierRead: z.number().int().min(1).max(4).nullable(),
  tierScore: z.number().min(0).max(1).nullable(),
  predictedMetal: BadgeMetalSchema.nullable(),
  predictedScore: z.number().min(-1).max(1).nullable(),
  secondMetal: BadgeMetalSchema.nullable(),
  secondScore: z.number().min(-1).max(1).nullable(),
  templateSource: z.enum(["none", "auto", "learned"]),
  knownLabel: BadgeLabelSchema.nullable(),
  userLabel: BadgeLabelSchema.nullable(),
  decidedLabel: BadgeLabelSchema.nullable(),
  learnEvent: z.enum(["none", "pending", "confirmed", "promoted", "conflict"]),
  confirmations: z.number().int().min(0).max(100),
  captureWidth: z.number().int().min(0).max(20_000),
  captureHeight: z.number().int().min(0).max(20_000),
  sessionId: z.string().min(1).max(64),
  clientVersion: z.string().max(64).default(""),
});
export type CreateBadgeSampleInput = z.infer<typeof CreateBadgeSampleInputSchema>;

/** Admin: the badge a developer says a sample really shows (null clears it). */
export const ReviewBadgeSampleInputSchema = z.object({
  reviewLabel: BadgeLabelSchema.nullable(),
  // "not a badge": a bad crop the matcher should never have seen.
  reviewInvalid: z.boolean().optional(),
});
export type ReviewBadgeSampleInput = z.infer<typeof ReviewBadgeSampleInputSchema>;

/** POST /me/badge-samples answer. */
export interface CreateBadgeSampleAnswer {
  id: string;
  createdAt: string;
}

/** GET /me/badge-samples/count answer. */
export interface CountBadgeSamplesAnswer {
  count: number;
}

/** DELETE /me/badge-samples answer: how many. */
export interface DeleteBadgeSamplesAnswer {
  deleted: number;
}
