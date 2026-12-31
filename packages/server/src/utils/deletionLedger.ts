import type { Env } from "../index";
import type { Ledger, LedgerOrder } from "../durable-objects/DeletionLedger";
import { inTime } from "./inTime";

const TIMEOUT_MS = 8000;

/** Asks the record outside the database (DeletionLedger). Throws if it doesn't answer. */
export async function askLedger(env: Env["Bindings"], order: LedgerOrder): Promise<{ done: boolean; ledger: Ledger }> {
  const ledgers = env.DELETION_LEDGER;
  const res = await inTime(
    ledgers.get(ledgers.idFromName("all")).fetch("https://ledger/", { method: "POST", body: JSON.stringify(order) }),
    TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`The deletion ledger answered ${String(res.status)}`);
  return await res.json();
}
