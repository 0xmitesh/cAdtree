import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryFileSystemAdapter } from './fs-adapter';
import { captureRevision } from './revision-service';
import { createDesignBranch } from './branch-service';
import type { WorkingFolderBindings } from './branch-state';
import { exportRevisionForReview, prepareReviewExport } from './review-export';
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
  assert.match(attempt!.detail, /If the save was interrupted, there is no such file and you can just save again\./);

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

/** A project with design cases, where one or more completion markers can be lost. */
async function project() {
  const main = new InMemoryFileSystemAdapter('main');
  const vault = new InMemoryFileSystemAdapter('vault');
  const parent = new InMemoryFileSystemAdapter('parent');
  await initializeProjectVault(main, vault, 'Gripper');
  const folders: WorkingFolderBindings = { 'branch-main': main };
  const cases: Record<string, string> = { Main: 'branch-main' };
  const ids: Record<string, string> = {};
  const lost: { path: string[]; data: Uint8Array }[] = [];
  let edits = 0;
  const save = async (summary: string, on = 'Main') => {
    const folder = folders[cases[on]]!;
    await folder.writeFileBytes(['Part.txt'], bytes(`${summary} ${++edits}`));
    const saved = await captureRevision(folder, vault, { branchId: cases[on], summary, notes, workingFolders: folders });
    ids[summary] = saved.revision.manifest.revisionId;
  };
  const designCase = async (name: string, from: string) => {
    const made = await createDesignBranch({ vaultDir: vault, destinationParent: parent, workingFolders: folders, name, reason: 'try', sourceRevisionId: ids[from] });
    folders[made.branch.branchId] = made.workingDir;
    cases[name] = made.branch.branchId;
  };
  const lose = async (summary: string) => {
    const path = ['completed', `${ids[summary]}.done.json`];
    lost.push({ path, data: await vault.readFileBytes(path) });
    await vault.removeEntry(path);
  };
  const putBack = async () => { for (const marker of lost) await vault.writeFileBytes(marker.path, marker.data); };
  const detail = async (summary: string) =>
    (await openExistingVault(vault)).incompleteAttempts.find((a) => a.version?.summary === summary)!.detail;
  const exportOf = async (summary: string) => {
    const plan = prepareReviewExport(await openExistingVault(vault), ids[summary], { kind: 'complete' } as never);
    await exportRevisionForReview({ vaultDir: vault, parent: new InMemoryFileSystemAdapter('out'), plan, folderName: plan.folderName, workingFolders: folders } as never);
  };
  return { save, designCase, lose, putBack, detail, exportOf };
}

test('a lost version that a later version was saved on never advises just saving again', async () => {
  const p = await project();
  for (const summary of ['one', 'two', 'three']) await p.save(summary);
  await p.lose('two');
  const text = await p.detail('two');
  assert.match(text, /V3 on Main depends on it, and saving is blocked on Main\./);
  assert.match(text, /put it back to lift the block\. Without it, the block stays; Export a copy still works/);
  assert.doesNotMatch(text, /save again/);
  await assert.rejects(p.save('four'), /missing parent/);
  await p.exportOf('one');
  await p.putBack();
  await p.save('four');
});

test('a lost version that a design case starts from names the case that cannot save', async () => {
  const p = await project();
  await p.save('one');
  await p.save('two');
  await p.designCase('Wider', 'two');
  await p.lose('two');
  const text = await p.detail('two');
  assert.match(text, /Design case Wider depends on it, and saving is blocked on Wider\./);
  assert.match(text, /put it back before you save on Main to lift the block\./);
  assert.doesNotMatch(text, /save again/);
  await assert.rejects(p.save('in case', 'Wider'));
  await p.putBack();
  await p.save('in case', 'Wider');
  await p.save('three');
});

test('a lost version that a case depends on and a later save replaced: neither choice is oversold', async () => {
  const build = async () => {
    const p = await project();
    await p.save('one');
    await p.save('two');
    await p.designCase('Wider', 'two');
    await p.lose('two');
    await p.save('two again');
    return p;
  };
  const left = await build();
  const text = await left.detail('two');
  assert.match(text, /saving is blocked on Wider\. A later save has taken its place, so don’t put that file back\./);
  assert.match(text, /two latest versions on one case, which stops saving there and stops new design cases\. cAdtree can’t lift the block yet\./);
  assert.match(text, /Saving still works on Main\. To go on with a blocked case’s files, create a design case from a version in History/);
  await assert.rejects(left.save('in case', 'Wider'));
  await left.save('three');
  await left.designCase('Again', 'one');
  await left.save('in new case', 'Again');
  await left.exportOf('one');

  const back = await build();
  await back.putBack();
  await assert.rejects(back.save('three'));
  await assert.rejects(back.save('in case', 'Wider'));
  await assert.rejects(back.designCase('Again', 'one'));
  await back.exportOf('one');
  await back.exportOf('two');
});

test('a saved design case on a lost version blocks every case, and the text says so', async () => {
  const p = await project();
  await p.save('one');
  await p.save('two');
  await p.designCase('Wider', 'two');
  await p.save('in case', 'Wider');
  await p.lose('two');
  assert.match(await p.detail('two'), /Design case Wider depends on it, and saving is blocked on every case\./);
  await assert.rejects(p.save('three'));
  await assert.rejects(p.designCase('Again', 'one'));
  await p.exportOf('one');
  await p.putBack();
  await p.save('three');
});

test('a number reused on another case does not rule out putting the marker back', async () => {
  const p = await project();
  await p.save('one');
  await p.designCase('Other', 'one');
  await p.save('two');
  await p.designCase('Wider', 'two');
  await p.lose('two');
  await p.save('elsewhere', 'Other');
  const text = await p.detail('two');
  assert.match(text, /A later save also has the number V2, so two versions will show it if you put this one back\./);
  assert.match(text, /put it back before you save on Main to lift the block\./);
  assert.doesNotMatch(text, /don’t put/);
  await p.putBack();
  await p.save('three');
  await p.save('in case', 'Wider');
  await p.save('more', 'Other');
});

test('two lost versions in a row are put back together', async () => {
  const p = await project();
  for (const summary of ['one', 'two', 'three']) await p.save(summary);
  await p.lose('two');
  await p.lose('three');
  assert.match(await p.detail('three'), /It was saved on top of V2, incomplete too\. If you have that file in a backup, put it back together with the one for V2 before you save again\./);
  assert.doesNotMatch(await p.detail('two'), /interrupted/);
  await p.putBack();
  await p.save('four');
});
