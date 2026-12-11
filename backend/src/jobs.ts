import type { Logger } from "./logger.js";

/** A job's outcome: "empty" (nothing to read yet, e.g. a fresh devnet) is retried like a failure. */
export type JobOutcome = "ok" | "empty";

/** First retry after a failed or empty run (JOB-1); doubled per miss, up to the interval. */
export const RETRY_MS = 10_000;

/**
 * The wait before the next run. After a success the full interval; after `misses` failed or empty
 * runs in a row, RETRY_MS doubled per miss, never more than the interval.
 */
export function nextDelay(misses: number, intervalMs: number, retryMs = RETRY_MS): number {
  if (misses <= 0) return intervalMs;
  return Math.min(intervalMs, retryMs * 2 ** Math.min(misses - 1, 30));
}

/** Runs `task` now and then every `intervalMs`, never overlapping; misses are retried sooner. */
export function every(
  name: string,
  intervalMs: number,
  task: () => Promise<JobOutcome>,
  logger: Logger,
  retryMs = RETRY_MS,
): () => void {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let misses = 0;
  const run = async () => {
    try {
      misses = (await task()) === "ok" ? 0 : misses + 1;
    } catch (err) {
      misses++;
      logger.warn({ job: name, err: (err as Error).message }, "background job failed");
    }
    if (!stopped) timer = setTimeout(() => void run(), nextDelay(misses, intervalMs, retryMs));
  };
  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
