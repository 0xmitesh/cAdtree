/**
 * IndexedDB convenience storage for remembered FileSystemDirectoryHandles and UI preferences.
 * One browser scope: everything is stored under plain keys, whether or not the user is signed in.
 * Signing in or out never changes what is remembered. CRITICAL: Project identity, branches, revision history, and notes live in the vault files.
 * Clearing this IndexedDB store must never destroy project state or prevent reopening a vault.
 */

import { normalizeFolderPath } from '../utils/folder-path';
import { withProjectWriterLock } from './locks';

const DB_NAME = 'cadtree_convenience_v1';
const DB_VERSION = 1;
/** No longer written; kept so existing browser databases open and "clear convenience data" empties it. */
const STORE_BINDINGS = 'project_bindings';
const STORE_PREFS = 'ui_preferences';

/** Per workspace, machine-local convenience text; not a portable filesystem binding. */
export async function saveWorkspacePath(workspaceId: string, input: string, rootHandle?: FileSystemDirectoryHandle): Promise<void> {
  const path = normalizeFolderPath(input);
  if (!isIndexedDbAvailable()) throw new Error('Browser convenience storage is unavailable. This location can only be used for this session.');
  // A listed home keeps its own copy: a copied home shares the ID and so the keys below.
  // Found first, so that both are then written in one transaction or not at all.
  const entry = rootHandle
    ? await sameFolderEntry(rootHandle, (await listRememberedHomes()).filter((home) => home.homeId === workspaceId))
    : undefined;
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, 'readwrite');
    const fail = (error: unknown) => {
      tx.abort();
      reject(error);
    };
    try {
      const store = tx.objectStore(STORE_PREFS);
      store.put(path, `windows-root:${workspaceId}`);
      // Retain the original preference keys for compatibility, including Windows paths.
      if (rootHandle) store.put(rootHandle, `windows-handle:${workspaceId}`);
      else store.delete(`windows-handle:${workspaceId}`);
      if (entry) {
        const list = store.get(HOMES);
        const last = store.get('home');
        last.onsuccess = () => {
          try {
            store.put(
              homesFrom(list.result, last.result).map((home) => (home.key === entry.key ? { ...home, address: path } : home)),
              HOMES,
            );
          } catch (error) {
            fail(error);
          }
        };
      }
    } catch (error) {
      fail(error);
    }
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Could not remember the local folder address.')); };
  });
}
/** Associates a retained pre-home path setting with its actual original location. */
export async function bindWorkspacePathToRoot(workspaceId: string, rootHandle: FileSystemDirectoryHandle): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  // Never attach an unbound old address to whichever copy happens to be selected.
  // A saved matching handle (or the original remembered access binding) is required.
  if (!await getWorkspacePath(workspaceId, rootHandle)) return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, 'readwrite');
    tx.objectStore(STORE_PREFS).put(rootHandle, `windows-handle:${workspaceId}`);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Could not remember the original path location.')); };
  });
}
export async function getWorkspacePath(workspaceId: string, rootHandle?: FileSystemDirectoryHandle): Promise<string> {
  if (!isIndexedDbAvailable()) return '';
  const db = await openDatabase();
  const saved = await new Promise<{ path: unknown; handle?: FileSystemDirectoryHandle; homes: KnownHome[] }>((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, 'readonly');
    const store = tx.objectStore(STORE_PREFS);
    const request = store.get(`windows-root:${workspaceId}`);
    const handle = store.get(`windows-handle:${workspaceId}`);
    const workspace = store.get(`workspace:${workspaceId}`);
    const home = store.get('home');
    const list = store.get(HOMES);
    tx.oncomplete = () => {
      db.close();
      const remembered =
        workspace.result?.workspaceId === workspaceId
          ? workspace.result.rootHandle
          : home.result?.homeId === workspaceId
            ? home.result.rootHandle
            : undefined;
      const homes = homesFrom(list.result, home.result).filter((entry) => entry.homeId === workspaceId);
      resolve({ path: request.result, handle: handle.result ?? remembered, homes });
    };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
  });
  let path = saved.path;
  if (rootHandle && !(saved.handle && (await sameFolder(rootHandle, saved.handle)))) {
    path = (await sameFolderEntry(rootHandle, saved.homes))?.address;
  }
  try { return typeof path === 'string' ? normalizeFolderPath(path) : ''; } catch { return ''; }
}

