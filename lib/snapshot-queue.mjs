// Daily snapshots through Vercel Queues. The daily cron job only publishes one message per user
// (enqueueSnapshots); Vercel then sends each one to api/queues/snapshot.mjs, in parallel, and
// retries failures (runSnapshotJob, retryPolicy). See docs/self-hosting.md "Daily snapshots".
import { sign, unsign } from "./crypto.mjs";
import { ReauthError, takeSnapshot } from "./snapshot.mjs";

export const TOPIC = "ghfs-snapshot";
const BATCH = 100;               // sendBatch takes at most 100 messages
const BATCH_SPACING_SEC = 5;     // spread deliveries out a little: batch n becomes visible after n * 5 seconds
const RETENTION_SEC = 6 * 3600;  // a job not done within 6 hours is dropped; tomorrow's run picks the user up
export const MAX_DELIVERIES = 4;
const MAX_JOB_AGE_MS = 2 * 86400e3;
const DUE_AFTER_MS = 20 * 3600e3;  // the cron job only queues users not snapshotted in the last 20 hours
const SKIP_WINDOW_MS = 3600e3;     // a job is done if the user was snapshotted after (queued time - 1 hour)

/**
 * Whether a user needs a daily snapshot. Jobs carry no idempotency key (it doubles the cost of each
 * send), so this is what keeps a second cron call on the same day from queuing everyone again.
 */
export function isDue(user, now = Date.now()) {
  return !user.lastSnapshotAt || now - new Date(user.lastSnapshotAt).getTime() >= DUE_AFTER_MS;
}

let override = null;
/** Tests only: replace @vercel/queue with an object that has sendBatch(topic, messages, options). */
export function setQueueForTests(q) { override = q; }
const queue = async () => override || import("@vercel/queue");

/**
 * Jobs are signed with AUTH_SECRET. A queue callback carries the message in the request itself,
 * so the signature is what stops a forged request from making ghfstats snapshot someone.
 */
export function makeJob(userId, at) {
  return { job: sign(`snap:${Number(userId)}:${at.getTime()}`) };
}

export function readJob(payload, now = Date.now()) {
  const value = payload && typeof payload.job === "string" ? unsign(payload.job) : null;
  const m = value && /^snap:(\d+):(\d+)$/.exec(value);
  if (!m) return null;
  const at = Number(m[2]);
  if (at > now + 5 * 60e3 || now - at > MAX_JOB_AGE_MS) return null;
  return { userId: Number(m[1]), at: new Date(at) };
}

/**
 * Publishes a snapshot job for each user. Returns the users whose jobs couldn't be published,
 * so the caller can snapshot them directly instead.
 */
export async function enqueueSnapshots(users, now = new Date()) {
  const { sendBatch } = await queue();
  let queued = 0;
  const failed = [];
  for (let i = 0; i < users.length; i += BATCH) {
    const chunk = users.slice(i, i + BATCH);
    const messages = chunk.map((u) => ({
      payload: makeJob(u.id, now),
      retentionSeconds: RETENTION_SEC,
      delaySeconds: (i / BATCH) * BATCH_SPACING_SEC,
    }));
    try {
      const results = await sendBatch(TOPIC, messages);
      results.forEach((r, j) => { if (r.status === "failed") failed.push(chunk[j]); else queued++; });
    } catch (e) {
      console.error("enqueue failed:", e.message);
      failed.push(...chunk);
    }
  }
  return { queued, failed };
}

/**
 * Handles one snapshot job. Returns a status string; throws to have the message retried.
 * Delivery is at least once, and two cron calls a few minutes apart can queue a user twice, so a job
 * is skipped when the user was snapshotted since an hour before it was queued: by another job,
 * a duplicate delivery or a manual sync. (Users are only queued when their last snapshot is 20 hours old.)
 */
export async function runSnapshotJob(store, payload) {
  const job = readJob(payload);
  if (!job) { console.warn("snapshot job rejected: bad or expired signature"); return "invalid"; }
  const user = await store.getUser(job.userId);
  if (!user) return "gone";
  if (user.needsReauth) return "reauth";
  if (user.lastSnapshotAt && new Date(user.lastSnapshotAt).getTime() >= job.at.getTime() - SKIP_WINDOW_MS) return "done";
  try {
    const r = await takeSnapshot(store, user);
    console.log("snapshot", JSON.stringify({ user: user.id, changes: r.events.length }));
    return "ok";
  } catch (e) {
    if (e instanceof ReauthError) return "reauth";
    console.error(`Snapshot failed for user ${user.id}:`, e.message);
    if (e.name === "GitHubError") await store.setStatus(user.id, { lastError: e.message }).catch(() => {});
    throw e;
  }
}

/** When to try a failed job again: after GitHub's rate limit resets, otherwise 1, 4 and 16 minutes; then give up. */
export function retryPolicy(error, metadata, now = Date.now()) {
  if (error && error.permanent) return { acknowledge: true };
  if ((metadata.deliveryCount || 1) >= MAX_DELIVERIES) return { acknowledge: true };
  if (error && error.rateLimited && error.reset) {
    return { afterSeconds: Math.min(3600, Math.max(60, Math.ceil(error.reset - now / 1000) + 30)) };
  }
  return { afterSeconds: Math.min(1800, 60 * 4 ** ((metadata.deliveryCount || 1) - 1)) };
}
