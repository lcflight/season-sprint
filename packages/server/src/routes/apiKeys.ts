import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { CreateApiKeyInputSchema } from "@season-sprint/shared";
import type { ApiKeyInfo, CreateApiKeyAnswer, RevokeApiKeyAnswer } from "@season-sprint/shared";
import type { Env } from "../index";
import type { Answer } from "../utils/answer";
import getEmail from "../getEmail";
import { generateApiKey, hashApiKey, keyPrefix } from "../utils/apiKey";

const apiKeys = new Hono<Env>();

apiKeys.post("/", zValidator("json", CreateApiKeyInputSchema), async (c) => {
  const { userId } = c.get("auth");
  const email = await getEmail(c);
  const db = c.get("db");

  const { name } = c.req.valid("json");

  const existing = await db.listApiKeys(userId);
  if (existing.length >= 10) {
    return c.text("Maximum of 10 API keys per account", 400);
  }

  const rawKey = generateApiKey();
  const hash = await hashApiKey(rawKey);
  const prefix = keyPrefix(rawKey);

  const record = await db.createApiKey(userId, email, name, hash, prefix);

  return c.json({ ...record, key: rawKey }) satisfies Answer<CreateApiKeyAnswer>;
});

apiKeys.get("/", async (c) => {
  const { userId } = c.get("auth");
  const db = c.get("db");

  const keys = await db.listApiKeys(userId);
  return c.json(keys) satisfies Answer<ApiKeyInfo[]>;
});

apiKeys.delete("/:id", async (c) => {
  const { userId } = c.get("auth");
  const db = c.get("db");
  const id = c.req.param("id");

  const revoked = await db.revokeApiKey(userId, id);
  if (!revoked) {
    return c.text("Not found", 404);
  }

  return c.json({ revoked: true }) satisfies Answer<RevokeApiKeyAnswer>;
});

export default apiKeys;
