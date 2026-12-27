import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env } from "../index";

const stream = new Hono<Env>();

stream.use("*", cors());

/** Verify and decode a stream token. Returns userId or null. */
async function verifyStreamToken(
  token: string,
  secretKey: string
): Promise<string | null> {
  const parts = token.split(":");
  if (parts.length !== 3) return null;
  const [userId, expStr, sigHex] = parts;
  const exp = parseInt(expStr, 10);
  if (isNaN(exp) || Date.now() / 1000 > exp) return null;

  const payload = [userId, expStr].join(":");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const hexPairs = sigHex.match(/.{2}/g);
  if (!hexPairs) return null;
  const sigBytes = new Uint8Array(
    hexPairs.map((h) => parseInt(h, 16))
  );
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    new TextEncoder().encode(payload)
  );
  return valid ? userId : null;
}

/**
 * Live stream: forwards the WebSocket upgrade to the user's Durable Object.
 * Browsers can't send an Authorization header with it, so it takes a short-lived
 * token from POST /me/stream/token in the address. API keys aren't accepted: a
 * connection would outlive the key, and addresses end up in request logs.
 */
stream.get("/", async (c) => {
  const token = c.req.query("token");
  const userId = token ? await verifyStreamToken(token, c.env.CLERK_SECRET_KEY) : null;
  if (!userId) return c.text("Unauthorized", 401);

  if (c.req.header("Upgrade") !== "websocket") {
    return c.text("Expected WebSocket upgrade", 426);
  }

  const id = c.env.USER_STREAM.idFromName(userId);
  const stub = c.env.USER_STREAM.get(id);

  // Forward the raw upgrade request so the WebSocket handshake reaches the DO.
  return stub.fetch(c.req.raw);
});

export default stream;
