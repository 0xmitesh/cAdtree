/**
 * Coordinates single-writer mutations per project ID across same-origin browser tabs
 * using the Web Locks API, with an in-process async mutex queue fallback for
 * deterministic serialization inside the same JavaScript context / Node test runner.
 */

const inProcessQueues = new Map<string, Promise<unknown>>();

/**
 * Proof that the caller is running inside `withProjectWriterLock` for `projectId`.
 * Only this module can create one (the class is not exported, and its private
 * field makes the type nominal), and it counts as held only until that lock's
 * callback settles.
 */
class HeldProjectWriterLock {
  readonly #brand = true;
  constructor(readonly projectId: string) {
    void this.#brand;
  }
}
export type ProjectWriterLock = HeldProjectWriterLock;

const heldLocks = new WeakSet<HeldProjectWriterLock>();

/** The label the lock's current in-process holder gave, so a waiter can say what it waits for. */
const activeHolderLabels = new Map<string, string>();

/** Holder label the Drive backup uses, so a waiting Save can say it waits for the backup. */
export const DRIVE_BACKUP_LOCK_HOLDER = 'drive-backup';

/** Writes asked for in this tab and not settled yet, running or queued. */
let pendingWrites = 0;

export const isWriting = (): boolean => pendingWrites > 0;

/** Counts `fn` as a write, so closing the tab while it runs asks first (see useLeaveWarning). */
export async function whileWriting<T>(fn: () => Promise<T>): Promise<T> {
  pendingWrites++;
  try {
    return await fn();
  } finally {
    pendingWrites--;
  }
}

export type ProjectWriterLockOptions = {
  /** Names this holder (for example `drive-backup`) so a waiting caller can tell the user why it waits. */
  holder?: string;
  /**
   * Called once, before queueing, when the lock is already held or queued in this tab.
   * `holder` is the label the current holder gave, if any. Display only: never changes locking.
   */
  onWait?: (holder: string | undefined) => void;
  /** `false` for data cAdtree can rebuild: closing the tab then does not ask. Display only. */
  leaveWarning?: boolean;
};

/** Throws unless `lock` is a currently held writer lock for `projectId`. */
export function assertHoldsProjectWriterLock(lock: ProjectWriterLock, projectId: string): void {
  if (!(lock instanceof HeldProjectWriterLock) || !heldLocks.has(lock) || lock.projectId !== projectId) {
    throw new Error('The project writer lock for this project is not held. Nothing was written.');
  }
}

async function acquireInProcessLock<T>(lockName: string, fn: () => Promise<T>): Promise<T> {
  const previous = inProcessQueues.get(lockName) ?? Promise.resolve();
  let release!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const chained = previous.then(() => currentGate);
  inProcessQueues.set(lockName, chained);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (inProcessQueues.get(lockName) === chained) {
      inProcessQueues.delete(lockName);
    }
  }
}

export async function withProjectWriterLock<T>(
  projectId: string,
  fn: (lock: ProjectWriterLock) => Promise<T>,
  options?: ProjectWriterLockOptions
): Promise<T> {
  if (!projectId || typeof projectId !== 'string') {
    throw new Error('Valid projectId is required to acquire writer lock.');
  }
  const lockName = `cadtree-writer-lock:${projectId}`;

  const webLocks =
    typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function'
      ? navigator.locks
      : null;
  const markerPrefix = 'cadtree-lock-holder:';
  const markerName = options?.holder ? `${markerPrefix}${options.holder}:${projectId}` : null;
  let acquired = false;
  const notifyWait = (holder: string | undefined) => {
    if (acquired || !options?.onWait) return;
    try {
      options.onWait(holder);
    } catch {
      // Display hook only: it must never affect locking.
    }
  };
  if (options?.onWait) {
    if (inProcessQueues.has(lockName)) {
      notifyWait(activeHolderLabels.get(lockName));
    } else if (webLocks && typeof webLocks.query === 'function') {
      // Another tab may hold it: look (display only, never delays the request below).
      void webLocks
        .query()
        .then((snapshot) => {
          if (!(snapshot.held ?? []).some((held) => held.name === lockName)) return;
          const marker = (snapshot.held ?? []).find(
            (held) => held.name?.startsWith(markerPrefix) && held.name.endsWith(`:${projectId}`)
          );
          notifyWait(marker?.name?.slice(markerPrefix.length, -(projectId.length + 1)));
        })
        .catch(() => undefined);
    }
  }

  const holding = async (): Promise<T> => {
    acquired = true;
    const lock = new HeldProjectWriterLock(projectId);
    heldLocks.add(lock);
    if (options?.holder) activeHolderLabels.set(lockName, options.holder);
    // Cross-tab marker so a waiting tab can tell who holds the writer lock. Nobody else requests it.
    let releaseMarker: (() => void) | null = null;
    if (markerName && webLocks) {
      await new Promise<void>((resolve) => {
        void webLocks
          .request(markerName, { mode: 'exclusive' }, () => {
            resolve();
            return new Promise<void>((release) => {
              releaseMarker = release;
            });
          })
          .catch(() => resolve());
      });
    }
    try {
      return await fn(lock);
    } finally {
      heldLocks.delete(lock);
      if (options?.holder) activeHolderLabels.delete(lockName);
      (releaseMarker as (() => void) | null)?.();
    }
  };

  const queued = () =>
    acquireInProcessLock(lockName, async () => {
      if (
        typeof navigator !== 'undefined' &&
        navigator.locks &&
        typeof navigator.locks.request === 'function'
      ) {
        return navigator.locks.request(lockName, { mode: 'exclusive' }, async () => {
          return holding();
        });
      }
      return holding();
    });
  return options?.leaveWarning === false ? queued() : whileWriting(queued);
}
