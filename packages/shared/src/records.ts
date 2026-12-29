import { z } from "zod";
import { GameModeSchema, type GameMode } from "./gameMode";

/** Date-only wire format used everywhere records are sent, e.g. "2026-03-01". */
const DateStringSchema = z.iso.date();

/** The most the database column (a 32-bit integer) holds. */
export const MAX_WIN_POINTS = 2_147_483_647;
export const WinPointsSchema = z.number().int().min(0).max(MAX_WIN_POINTS);

/** Whether a score's bar is drawn in the points-per-day graph. null: the app decides. */
export const BarChoiceSchema = z.enum(["shown", "hidden"]).nullable();
export type BarChoice = z.infer<typeof BarChoiceSchema>;

/** POST /me/records body. `mode` is optional on the wire — older clients omit it and it defaults to "world-tour". */
export const CreateRecordInputSchema = z.object({
  date: DateStringSchema,
  winPoints: WinPointsSchema,
  mode: GameModeSchema.optional(),
});
export type CreateRecordInput = z.infer<typeof CreateRecordInputSchema>;

/** PUT /me/records/:id body. All fields optional — caller must send at least one. */
export const UpdateRecordInputSchema = z.object({
  date: DateStringSchema.optional(),
  winPoints: WinPointsSchema.optional(),
  bar: BarChoiceSchema.optional(),
});
export type UpdateRecordInput = z.infer<typeof UpdateRecordInputSchema>;

/** One score per day, so more than 13 years of them. */
export const MAX_BULK_RECORDS = 5000;

/** POST /me/records/bulk body. */
export const BulkUpsertInputSchema = z.object({
  records: z.array(
    z.object({
      date: DateStringSchema,
      winPoints: WinPointsSchema,
    })
  ).max(MAX_BULK_RECORDS),
  mode: GameModeSchema.optional(),
});
export type BulkUpsertInput = z.infer<typeof BulkUpsertInputSchema>;

/** A saved score. `date` is midnight UTC of its day. GET /me/records answers a list, newest first. */
export interface SavedRecord {
  id: string;
  date: string;
  winPoints: number;
  mode: GameMode;
  bar: BarChoice;
}

/** POST /me/records answer. */
export interface CreateRecordAnswer {
  message: string;
  userEmail: string;
  userId: string;
  record: SavedRecord;
}

/** POST /me/records/bulk answer. */
export interface BulkUpsertAnswer {
  records: SavedRecord[];
}

/** DELETE /me/records/:id answer. */
export interface DeleteRecordAnswer {
  deleted: true;
}

/** DELETE /me/records answer: how many. */
export interface DeleteAllRecordsAnswer {
  deleted: number;
}
