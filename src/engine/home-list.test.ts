import "fake-indexeddb/auto";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { nativeDirectory } from "../../tests/native-fs";
import { InMemoryFileSystemAdapter } from "./fs-adapter";
import {
  clearAllConvenienceMetadata,
  forgetHome,
  getRememberedHome,
  getWorkspacePath,
  listRememberedHomes,
  rememberHome,
  saveWorkspacePath,
  setHomeStarred,
} from "./idb-store";

beforeEach(clearAllConvenienceMetadata);

const folder = (name: string) => new InMemoryFileSystemAdapter(name);
const binding = (disk: InMemoryFileSystemAdapter, homeId = `home-${disk.name}`) => ({
  homeId,
  name: disk.name,
  rootHandle: nativeDirectory(disk),
});
const names = async () => (await listRememberedHomes()).map((home) => home.name);

/** What the browser held before there was a list: only the `home` key. */
async function saveSingleHome(value: object) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("cadtree_convenience_v1", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("project_bindings", { keyPath: "projectId" });
      request.result.createObjectStore("ui_preferences");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve) => {
    const tx = db.transaction("ui_preferences", "readwrite");
    tx.objectStore("ui_preferences").put(value, "home");
    tx.oncomplete = () => resolve();
  });
  db.close();
}

test("the single home saved earlier is listed with its last project and stays listed when another is added", async () => {
  const first = folder("First");
  await saveSingleHome({ ...binding(first), workspaceId: "workspace-1", projectId: "proj-1" });
  assert.deepEqual(await names(), ["First"]);
  assert.equal((await listRememberedHomes())[0].projectId, "proj-1");
  await rememberHome(binding(folder("Second")));
  assert.deepEqual(await names(), ["First", "Second"]);
  assert.equal((await listRememberedHomes())[0].projectId, "proj-1");
  assert.equal((await getRememberedHome())?.name, "Second");
});

test("the same folder is listed once; a copy of a home is listed apart with its own address", async () => {
  const original = folder("Cadtree");
  const copy = folder("Cadtree");
  await saveWorkspacePath("home-same", "D:\\Original", nativeDirectory(original));
  await rememberHome(binding(original, "home-same"));
  await rememberHome({ ...binding(original, "home-same"), workspaceId: "workspace-1" });
  assert.equal((await listRememberedHomes()).length, 1);
  assert.equal((await listRememberedHomes())[0].workspaceId, "workspace-1");

  await saveWorkspacePath("home-same", "E:\\Copy", nativeDirectory(copy));
  await rememberHome(binding(copy, "home-same"));
  assert.equal((await listRememberedHomes()).length, 2);
  assert.equal(await getWorkspacePath("home-same", nativeDirectory(original)), "D:\\Original");
  assert.equal(await getWorkspacePath("home-same", nativeDirectory(copy)), "E:\\Copy");

  // Editing the address of one never moves the other.
  await saveWorkspacePath("home-same", "F:\\Original moved", nativeDirectory(original));
  assert.equal(await getWorkspacePath("home-same", nativeDirectory(copy)), "E:\\Copy");
  assert.equal(await getWorkspacePath("home-same", nativeDirectory(original)), "F:\\Original moved");
});

test("quick repeated saves of one folder do not list it twice", async () => {
  const disk = folder("Cadtree");
  await Promise.all([rememberHome(binding(disk)), rememberHome(binding(disk)), rememberHome(binding(disk))]);
  assert.equal((await listRememberedHomes()).length, 1);
});

test("forgetting removes only that home from the browser and leaves its files alone", async () => {
  const kept = folder("Kept");
  const gone = folder("Gone");
  await gone.writeFileText(["part.txt"], "geometry");
  await rememberHome(binding(kept));
  await saveWorkspacePath("home-Gone", "D:\\Gone", nativeDirectory(gone));
  await rememberHome(binding(gone));
  const entry = (await listRememberedHomes()).find((home) => home.name === "Gone")!;
  await forgetHome(entry.key);
  assert.deepEqual(await names(), ["Kept"]);
  assert.equal((await getRememberedHome())?.name, "Kept");
  assert.equal(await getWorkspacePath("home-Gone", nativeDirectory(gone)), "");
  assert.equal(await gone.readFileText(["part.txt"]), "geometry");

  await forgetHome((await listRememberedHomes())[0].key);
  assert.deepEqual(await names(), []);
  assert.equal(await getRememberedHome(), null);
});

test("a failed address save leaves the earlier address everywhere", async () => {
  const disk = folder("Cadtree");
  await saveWorkspacePath("home-Cadtree", "D:\\Before", nativeDirectory(disk));
  await rememberHome(binding(disk));
  const store = Object.getPrototypeOf(
    await new Promise((resolve) => {
      const request = indexedDB.open("cadtree_convenience_v1");
      request.onsuccess = () => {
        const db = request.result;
        resolve(db.transaction("ui_preferences").objectStore("ui_preferences"));
        db.close();
      };
    }),
  ) as IDBObjectStore;
  const put = store.put;
  store.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (key === "homes") throw new Error("The list could not be written.");
    return put.call(this, value, key);
  };
  try {
    await assert.rejects(saveWorkspacePath("home-Cadtree", "E:\\After", nativeDirectory(disk)));
  } finally {
    store.put = put;
  }
  assert.equal(await getWorkspacePath("home-Cadtree", nativeDirectory(disk)), "D:\\Before");
  assert.equal((await listRememberedHomes())[0].address, "D:\\Before");
});

test("saving a home waits while another tab is changing the list", async () => {
  let release!: () => void;
  let held!: () => void;
  const holding = new Promise<void>((resolve) => (held = resolve));
  // The lock another tab would hold.
  const otherTab = navigator.locks.request("cadtree-writer-lock:remembered-homes", () => {
    held();
    return new Promise<void>((resolve) => (release = resolve));
  });
  await holding;
  let saved = false;
  const save = rememberHome(binding(folder("Cadtree"))).then(() => (saved = true));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(saved, false);
  release();
  await Promise.all([otherTab, save]);
  assert.deepEqual(await names(), ["Cadtree"]);
});

test("home stars persist locally across rememberHome updates and disappear on forget or clear", async () => {
  const first = folder("First");
  const second = folder("Second");
  await saveSingleHome(binding(first));
  await rememberHome(binding(second));

  const listed = await listRememberedHomes();
  assert.equal(listed.length, 2);
  await setHomeStarred(listed[0].key, true);
  await setHomeStarred(listed[1].key, true);

  let after = await listRememberedHomes();
  assert.ok(after[0].starredAt !== undefined);
  assert.ok(after[1].starredAt !== undefined);

  // Re-remembering a home (e.g. reopening or saving a project) preserves its star.
  await rememberHome({ ...binding(first), workspaceId: "workspace-1" });
  after = await listRememberedHomes();
  assert.ok(after[0].starredAt !== undefined);
  assert.equal(after[0].workspaceId, "workspace-1");

  // Unstarring only removes the star from that home.
  await setHomeStarred(after[0].key, false);
  after = await listRememberedHomes();
  assert.equal(after[0].starredAt, undefined);
  assert.ok(after[1].starredAt !== undefined);

  // Forgetting or clearing convenience data clears stars locally without touching disk.
  await forgetHome(after[1].key);
  assert.deepEqual(await names(), ["First"]);
  await setHomeStarred(after[0].key, true);
  await clearAllConvenienceMetadata();
  assert.deepEqual(await listRememberedHomes(), []);
});
