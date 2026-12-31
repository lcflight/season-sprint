import { vi } from "vitest";
import { UserStream } from "../../src/durable-objects/UserStream";

/** The ledger as on the server, but kept in memory. `down` makes it fail. */
export function createTestLedger() {
  const kept = new Map<string, unknown>();
  const storage = {
    get: (key: string) => Promise.resolve(structuredClone(kept.get(key))),
    put: (key: string, value: unknown) => Promise.resolve(void kept.set(key, structuredClone(value))),
  };
  vi.stubGlobal("WebSocketRequestResponsePair", vi.fn());
  const object = new UserStream({ storage, setWebSocketAutoResponse: () => undefined, getWebSockets: () => [] } as unknown as DurableObjectState);
  vi.unstubAllGlobals();
  // One at a time, as Durable Objects do.
  let last: Promise<unknown> = Promise.resolve();
  const ledger = {
    down: false,
    namespace: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (url: string, init: RequestInit) => {
          if (ledger.down) return Promise.reject(new Error("ledger down"));
          const answer = last.then(() => object.fetch(new Request(url, init)));
          last = answer.catch(() => undefined);
          return answer;
        },
      }),
    } as unknown as DurableObjectNamespace,
  };
  return ledger;
}
