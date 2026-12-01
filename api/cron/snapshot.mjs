// GET /api/cron/snapshot: run daily by Vercel Cron (see vercel.json).
//
// On Vercel it publishes one job per signed-in user to Vercel Queues, and api/queues/snapshot.mjs
// takes the snapshots in parallel, with retries. Elsewhere (or with GHFS_SNAPSHOT_QUEUE=off), and for
// any jobs the queue wouldn't take, it snapshots users itself, oldest first, until the time budget
// runs out; anyone left over goes first next time.
import { env, signInConfigured, snapshotQueueEnabled } from "../../lib/config.mjs";
import { safeEqual } from "../../lib/crypto.mjs";
import { fail, handle, json } from "../../lib/http.mjs";
import { ReauthError, takeSnapshot } from "../../lib/snapshot.mjs";
import { enqueueSnapshots, isDue } from "../../lib/snapshot-queue.mjs";
import { getStore } from "../../lib/store.mjs";

const BUDGET_MS = 240e3;
const INLINE_LIMIT = 500;     // users one function call can try to snapshot itself
const QUEUE_LIMIT = 50000;    // users one run can queue

export const GET = handle(async (request) => {
  const secret = env("CRON_SECRET");
  if (!secret) return fail(503, "CRON_SECRET isn't set.");
  if (!safeEqual(request.headers.get("authorization") || "", `Bearer ${secret}`)) return fail(401, "Unauthorized.");
  if (!signInConfigured()) return json({ ok: true, skipped: "sign-in not configured" });

  const started = Date.now();
  const store = await getStore();
  // Follow-limit records are only needed for 24 hours; keep two days, then delete them.
  await store.pruneActions(new Date(started - 2 * 86400e3)).catch((e) => console.warn("prune skipped", e.message));

  const useQueue = snapshotQueueEnabled();
  let users = await store.listUsersForCron(useQueue ? QUEUE_LIMIT : INLINE_LIMIT);
  let fresh = 0;
  if (useQueue) {
    // Only users not snapshotted in the last 20 hours, so a second call on the same day queues nobody twice.
    const due = users.filter((u) => isDue(u, started));
    fresh = users.length - due.length;
    users = due;
  }
  const result = { ok: true, mode: useQueue ? "queue" : "inline", total: users.length, fresh, queued: 0, done: 0, changes: 0, reauth: 0, failed: 0, left: 0 };

  if (useQueue) {
    const { queued, failed } = await enqueueSnapshots(users, new Date(started));
    result.queued = queued;
    users = failed.slice(0, INLINE_LIMIT); // whatever the queue refused, try here instead
    if (failed.length) console.warn(`queue refused ${failed.length} jobs; snapshotting them directly`);
  }

  let tried = 0;
  for (const user of users) {
    if (Date.now() - started > BUDGET_MS) break;
    tried++;
    try {
      const r = await takeSnapshot(store, user);
      result.done++;
      result.changes += r.events.length;
    } catch (e) {
      if (e instanceof ReauthError) { result.reauth++; continue; }
      result.failed++;
      console.error(`Snapshot failed for user ${user.id}:`, e.message);
      if (e.name === "GitHubError") await store.setStatus(user.id, { lastError: e.message }).catch(() => {});
    }
  }
  result.left = result.total - result.queued - tried;
  console.log("cron snapshot", JSON.stringify(result));
  return json(result);
});
