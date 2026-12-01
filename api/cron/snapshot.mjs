// Daily snapshots. One function with two entry points, because Vercel's Hobby plan allows at most
// 12 functions per deployment:
//
// GET  /api/cron/snapshot  run daily by Vercel Cron (see vercel.json). On Vercel it publishes one job
//                          per signed-in user to Vercel Queues. Elsewhere (or with GHFS_SNAPSHOT_QUEUE=off),
//                          and for any jobs the queue wouldn't take, it snapshots users itself, oldest
//                          first, until the time budget runs out; anyone left over goes first next time.
// POST /api/cron/snapshot  called by Vercel Queues once per job on the "ghfs-snapshot" topic (see
//                          experimentalTriggers in vercel.json). Takes that one user's snapshot; returning
//                          acknowledges the message, throwing has it retried according to retryPolicy.
import { env, signInConfigured, snapshotQueueEnabled } from "../../lib/config.mjs";
import { safeEqual } from "../../lib/crypto.mjs";
import { fail, handle, json } from "../../lib/http.mjs";
import { ReauthError, takeSnapshot } from "../../lib/snapshot.mjs";
import { enqueueSnapshots, retryPolicy, runSnapshotJob } from "../../lib/snapshot-queue.mjs";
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
  const result = { ok: true, mode: useQueue ? "queue" : "inline", total: users.length, queued: 0, done: 0, changes: 0, reauth: 0, failed: 0, left: 0 };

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

let queueHandler = null;

export const POST = async (request) => {
  queueHandler ||= (await import("@vercel/queue")).handleCallback(
    async (message) => { await runSnapshotJob(await getStore(), message); },
    { retry: (error, metadata) => retryPolicy(error, metadata) },
  );
  return queueHandler(request);
};
