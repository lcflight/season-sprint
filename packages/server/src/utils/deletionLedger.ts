import type { Env } from "../index";
import { LEDGER_NAME } from "../durable-objects/deletionLedger";
import type { Ledger, LedgerOrder } from "../durable-objects/deletionLedger";
import { inTime } from "./inTime";

const TIMEOUT_MS = 8000;

/** Asks the record outside the database (durable-objects/deletionLedger.ts). Throws if it doesn't answer. */
export async function askLedger(env: Env["Bindings"], order: LedgerOrder): Promise<{ done: boolean; ledger: Ledger }> {
  const objects = env.USER_STREAM;
  const res = await inTime(
    objects.get(objects.idFromName(LEDGER_NAME)).fetch("https://ledger/ledger", { method: "POST", body: JSON.stringify(order) }),
    TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`The deletion ledger answered ${String(res.status)}`);
  return await res.json();
}
