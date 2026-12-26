// A save stores several files at once. These hold what must stay true while it does: the records come after
// every object, a failure, cancel or stop leaves the states a one-at-a-time save could leave, and nothing
// keeps writing after the save has ended.
import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryFileSystemAdapter } from './fs-adapter';
import { initializeProjectVault, openExistingVault } from './vault-service';
import { captureRevision } from './revision-service';
import { getObjectPathSegments, verifyStoredObject } from './object-store';
import { enumerateWorkingFolder } from './scanner';
import { hashString } from './hash';
import { SAVE_FILES_AT_ONCE } from './save-pool';
import type { CaptureRevisionInput, ProgressUpdate } from './types';

const input: CaptureRevisionInput = { branchId: 'branch-main', summary: 'Assembly', notes: { problem: '', modification: '', observations: '' } };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const nameOf = (i: number) => `part${String(i).padStart(2, '0')}.sldprt`;

async function fixture(contents: string[]) {
  const working = new InMemoryFileSystemAdapter('Main'), vault = new InMemoryFileSystemAdapter('Vault');
  await initializeProjectVault(working, vault, 'Assembly');
  for (const [i, text] of contents.entries()) await working.writeFileText([nameOf(i)], text);
  return { working, vault };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const distinct = (n: number) => Array.from({ length: n }, (_, i) => `geometry ${i}`);
const save = (f: Fixture, extra: Partial<CaptureRevisionInput> = {}) => captureRevision(f.working, f.vault, { ...input, ...extra });
const isObject = (path: string) => path.startsWith('Vault/objects/');
const isStaged = (path: string) => path.startsWith('Vault/staging/') && path.endsWith('.tmp');

/** Every object the saved version names holds the right bytes, and nothing is left staged. */
async function assertSavedWhole(f: Fixture, expectedFiles: number) {
  const state = await openExistingVault(f.vault);
  assert.equal(state.revisions.length, 1);
  const { files } = state.revisions[0].manifest;
  assert.equal(files.length, expectedFiles);
  assert.deepEqual(files.map((file) => file.path), files.map((file) => file.path).sort((a, b) => a.localeCompare(b)));
  for (const file of files) assert.deepEqual(await verifyStoredObject(f.vault, file.sha256, file.size), { valid: true });
}

const vaultFiles = async (f: Fixture) => (await enumerateWorkingFolder(f.vault)).files.map((file) => file.path);

test('several files are stored at once, never more than the limit', async () => {
  const f = await fixture(distinct(30));
  let now = 0, most = 0;
  f.vault.setHooks({
    onBeforeWrite: async (path) => { if (isStaged(path)) { most = Math.max(most, ++now); await pause(5); } },
    onAfterWrite: (path) => { if (isObject(path)) now--; },
  });
  await save(f);
  assert.equal(most, SAVE_FILES_AT_ONCE);
  await assertSavedWhole(f, 30);
});

test('no record is written until every object is stored and checked', async () => {
  const contents = distinct(30), f = await fixture(contents);
  const unfinished = new Set<string>();
  let records = 0;
  f.vault.setHooks({
    onBeforeWrite: async (path) => {
      // Uneven delays, so files finish out of order.
      if (isObject(path) || isStaged(path)) { unfinished.add(path); await pause((path.charCodeAt(path.length - 6) % 7) * 3); }
      else if (path.startsWith('Vault/revisions/') || path.startsWith('Vault/completed/')) {
        records++;
        assert.equal(unfinished.size, 0, `${path} started while objects were still being written`);
        for (const text of contents) assert.deepEqual(await verifyStoredObject(f.vault, hashString(text), text.length), { valid: true });
      }
    },
    onAfterWrite: (path) => { unfinished.delete(path); },
  });
  await save(f);
  assert.ok(records >= 2);
  await assertSavedWhole(f, 30);
});

test('one file failing stops the save without records, and nothing writes after it has ended', async () => {
  const contents = distinct(40), f = await fixture(contents);
  const failing = `Vault/${getObjectPathSegments(hashString(contents[3])).join('/')}`;
  const started: string[] = [];
  f.vault.setHooks({
    onBeforeWrite: async (path) => {
      started.push(path);
      if (path === failing) throw new Error('No space left');
      if (isObject(path)) await pause(30);
    },
  });
  await assert.rejects(save(f), /No space left/);
  const writes = started.length;
  const left = await vaultFiles(f);
  await pause(120);
  assert.equal(started.length, writes);
  assert.deepEqual(await vaultFiles(f), left);
  assert.ok(started.filter(isStaged).length <= SAVE_FILES_AT_ONCE + 1, 'files after the failure must not be started');
  assert.equal(left.some((path) => path.startsWith('revisions/') || path.startsWith('completed/')), false);
  const reopened = await openExistingVault(f.vault);
  assert.equal(reopened.revisions.length, 0);
  assert.equal(reopened.incompleteAttempts.length, 1);
  assert.deepEqual(reopened.corruptedRecords, []);

  f.vault.setHooks({ onBeforeWrite: undefined });
  assert.equal((await save(f)).quarantinedObjects, 0);
  await assertSavedWhole(f, 40);
});

test('cancel stops the save, progress counts only stored files, and a second save completes', async () => {
  const f = await fixture(distinct(40)), abort = new AbortController();
  let objects = 0, staged = 0;
  const seen: ProgressUpdate[] = [];
  f.vault.setHooks({
    onBeforeWrite: async (path) => {
      if (isStaged(path)) staged++;
      if (isObject(path)) await pause(10);
    },
    onAfterWrite: (path) => { if (isObject(path) && ++objects === 5) abort.abort(); },
  });
  await assert.rejects(save(f, {
    signal: abort.signal,
    onProgress: (p) => {
      if (p.phase !== 'writing_objects') return;
      seen.push(p);
      assert.ok(p.processedFiles <= objects, 'a file is counted only once it is stored');
      assert.ok(p.currentFile, 'a file being saved is named');
    },
  }), { name: 'AbortError' });
  assert.ok(staged < 40);
  assert.ok(seen.length > 0);
  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i].processedFiles >= seen[i - 1].processedFiles);
    assert.ok(seen[i].processedBytes >= seen[i - 1].processedBytes);
  }
  const left = await vaultFiles(f);
  await pause(80);
  assert.deepEqual(await vaultFiles(f), left);
  assert.equal((await openExistingVault(f.vault)).revisions.length, 0);

  f.vault.setHooks({ onBeforeWrite: undefined, onAfterWrite: undefined });
  await save(f);
  await assertSavedWhole(f, 40);
});

