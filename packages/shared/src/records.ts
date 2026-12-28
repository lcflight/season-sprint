import { z } from "zod";
import { GameModeSchema } from "./gameMode";

/** Date-only wire format used everywhere records are sent, e.g. "2026-03-01". */
const DateStringSchema = z.string().date();

/** The most the database column (a 32-bit integer) holds. */
export const MAX_WIN_POINTS = 2_147_483_647;
export const WinPointsSchema = z.number().int().min(0).max(MAX_WIN_POINTS);

/** POST /me/records body. `mode` is optional on the wire — older clients omit it and it defaults to "world-tour". */
export const CreateRecordInputSchema = z.object({
  date: DateStringSchema,
  winPoints: WinPointsSchema,
  mode: GameModeSchema.optional(),
});
export type CreateRecordInput = z.infer<typeof CreateRecordInputSchema>;

/** PUT /me/records/:id body. Both fields optional — caller must send at least one. */
export const UpdateRecordInputSchema = z.object({
  date: DateStringSchema.optional(),
  winPoints: WinPointsSchema.optional(),
});
export type UpdateRecordInput = z.infer<typeof UpdateRecordInputSchema>;

/** POST /me/records/bulk body. */
export const BulkUpsertInputSchema = z.object({
  records: z.array(
    z.object({
      date: DateStringSchema,
      winPoints: WinPointsSchema,
    })
  ),
  mode: GameModeSchema.optional(),
});
export type BulkUpsertInput = z.infer<typeof BulkUpsertInputSchema>;