export interface RememberedWorkspace {
  workspaceId: string;
  name: string;
  rootHandle: FileSystemDirectoryHandle;
  /** Informational only; the project is recognised by `projectId`. */
  projectPath?: string;
  projectId?: string;
  activeBranchId?: string;
}
export async function rememberWorkspace(binding: RememberedWorkspace): Promise<void> {
  if (!isIndexedDbAvailable()) throw new Error('Browser convenience storage is unavailable. Reconnect the workspace root after reopening.');
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, 'readwrite');
    const store = tx.objectStore(STORE_PREFS);
    store.put(binding, 'workspace');
    store.put(binding, `workspace:${binding.workspaceId}`);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Could not remember workspace access.')); };
  });
}
export interface RememberedHome {
  projectName?: string;
  homeId: string;
  name: string;
  rootHandle: FileSystemDirectoryHandle;
  workspaceId?: string;
  /** Informational only; the project is recognised by `projectId`. */
  projectPath?: string;
  projectId?: string;
  activeBranchId?: string;
}
/** One entry in the list of homes this browser remembers. */
export interface KnownHome extends RememberedHome {
  /** Local list key. Copies of a home share their ID and name, so neither can serve. */
  key: string;
  /** This folder's own address, kept apart from other copies of the same home. */
  address?: string;
  /** Local timestamp (ms) when starred for quick access on the welcome page. */
  starredAt?: number;
}
const HOMES = "homes";
/** The key given to the single home remembered before there was a list. */
const FIRST_HOME = "first-home";

async function sameFolder(a: FileSystemDirectoryHandle, b: FileSystemDirectoryHandle): Promise<boolean> {
  try { return await a.isSameEntry(b); } catch { return false; }
}
const homesFrom = (list: unknown, last: unknown): KnownHome[] =>
  Array.isArray(list) ? (list as KnownHome[]) : last ? [{ ...(last as RememberedHome), key: FIRST_HOME }] : [];

/** All remembered homes, in the order they were added. A single home saved earlier appears without any user action. */
export async function listRememberedHomes(): Promise<KnownHome[]> {
  if (!isIndexedDbAvailable()) return [];
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, "readonly");
    const list = tx.objectStore(STORE_PREFS).get(HOMES);
    const last = tx.objectStore(STORE_PREFS).get("home");
    tx.oncomplete = () => {
      db.close();
      resolve(homesFrom(list.result, last.result));
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
async function sameFolderEntry(rootHandle: FileSystemDirectoryHandle, homes: KnownHome[]): Promise<KnownHome | undefined> {
  for (const home of homes)
    if (await sameFolder(rootHandle, home.rootHandle)) return home;
  return undefined;
}
/** The listed home that is this same folder on disk. */
export async function findRememberedHome(rootHandle: FileSystemDirectoryHandle): Promise<KnownHome | undefined> {
  return sameFolderEntry(rootHandle, await listRememberedHomes());
}
/** Read and write the list in one transaction; `last` replaces the last-used home (null removes it). */
async function updateHomes(
  change: (homes: KnownHome[]) => KnownHome[],
  last?: RememberedHome | null,
  discard: string[] = [],
): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, "readwrite");
    const store = tx.objectStore(STORE_PREFS);
    const list = store.get(HOMES);
    const previous = store.get("home");
    previous.onsuccess = () => {
      try {
        store.put(change(homesFrom(list.result, previous.result)), HOMES);
        if (last) store.put(last, "home");
        else if (last === null) store.delete("home");
        for (const key of discard) store.delete(key);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Could not remember home access."));
    };
  });
}
// Finding a folder in the list is asynchronous, so a transaction cannot cover find-then-write.
// One change at a time across tabs, so two saves cannot list the same folder twice.
const inTurn = <T>(task: () => Promise<T>): Promise<T> =>
  withProjectWriterLock("remembered-homes", task, { leaveWarning: false });

