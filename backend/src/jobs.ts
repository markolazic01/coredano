import type { Logger } from "./logger.js";

/** Runs `task` now and then every `intervalMs`, never overlapping; failures are logged. */
export function every(
  name: string,
  intervalMs: number,
  task: () => Promise<unknown>,
  logger: Logger,
): () => void {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const run = async () => {
    try {
      await task();
    } catch (err) {
      logger.warn({ job: name, err: (err as Error).message }, "background job failed");
    }
    if (!stopped) timer = setTimeout(() => void run(), intervalMs);
  };
  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