test('after a stop during a save the project reopens, and the next save sets the empty leftovers aside', async () => {
  const f = await fixture(distinct(40));
  // A closed tab: from one moment nothing more reaches the disk. Chrome has already created, empty, every
  // file it was about to write, so the objects that were being published stay behind with no bytes.
  const publishing: string[] = [];
  let finished = 0, stopped = false;
  f.vault.setHooks({
    onBeforeWrite: async (path) => {
      if (isObject(path)) {
        if (finished >= 5) { publishing.push(path); await pause(20); stopped = true; }
        else finished++;
      }
      if (stopped) throw new Error('Tab closed');
    },
  });
  await assert.rejects(save(f), /Tab closed/);
  assert.ok(publishing.length > 1, 'several objects were being published');
  f.vault.setHooks({ onBeforeWrite: undefined });
  for (const path of publishing) await f.vault.writeFileBytes(path.split('/').slice(1), new Uint8Array());

  const reopened = await openExistingVault(f.vault);
  assert.equal(reopened.revisions.length, 0);
  assert.equal(reopened.incompleteAttempts.length, 1);
  assert.deepEqual(reopened.corruptedRecords, []);
  const saved = await save(f);
  assert.equal(saved.quarantinedObjects, publishing.length);
  assert.equal((await vaultFiles(f)).filter((path) => path.startsWith('quarantine/')).length, publishing.length);
  await assertSavedWhole(f, 40);
});

test('files with the same content are stored once and never written over each other', async () => {
  const contents = Array.from({ length: 30 }, (_, i) => (i % 2 ? `own ${i}` : 'the same washer'));
  const f = await fixture(contents);
  // A damaged, unused copy of the shared content is set aside once, not once per file.
  await f.vault.writeFileBytes(getObjectPathSegments(hashString('the same washer')), new Uint8Array());
  let sharedWrites = 0;
  f.vault.setHooks({
    onBeforeWrite: async (path) => {
      if (path.endsWith(`/${hashString('the same washer')}.bin`) && isObject(path)) sharedWrites++;
      await pause(2);
    },
  });
  assert.equal((await save(f)).quarantinedObjects, 1);
  assert.equal(sharedWrites, 1);
  await assertSavedWhole(f, 30);
});

test('a large file among many small ones is saved whole', async () => {
  const f = await fixture(distinct(30));
  await f.working.writeFileBytes(['part15a.sldasm'], Uint8Array.from({ length: 3 * 1024 * 1024 }, (_, i) => (i * 31) & 0xff));
  await save(f);
  await assertSavedWhole(f, 31);
});
