// POST /api/queues/snapshot: called by Vercel Queues once for each job on the "ghfs-snapshot" topic.
// The queue trigger in vercel.json makes this function private: only Vercel's queue service can
// call it, and it can't be reached from the internet (jobs are signed as well, see lib/snapshot-queue.mjs).
// Takes one user's snapshot. Returning acknowledges the message; throwing has it retried per retryPolicy.
import { getStore } from "../../lib/store.mjs";
import { retryPolicy, runSnapshotJob } from "../../lib/snapshot-queue.mjs";

let handler = null;

export const POST = async (request) => {
  handler ||= (await import("@vercel/queue")).handleCallback(
    async (message) => { await runSnapshotJob(await getStore(), message); },
    { retry: (error, metadata) => retryPolicy(error, metadata) },
  );
  return handler(request);
};
