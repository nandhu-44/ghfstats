// POST /api/queues/snapshot: called by Vercel Queues once for each job on the "ghfs-snapshot" topic
// (see experimentalTriggers in vercel.json). Takes one user's snapshot. Returning acknowledges the
// message; throwing has it retried according to retryPolicy.
import { getStore } from "../../lib/store.mjs";
import { runSnapshotJob, retryPolicy } from "../../lib/snapshot-queue.mjs";

let handler = null;

export const POST = async (request) => {
  handler ||= (await import("@vercel/queue")).handleCallback(
    async (message) => { await runSnapshotJob(await getStore(), message); },
    { retry: (error, metadata) => retryPolicy(error, metadata) },
  );
  return handler(request);
};
