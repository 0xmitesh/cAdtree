import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryFileSystemAdapter } from './fs-adapter';
import { captureRevision } from './revision-service';
import { initializeProjectVault, openExistingVault } from './vault-service';

const notes = { problem: '', modification: '', observations: '' };
const bytes = (text: string) => new TextEncoder().encode(text);

/** V1 and V2 saved, then the file that marks V2 finished is lost. */
async function lostMarker() {
  const main = new InMemoryFileSystemAdapter('main');
  const vault = new InMemoryFileSystemAdapter('vault');
  await initializeProjectVault(main, vault, 'Gripper');
  const save = async (summary: string, content: string) => {
    await main.writeFileBytes(['Part.txt'], bytes(content));
    return (await captureRevision(main, vault, { branchId: 'branch-main', summary, notes })).revision;
  };
  await save('one', 'alpha');
  const second = await save('two', 'beta!');
  const marker = ['completed', `${second.manifest.revisionId}.done.json`];
  const markerBytes = await vault.readFileBytes(marker);
  await vault.removeEntry(marker);
  const versions = async () => (await openExistingVault(vault)).revisions.map((r) => r.manifest.displayNumber);
  const unfinished = async () =>
    (await openExistingVault(vault)).incompleteAttempts.find((a) => a.kind === 'uncompleted_manifest');
  return { vault, save, second, marker, markerBytes, versions, unfinished };
}

test('a version that lost its completion marker is named, and putting the marker back restores it', async () => {
  const { vault, second, marker, markerBytes, versions, unfinished } = await lostMarker();
  assert.deepEqual(await versions(), [1]);
  const attempt = await unfinished();
  assert.deepEqual(attempt?.version, { displayNumber: 2, summary: 'two', branchId: 'branch-main' });
  assert.match(attempt!.detail, /^V2 “two” on Main is incomplete: /);
  assert.ok(attempt!.detail.includes(`vault/completed/${second.manifest.revisionId}.done.json`));
  assert.match(attempt!.detail, /put it back before you save again/);

  await vault.writeFileBytes(marker, markerBytes);
  assert.deepEqual(await versions(), [1, 2]);
  assert.equal(await unfinished(), undefined);
});

test('once a later save has taken its place, the lost marker is not to be put back', async () => {
  const { save, versions, unfinished } = await lostMarker();
  await save('two again', 'gamma');
  assert.deepEqual(await versions(), [1, 2]);
  const attempt = await unfinished();
  assert.match(attempt!.detail, /don’t put that file back/);
  assert.doesNotMatch(attempt!.detail, /before you save again/);
});

test('an unfinished record that was altered is not given a name', async () => {
  const { vault, second, unfinished } = await lostMarker();
  const record = ['revisions', `${second.manifest.revisionId}.manifest.json`];
  await vault.writeFileText(record, (await vault.readFileText(record)).replace('"two"', '"owt"'));
  const attempt = await unfinished();
  assert.ok(attempt);
  assert.equal(attempt.version, undefined);
});
