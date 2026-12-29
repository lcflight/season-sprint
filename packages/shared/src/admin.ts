import { z } from "zod";

/** PUT /admin/users/:userId/flags/:flagKey body. */
export const SetUserOverrideInputSchema = z.object({
  enabled: z.boolean(),
});
export type SetUserOverrideInput = z.infer<typeof SetUserOverrideInputSchema>;

/** PATCH /admin/users/:userId body. */
export const SetUserAdminInputSchema = z.object({
  isAdmin: z.boolean(),
});
export type SetUserAdminInput = z.infer<typeof SetUserAdminInputSchema>;

/** GET /admin/users answers a list of these. */
export interface FoundUser {
  id: string;
  email: string;
  isAdmin: boolean;
  /** An admin by the server's settings, whatever isAdmin says. */
  allowlisted: boolean;
  flagOverrides: { flagKey: string; enabled: boolean }[];
}

/** PATCH /admin/users/:userId answer. */
export type SetUserAdminAnswer = Pick<FoundUser, "id" | "email" | "isAdmin">;

/** PUT /admin/users/:userId/flags/:flagKey answer. */
export interface SetUserOverrideAnswer {
  userId: string;
  flagKey: string;
  enabled: boolean;
}

/** DELETE /admin/users/:userId/flags/:flagKey answer. */
export interface ClearUserOverrideAnswer {
  cleared: boolean;
}
