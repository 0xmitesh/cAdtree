import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryFileSystemAdapter } from '../engine/fs-adapter';
import { captureRevision } from '../engine/revision-service';
import { createDesignBranch } from '../engine/branch-service';
import { type WorkingFolderBindings } from '../engine/branch-state';
import { initializeProjectVault, openExistingVault } from '../engine/vault-service';
import { searchHistory } from './history-search';

const notes = { problem: '', modification: '', observations: '' };

/** Records written by cAdtree itself: V1 and V2 on Main, and a case with V3 saved on it. */
async function project() {
  const main = new InMemoryFileSystemAdapter('main');
  const vault = new InMemoryFileSystemAdapter('vault');
  await initializeProjectVault(main, vault, 'Gripper');
  const folders: WorkingFolderBindings = { 'branch-main': main };
  let edits = 0;
  const save = async (branchId: string, summary: string) => {
    const folder = folders[branchId]!;
    await folder.writeFileText(['Part.txt'], `${summary} ${++edits}`);
    const saved = await captureRevision(folder, vault, { branchId, summary, notes, workingFolders: folders });
    return saved.revision.manifest.revisionId;
  };
  const one = await save('branch-main', 'one');
  const two = await save('branch-main', 'two');
  const made = await createDesignBranch({
    vaultDir: vault,
    destinationParent: new InMemoryFileSystemAdapter('parent'),
    workingFolders: folders,
    name: 'Lighter collar',
    reason: 'try',
    sourceRevisionId: one,
  });
  const id = made.branch.branchId;
  folders[id] = made.workingDir;
  const three = await save(id, 'three');
  const damage = (...path: string[]) => vault.writeFileText(path, '{ not json');
  const remove = (...path: string[]) => vault.removeEntry(path);
  const search = async () => {
    const state = await openExistingVault(vault);
    const result = searchHistory(state, 'try');
    return { state, ...result.notSearched, hits: result.hits };
  };
  return {
    vault, id, two, three, damage, remove, search,
    caseRecord: ['branches', `${id}.branch.json`],
    readyMarker: ['branches', `${id}.ready.json`],
    doneTwo: ['completed', `${two}.done.json`],
    manifestTwo: ['revisions', `${two}.manifest.json`],
  };
}

const nothing = { versions: [], unnumberedVersions: 0, cases: 0, unfinishedSaves: 0, damaged: 0 };
const counts = ({ state: _state, hits: _hits, ...rest }: Awaited<ReturnType<Awaited<ReturnType<typeof project>>['search']>>) => rest;

test('a healthy project leaves nothing out', async () => {
  const p = await project();
  assert.deepEqual(counts(await p.search()), nothing);
});

test('a damaged case record counts its case once, however many records name it', async () => {
  const p = await project();
  await p.damage(...p.caseRecord);
  const result = await p.search();
  // The reader reports the record and the case identity that V3 was saved on.
  assert.deepEqual(result.state.corruptedRecords.map((r) => r.recordPath).sort(), [
    `branches/${p.id}`,
    `branches/${p.id}.branch.json`,
  ]);
  assert.deepEqual(counts(result), { ...nothing, cases: 1 });
});

test('a missing case record counts its case once', async () => {
  const p = await project();
  await p.remove(...p.caseRecord);
  const result = await p.search();
  assert.ok(result.state.corruptedRecords.length > 1);
  assert.deepEqual(counts(result), { ...nothing, cases: 1 });
});

test('a case record under the older file name counts as a case', async () => {
  const p = await project();
  await p.damage('branches', '20261101-090000-aaaaaa.json');
  assert.deepEqual(counts(await p.search()), { ...nothing, cases: 1 });
});

test('a damaged ready marker of a case that was searched is an other record', async () => {
  const p = await project();
  await p.damage(...p.readyMarker);
  const result = await p.search();
  assert.equal(result.hits[0].title, 'Lighter collar');
  assert.deepEqual(counts(result), { ...nothing, damaged: 1 });
});

test('a damaged completion record is an unreadable version, never an unfinished save', async () => {
  const p = await project();
  await p.damage(...p.doneTwo);
  const result = await p.search();
  assert.equal(result.state.incompleteAttempts.filter((a) => a.kind === 'uncompleted_manifest').length, 1);
  assert.deepEqual(counts(result), { ...nothing, versions: [2] });
});

test('a damaged completion record with no version record left is still named as not searched', async () => {
  const p = await project();
  await p.damage(...p.doneTwo);
  await p.remove(...p.manifestTwo);
  assert.deepEqual(counts(await p.search()), { ...nothing, unnumberedVersions: 1 });
});

test('a damaged completion record with a damaged version record counts that version once', async () => {
  const p = await project();
  await p.damage(...p.doneTwo);
  await p.damage(...p.manifestTwo);
  assert.deepEqual(counts(await p.search()), { ...nothing, unnumberedVersions: 1 });
});

test('a version whose record is missing or unreadable is named once', async () => {
  const missing = await project();
  await missing.remove(...missing.manifestTwo);
  assert.deepEqual(counts(await missing.search()), { ...nothing, versions: [2] });

  const garbled = await project();
  await garbled.damage(...garbled.manifestTwo);
  assert.deepEqual(counts(await garbled.search()), { ...nothing, versions: [2] });
});

test('a damaged version whose words were searched is counted as a damaged record', async () => {
  const p = await project();
  const text = await p.vault.readFileText(p.manifestTwo);
  await p.vault.writeFileText(p.manifestTwo, text.replace('"two"', '"owt"'));
  assert.deepEqual(counts(await p.search()), { ...nothing, damaged: 1 });
});

test('a completion marker that was never written is still an unfinished save', async () => {
  const p = await project();
  await p.remove(...p.doneTwo);
  assert.deepEqual(counts(await p.search()), { ...nothing, unfinishedSaves: 1 });
});

test('a damaged record of a kind search does not know is not passed over', async () => {
  const p = await project();
  const state = await openExistingVault(p.vault);
  state.corruptedRecords.push({ recordPath: 'something-new/record.json', reason: 'bad' });
  assert.deepEqual(searchHistory(state, 'try').notSearched, { ...nothing, damaged: 1 });
});
