/**
 * Storing several files of one save at the same time. The browser takes a fixed time to close every file it
 * writes, however small, and those waits overlap well. Each file still goes through its own write and checks.
 */
export const SAVE_FILES_AT_ONCE = 8;
/** Sizes of the files being stored together. A file larger than this is stored on its own. */
export const SAVE_BYTES_AT_ONCE = 256 * 1024 * 1024;

export interface SavePoolOptions<T> {
  /** Items with the same key have the same content and are never run together. */
  keyOf: (item: T) => string;
  sizeOf: (item: T) => number;
  signal?: AbortSignal;
}

/**
 * Runs `run` for every item, starting them in order, within the two limits above. After the first failure or
 * a cancel nothing new starts. It settles only when everything it started has settled, so no write is still
 * running when the caller leaves the project's writer lock. It resolves only if every item ran.
 */
export async function runSavePool<T>(
  items: readonly T[],
  { keyOf, sizeOf, signal }: SavePoolOptions<T>,
  run: (item: T) => Promise<void>,
): Promise<void> {
  const sameContent = new Map<string, T[]>();
  for (const item of items) {
    const group = sameContent.get(keyOf(item));
    if (group) group.push(item);
    else sameContent.set(keyOf(item), [item]);
  }

  let failure: { error: unknown } | undefined;
  let runningBytes = 0;
  const running = new Set<Promise<void>>();
  const stopped = () => Boolean(failure) || Boolean(signal?.aborted);

  for (const group of sameContent.values()) {
    const size = sizeOf(group[0]);
    while (
      !stopped() &&
      running.size > 0 &&
      (running.size >= SAVE_FILES_AT_ONCE || runningBytes + size > SAVE_BYTES_AT_ONCE)
    ) {
      await Promise.race(running);
    }
    if (stopped()) break;
    runningBytes += size;
    const task: Promise<void> = (async () => {
      try {
        for (const item of group) {
          if (stopped()) return;
          await run(item);
        }
      } catch (error) {
        failure ??= { error };
      } finally {
        runningBytes -= size;
      }
    })().then(() => {
      running.delete(task);
    });
    running.add(task);
  }

  await Promise.all(running);
  if (failure) throw failure.error;
  if (signal?.aborted) throw new DOMException('Saving was cancelled.', 'AbortError');
}
