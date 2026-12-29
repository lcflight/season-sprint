// Sign-in with real signed session tokens, so an update of Clerk's packages can't
// lock people out, or let anyone in, unnoticed.
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestD1 } from "./helpers/d1";
import { app } from "../src/index";

const ISSUER = "https://example.clerk.accounts.dev";
const KEYS = {
  CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("example.clerk.accounts.dev$").toString("base64")}`,
  CLERK_SECRET_KEY: "sk_test_x",
};
const mine = generateKeyPairSync("rsa", { modulusLength: 2048 });
const theirs = generateKeyPairSync("rsa", { modulusLength: 2048 });
const now = () => Math.floor(Date.now() / 1000);

const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
// What Clerk writes in a session token's header to say that it is one.
const SESSION = "cl_B7d4PD111AAA";
function token(claims: object = {}, key: KeyObject = mine.privateKey, alg = "RS256", typ = "JWT", cat: string | undefined = SESSION) {
  const user = { sub: "user_1", sid: "sess_1", iss: ISSUER, azp: "https://app.seasonsprint.com" };
  const times = { iat: now() - 10, nbf: now() - 20, exp: now() + 60 };
  const body = `${encode({ alg, cat, kid: "ins_1", typ })}.${encode({ ...user, ...times, ...claims })}`;
  return `${body}.${alg === "none" ? "" : sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}

/** Clerk's answer when asked about an app's token or an API key of user_1. */
const APP_TOKEN = {
  id: "x_1",
  client_id: "app_1",
  subject: "user_1",
  type: "x",
  name: "x",
  scopes: ["profile"],
  claims: null,
  revoked: false,
  expired: false,
  expiration: null,
  created_at: 1,
  updated_at: 1,
};

let d1: D1Database;
beforeEach(async () => {
  d1 = await createTestD1();
  for (const [name, value] of Object.entries(KEYS)) vi.stubEnv(name, value);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const jwk = { ...mine.publicKey.export({ format: "jwk" }), kid: "ins_1", alg: "RS256", use: "sig" };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      return Promise.resolve(Response.json(url.includes("jwks") ? { keys: [jwk] } : { ...APP_TOKEN, object: url.includes("oauth") ? "clerk_idp_oauth_access_token" : "api_key" }));
    })
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = async (bearer?: string) => {
  const headers: Record<string, string> = { Origin: "https://app.seasonsprint.com" };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const request = new Request("https://api.example.test/me/records", { headers });
  return (await app.fetch(request, { D1: d1, ENVIRONMENT: "production", ...KEYS })).status;
};

it("lets a signed-in person in", async () => {
  expect(await open(token())).toBe(200);
});

it.each([
  ["no token", () => undefined],
  ["an expired one", () => token({ iat: now() - 200, nbf: now() - 200, exp: now() - 100 })],
  ["one signed by someone else", () => token({}, theirs.privateKey)],
  ["one without a signature", () => token({}, undefined, "none")],
  ["a changed one", () => token().replace(/\.[^.]+\./, `.${encode({ sub: "user_2", exp: now() + 60 })}.`)],
  ["one that doesn't say it's for a session", () => token({}, undefined, undefined, undefined, "")],
  ["one made for another service", () => token({}, undefined, undefined, undefined, "cl_B7d4PD222AAA")],
  ["nonsense", () => "abc"],
])("keeps out %s", async (_, make) => {
  expect(await open(make())).toBe(401);
});

// Clerk can also vouch for apps acting for a user. Those were never given full access.
it.each([
  ["an app's token", () => "oat_abc"],
  ["an app's signed token", () => token({ client_id: "app_1", scope: "profile", jti: "x" }, undefined, undefined, "at+jwt", "")],
  ["a Clerk API key", () => "ak_abc"],
])("keeps out %s", async (_, make) => {
  expect(await open(make())).toBe(401);
});

it("asks Clerk for the address of somebody new, with the secret key", async () => {
  const jwksOnly = vi.mocked(fetch).getMockImplementation();
  vi.mocked(fetch).mockImplementation((input, init) => {
    const request = new Request(input, init);
    if (!request.url.endsWith("/v1/users/user_1")) return jwksOnly?.(input, init) ?? Promise.reject(new Error());
    expect(request.headers.get("Authorization")).toBe(`Bearer ${KEYS.CLERK_SECRET_KEY}`);
    return Promise.resolve(
      Response.json({
        object: "user",
        id: "user_1",
        primary_email_address_id: "b",
        email_addresses: [
          { object: "email_address", id: "a", email_address: "other@example.com", linked_to: [] },
          { object: "email_address", id: "b", email_address: "ann@example.com", linked_to: [] },
        ],
      })
    );
  });
  const request = new Request("https://api.example.test/me/records", {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2026-12-28", winPoints: 5 }),
  });
  const answer = await app.fetch(request, { D1: d1, ENVIRONMENT: "production", ...KEYS });
  expect(answer.status).toBe(200);
  expect((await d1.prepare('SELECT "email" FROM "User"').all()).results).toEqual([{ email: "ann@example.com" }]);
});