/** Makes this the last-used home and adds it to the list, or updates its entry when the folder is already listed. */
export async function rememberHome(binding: RememberedHome): Promise<string> {
  if (!isIndexedDbAvailable())
    throw new Error(
      "Browser convenience storage is unavailable. Select the cAdtree home again after reopening.",
    );
  return inTurn(async () => {
    const known = await findRememberedHome(binding.rootHandle);
    // The entry already holds this folder's own address; only a new entry has to look it up.
    const address = known?.address || (await getWorkspacePath(binding.homeId, binding.rootHandle));
    const key = known?.key ?? crypto.randomUUID();
    const entry: KnownHome = { ...binding, key, ...(address ? { address } : {}) };
    await updateHomes(
      (homes) =>
        homes.some((home) => home.key === key)
          ? homes.map((home) =>
              // An address saved meanwhile is the newer one; keep any local star.
              home.key === key
                ? {
                    ...entry,
                    ...(home.address ? { address: home.address } : {}),
                    ...(home.starredAt !== undefined ? { starredAt: home.starredAt } : {}),
                  }
                : home,
            )
          : [...homes, entry],
      binding,
    );
    return key;
  });
}
/** Removes one home from this browser's memory. Nothing on disk is read, changed or deleted. */
export async function forgetHome(key: string): Promise<void> {
  return inTurn(async () => {
    const homes = await listRememberedHomes();
    const gone = homes.find((home) => home.key === key);
    if (!gone) return;
    const rest = homes.filter((home) => home.key !== key);
    const last = await readPref<RememberedHome>("home");
    const wasLast = last && (await sameFolder(gone.rootHandle, last.rootHandle));
    const addressed = await readPref<FileSystemDirectoryHandle>(`windows-handle:${gone.homeId}`);
    await updateHomes(
      (current) => current.filter((home) => home.key !== key),
      wasLast ? (rest.length ? withoutListFields(rest[rest.length - 1]) : null) : undefined,
      addressed && (await sameFolder(gone.rootHandle, addressed))
        ? [`windows-root:${gone.homeId}`, `windows-handle:${gone.homeId}`]
        : [],
    );
  });
}
/** Stars or unstars one remembered home locally in this browser. */
export async function setHomeStarred(key: string, starred: boolean): Promise<void> {
  if (!isIndexedDbAvailable())
    throw new Error("Browser convenience storage is unavailable. Stars cannot be saved here.");
  return inTurn(async () => {
    const homes = await listRememberedHomes();
    if (!homes.some((home) => home.key === key)) return;
    await updateHomes((current) =>
      current.map((home) => {
        if (home.key !== key) return home;
        if (starred) return { ...home, starredAt: home.starredAt ?? Date.now() };
        const { starredAt: _starredAt, ...rest } = home;
        return rest;
      }),
    );
  });
}
const withoutListFields = ({ key: _key, address: _address, starredAt: _starredAt, ...binding }: KnownHome): RememberedHome => binding;
async function readPref<T>(key: string): Promise<T | null> {
  if (!isIndexedDbAvailable()) return null;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, "readonly");
    const request = tx.objectStore(STORE_PREFS).get(key);
    tx.oncomplete = () => {
      db.close();
      resolve((request.result as T | undefined) ?? null);
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
export async function getRememberedHome(): Promise<RememberedHome | null> {
  return readPref<RememberedHome>("home");
}
export async function getRememberedWorkspace(): Promise<RememberedWorkspace | null> {
  try { return await readPref<RememberedWorkspace>("workspace"); } catch { return null; }
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('IndexedDB is not available in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BINDINGS)) {
        db.createObjectStore(STORE_BINDINGS, { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains(STORE_PREFS)) {
        db.createObjectStore(STORE_PREFS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

export async function clearAllConvenienceMetadata(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_BINDINGS, STORE_PREFS], 'readwrite');
      tx.objectStore(STORE_BINDINGS).clear();
      tx.objectStore(STORE_PREFS).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore
  }
}

