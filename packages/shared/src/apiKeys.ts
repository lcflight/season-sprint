import { z } from "zod";

/** POST /me/api-keys body. */
export const CreateApiKeyInputSchema = z.object({
  name: z.string().min(1, "name is required").max(64, "name must be 64 characters or fewer"),
});
export type CreateApiKeyInput = z.infer<typeof CreateApiKeyInputSchema>;

/** An API key without the key itself. GET /me/api-keys answers a list. */
export interface ApiKeyInfo {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
}

/** POST /me/api-keys answer: the only time the key is shown. */
export interface CreateApiKeyAnswer extends ApiKeyInfo {
  key: string;
}

/** DELETE /me/api-keys/:id answer. */
export interface RevokeApiKeyAnswer {
  revoked: true;
}
