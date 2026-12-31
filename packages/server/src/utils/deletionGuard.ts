import type { Env } from "../index";
import type { DbService } from "../services/db";
import type { Ledger } from "../durable-objects/deletionLedger";
import { getAddress } from "../getEmail";
import { auditAs } from "./audit";
import { askLedger } from "./deletionLedger";
import { deletionsPaused, OWNER, sendEmail } from "./email";
import { hasSignIn } from "./deleteSignIn";
import { wait } from "./wait";

// Nobody may lose their account after changing their mind, not even when the database is
// restored to a moment before they did. So each deletion that people ask for is recorded
// twice: in the database, and outside it in a Durable Object (deletionLedger.ts), which a restore leaves
// alone. An account is only deleted if both agree. If they don't, or if the database is
// behind on the number of runs, it was probably restored: then all deletions stop until
// an admin has looked at it.

const DAY_MS = 24 * 60 * 60 * 1000;
// Somebody may be asking or cancelling just now, which changes one after the other.
const LOOK_AGAIN_MS = 1000;

type Bindings = Env["Bindings"];

/** Where the two records differ. */
async function compare(db: DbService, ledger: Ledger) {
  const requests = await db.scheduledDeletions();
  const inDatabase = new Set(requests.map((r) => r.id));
  const inLedger = new Set(Object.values(ledger.wanted).map((w) => w.requestId));
  const missing = Object.entries(ledger.wanted).filter(([, w]) => !inDatabase.has(w.requestId));
  const lost = [];
  for (const [clerkUserId, wanted] of missing) {
    lost.push({ clerkUserId, ...wanted, isDeleted: await db.wasDeleted(clerkUserId) });
  }
  return {
    /** Only in the database: cancelled, or deleted, after the moment it was restored to. */
    cameBack: requests.filter((r) => !inLedger.has(r.id)),
    /** Only outside it: asked for after that moment. */
    lost: lost.filter((l) => !l.isDeleted),
    /** Deleted, but the ledger wasn't told. */
    done: lost.filter((l) => l.isDeleted),
  };
}

async function compareTwice(env: Bindings, db: DbService) {
  const first = await compare(db, (await askLedger(env, { do: "read" })).ledger);
  if (!first.cameBack.length && !first.lost.length) return first;
  await wait(LOOK_AGAIN_MS);
  const again = await compare(db, (await askLedger(env, { do: "read" })).ledger);
  const same = <T extends { clerkUserId: string }>(now: T[], before: T[]) =>
    now.filter((n) => before.some((b) => b.clerkUserId === n.clerkUserId));
  return { ...again, cameBack: same(again.cameBack, first.cameBack), lost: same(again.lost, first.lost) };
}

/**
 * Whether accounts may be deleted now. If the database looks restored, it pauses all
 * deletions and says so by email, once a day. Throws if it can't tell.
 */
export async function mayDelete(env: Bindings, db: DbService): Promise<boolean> {
  let { ledger } = await askLedger(env, { do: "read" });
  const runs = await db.getGuardRuns();
  if (ledger.runs === null && runs === 0) {
    // The first time ever: take over what is waiting already.
    const wanted = Object.fromEntries(
      (await db.scheduledDeletions()).map((r) => [r.clerkUserId, { requestId: r.id, deleteAfter: r.deleteAfter.toISOString() }])
    );
    ({ ledger } = await askLedger(env, { do: "begin", runs: 0, wanted }));
  }
  if (!ledger.pausedAt) {
    const { cameBack, lost, done } = await compareTwice(env, db);
    // One ahead is a run that stopped halfway.
    const inStep = ledger.runs !== null && (runs === ledger.runs || runs === ledger.runs + 1);
    if (inStep && !cameBack.length && !lost.length) {
      for (const { clerkUserId } of done) await askLedger(env, { do: "forget", userId: clerkUserId });
      return true;
    }
    ({ ledger } = await askLedger(env, { do: "pause" }));
    auditAs("guard", "deletions.pause", { runs, expected: ledger.runs, cameBack: cameBack.length, lost: lost.length });
  }
  await tellOwner(env, db, ledger);
  return false;
}

async function tellOwner(env: Bindings, db: DbService, ledger: Ledger) {
  const day = new Date().toISOString().slice(0, 10);
  if (ledger.mailedOn === day) return;
  const { cameBack, lost } = await compare(db, ledger);
  const sent = await sendEmail(env, OWNER, `paused-${ledger.pausedAt ?? ""}-${day}`, deletionsPaused(cameBack.length, lost.length));
  if (sent) await askLedger(env, { do: "mailed", day });
}

/** Counts a run of the job, in both places. */
export async function countRun(env: Bindings, db: DbService): Promise<void> {
  const { ledger } = await askLedger(env, { do: "read" });
  const runs = (ledger.runs ?? 0) + 1;
  await db.setGuardRuns(runs);
  await askLedger(env, { do: "count", runs });
}

/** Whether both records say that this account is to be deleted, for this request. */
export async function isStillWanted(env: Bindings, clerkUserId: string, requestId: string): Promise<boolean> {
  const { ledger } = await askLedger(env, { do: "read" });
  const wanted = ledger.wanted[clerkUserId] as Ledger["wanted"][string] | undefined;
  return !ledger.pausedAt && wanted?.requestId === requestId && Date.parse(wanted.deleteAfter) <= Date.now();
}

/** For the Admin page: whether deletions are paused, and what resuming would do. */
export async function describePause(env: Bindings, db: DbService) {
  await mayDelete(env, db);
  const { ledger } = await askLedger(env, { do: "read" });
  if (!ledger.pausedAt) return { pausedAt: null, cameBack: [], lost: [] };
  const { cameBack, lost } = await compareTwice(env, db);
  return {
    pausedAt: ledger.pausedAt,
    // Deleting an account starts with its sign-in. So if that's still there, they cancelled.
    cameBack: await Promise.all(cameBack.map(async (r) => ({ ...r, hasSignIn: await hasSignIn(r.clerkUserId, env.CLERK_SECRET_KEY) }))),
    lost: await Promise.all(lost.map(async (l) => ({ ...l, email: await getAddress(env, db, l.clerkUserId) }))),
  };
}

/**
 * Makes the two records agree again and allows deletions. Who cancelled keeps their
 * account. Returns false, with nothing changed, if Clerk can't say who did.
 */
export async function resumeDeletions(env: Bindings, db: DbService): Promise<boolean> {
  const { pausedAt, cameBack, lost } = await describePause(env, db);
  if (!pausedAt) return true;
  if (cameBack.some((r) => r.hasSignIn === null)) return false;
  for (const { id, clerkUserId, deleteAfter, hasSignIn: cancelled } of cameBack) {
    if (cancelled) await db.removeDeletionRequest(id);
    else await askLedger(env, { do: "want", userId: clerkUserId, requestId: id, deleteAfter: deleteAfter.toISOString() });
  }
  // The app didn't show these people that their account will be deleted. Leave them a day.
  const soonest = Date.now() + DAY_MS;
  for (const { clerkUserId, requestId, deleteAfter, email } of lost) {
    const date = new Date(Math.max(Date.parse(deleteAfter), soonest));
    await askLedger(env, { do: "want", userId: clerkUserId, requestId, deleteAfter: date.toISOString() });
    await db.putBackDeletion({ id: requestId, clerkUserId, email, deleteAfter: date });
  }
  const { ledger } = await askLedger(env, { do: "read" });
  const runs = (ledger.runs ?? 0) + 1;
  await db.setGuardRuns(runs);
  await askLedger(env, { do: "resume", runs });
  return true;
}
