import { z } from "zod";

/**
 * POST /me/deletion-requests body. Authenticated — the account email is
 * derived server-side from the caller's session, never taken from the
 * request body. Otherwise anyone could request deletion of someone else's
 * account just by typing their email address.
 */
export const CreateDeletionRequestInputSchema = z.object({
  reason: z.string().max(1000, "Please keep the reason to 1,000 characters or fewer.").optional(),
});
export type CreateDeletionRequestInput = z.infer<
  typeof CreateDeletionRequestInputSchema
>;

/** GET /admin/deletion-requests answers a list of these. */
export interface DeletionRequestInfo {
  id: string;
  email: string;
  /** Null for requests from before December 2026. */
  clerkUserId: string | null;
  reason: string | null;
  createdAt: string;
}

/** POST /me/deletion-requests answer. */
export interface CreateDeletionRequestAnswer {
  message: string;
  request: Omit<DeletionRequestInfo, "clerkUserId">;
}

/** DELETE /admin/deletion-requests/:id answer. */
export interface DismissDeletionRequestAnswer {
  dismissed: boolean;
}
