import { z } from "zod";

/** How long somebody can change their mind after deleting their own account. */
export const DELETION_WAIT_DAYS = 7;

/**
 * POST /me/account-deletion body. The answer is a 403 unless they signed in, or confirmed
 * that it's them, in the last few minutes.
 */
export const ScheduleDeletionInputSchema = z.object({
  reason: z.string().trim().max(1000, "Please keep the reason to 1,000 characters or fewer.").optional(),
});
export type ScheduleDeletionInput = z.infer<typeof ScheduleDeletionInputSchema>;

/** GET, POST and DELETE /me/account-deletion answer. */
export interface AccountDeletionAnswer {
  /** When the account is deleted, within about 6 hours. Until then it can be cancelled. Null: it isn't. */
  deleteAfter: string | null;
  /** Deletions are paused: it can be cancelled even after its date. */
  paused?: boolean;
}

/**
 * GET /admin/deletions-pause answer. Deletions are paused when the database looks
 * restored, until an admin resumes them (POST /admin/deletions-pause/resume).
 */
export interface DeletionsPause {
  /** Null: they aren't. */
  pausedAt: string | null;
  /** Requests that are back. With a sign-in, they cancelled and keep their account; without, it was deleted and will be again. Null: Clerk didn't say. */
  cameBack: { id: string; email: string; hasSignIn: boolean | null }[];
  /** Requests that were lost and will be put back. */
  lost: { id: string; email: string; deleteAfter: string }[];
}

/**
 * POST /me/deletion-requests body: asks an admin to delete the account. The website used
 * this until January 2027; installed apps may still have that version. Authenticated — the account email is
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
  /** When the server deletes the account by itself. Null: an admin has to. */
  deleteAfter: string | null;
}

/** POST /me/deletion-requests answer. */
export interface CreateDeletionRequestAnswer {
  message: string;
  request: Omit<DeletionRequestInfo, "clerkUserId" | "deleteAfter">;
}

/** DELETE /admin/deletion-requests/:id answer. */
export interface DismissDeletionRequestAnswer {
  dismissed: boolean;
}

/** GET /admin/deletion-requests/:id/account answer: what deleting it would delete. */
export interface AccountToDelete {
  /** Admin accounts aren't deleted. */
  isAdmin: boolean;
  /** What is saved here, or null if they never saved anything. They can still sign in. */
  saved: {
    /** Usually the request's, unless it changed since. */
    email: string;
    createdAt: string;
    scores: number;
    goals: number;
    apiKeys: number;
    badgePictures: number;
  } | null;
}

/** POST /admin/deletion-requests/:id/delete-account body: the request's address, typed by the admin. */
export const DeleteAccountInputSchema = z.object({
  email: z.string().trim().min(1).max(320),
});
export type DeleteAccountInput = z.infer<typeof DeleteAccountInputSchema>;

/**
 * POST /admin/deletion-requests/:id/delete-account answer. The sign-in goes first; if
 * that fails, the data is kept. Once neither failed, the request is gone too.
 */
export interface DeleteAccountAnswer {
  /** "missing": there was none, for example because an earlier try removed it. */
  signIn: "deleted" | "missing" | "failed";
  /** "kept": not tried, as the sign-in is still there. */
  data: "deleted" | "missing" | "failed" | "kept";
  /** Whether they were told by email. False too if we can't tell any more. */
  emailed: boolean;
}

/**
 * GET /admin/gone-accounts answers a list of these: accounts with data here whose sign-in
 * no longer exists. A few are deleted by the server itself; more wait for an admin.
 */
export interface GoneAccount {
  id: string;
  email: string;
  createdAt: string;
  scores: number;
  /** Admin accounts aren't deleted. */
  isAdmin: boolean;
}

/** POST /admin/gone-accounts/:id/delete answer. False: the sign-in exists after all. */
export interface DeleteGoneAccountAnswer {
  deleted: boolean;
}
