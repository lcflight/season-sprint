/** A deletion somebody asked for and didn't cancel. */
export interface Wanted {
  requestId: string;
  deleteAfter: string;
}

export interface Ledger {
  /** As DeletionGuard.runs in the database. Null: never used yet. */
  runs: number | null;
  /** Since when nothing may be deleted, or null. */
  pausedAt: string | null;
  /** The day (UTC) of the last email about that. */
  mailedOn: string | null;
  /** By Clerk user ID. */
  wanted: Record<string, Wanted>;
}

export type LedgerOrder =
  | { do: "read" }
  | { do: "begin"; runs: number; wanted: Ledger["wanted"] }
  | { do: "count"; runs: number }
  | ({ do: "want"; userId: string } & Wanted)
  | { do: "cancel"; userId: string }
  | { do: "forget"; userId: string }
  | { do: "pause" }
  | { do: "mailed"; day: string }
  | { do: "resume"; runs: number };

const EMPTY: Ledger = { runs: null, pausedAt: null, mailedOn: null, wanted: {} };

/**
 * A second record of which accounts are waiting to be deleted, outside the database.
 * Restoring the database undoes cancellations in it, but not here. There is only one.
 * It holds no addresses, and forgets an account once it's deleted or stays.
 */
export class DeletionLedger implements DurableObject {
  constructor(private state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const order = await request.json<LedgerOrder>();
    // From here on it only waits for its own storage, so no other request comes between.
    const ledger = (await this.state.storage.get<Ledger>("ledger")) ?? structuredClone(EMPTY);
    const done = apply(ledger, order);
    if (order.do !== "read") await this.state.storage.put("ledger", ledger);
    return Response.json({ done, ledger });
  }
}

/** Changes the ledger. Returns false if it refuses. */
function apply(ledger: Ledger, order: LedgerOrder): boolean {
  switch (order.do) {
    case "read":
      return true;
    case "begin":
      if (ledger.runs !== null) return false;
      ledger.runs = order.runs;
      // Newer ones may be here already.
      ledger.wanted = { ...order.wanted, ...ledger.wanted };
      return true;
    case "count":
      ledger.runs = order.runs;
      return true;
    case "want":
      ledger.wanted[order.userId] = { requestId: order.requestId, deleteAfter: order.deleteAfter };
      return true;
    case "cancel": {
      // Once the date has passed it may have begun, unless everything is paused.
      const entry = ledger.wanted[order.userId] as Wanted | undefined;
      if (entry && !ledger.pausedAt && Date.parse(entry.deleteAfter) <= Date.now()) return false;
      return forget(ledger, order.userId);
    }
    case "forget":
      return forget(ledger, order.userId);
    case "pause":
      ledger.pausedAt ??= new Date().toISOString();
      return true;
    case "mailed":
      ledger.mailedOn = order.day;
      return true;
    case "resume":
      ledger.runs = order.runs;
      ledger.pausedAt = ledger.mailedOn = null;
      return true;
  }
}

function forget(ledger: Ledger, userId: string): true {
  ledger.wanted = Object.fromEntries(Object.entries(ledger.wanted).filter(([id]) => id !== userId));
  return true;
}
