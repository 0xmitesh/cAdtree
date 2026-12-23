import test from 'node:test';
import assert from 'node:assert/strict';
import { applyKnownDamage, CONTENT_CHECK_SEGMENTS, rememberContentCheck } from './content-check';
import { InMemoryFileSystemAdapter } from './fs-adapter';
import { getObjectPathSegments } from './object-store';
import { captureRevision } from './revision-service';
import { initializeProjectVault, openExistingVault, verifyRevisionObjects } from './vault-service';

const notes = { problem: '', modification: '', observations: '' };
const bytes = (text: string) => new TextEncoder().encode(text);

/** V1 holds two files; V2 changes Part.txt, so only V1 depends on the first Part.txt. */
async function project() {
  const main = new InMemoryFileSystemAdapter('main');
  const vault = new InMemoryFileSystemAdapter('vault');
  await initializeProjectVault(main, vault, 'Gripper');
  const save = async (summary: string) =>
    (await captureRevision(main, vault, { branchId: 'branch-main', summary, notes })).revision;
  await main.writeFileBytes(['Part.txt'], bytes('alpha'));
  await main.writeFileBytes(['Other.txt'], bytes('same in both'));
  const first = await save('one');
  await main.writeFileBytes(['Part.txt'], bytes('beta!'));
  const second = await save('two');
  const object = getObjectPathSegments(first.manifest.files.find((file) => file.path === 'Part.txt')!.sha256);
  const checkAll = async () => {
    const state = await openExistingVault(vault);
    const checked = [];
    for (const revision of state.revisions) checked.push(await verifyRevisionObjects(vault, revision));
    await rememberContentCheck(vault, state.project.projectId, checked);
    return checked;
  };
  const reopen = async () => applyKnownDamage(vault, await openExistingVault(vault));
  return { main, vault, save, first, second, object, checkAll, reopen };
}

test('a version checked again after its stored file is put back is reported intact', async () => {
  const { vault, object, checkAll } = await project();
  await vault.writeFileBytes(object, bytes('ALPHA'));
  const [damaged] = await checkAll();
  assert.deepEqual(damaged.damagedFiles?.map((file) => [file.path, file.missing]), [['Part.txt', false]]);
  assert.equal(damaged.integrityStatus, 'manifest_verified', 'the version record itself is not damaged');

  await vault.writeFileBytes(object, bytes('alpha'));
  const repaired = await verifyRevisionObjects(vault, damaged);
  assert.equal(repaired.damagedFiles, undefined);
  assert.equal(repaired.integrityStatus, 'objects_verified');
});

test('damage a check found still shows after reopening, and clears once the file is back', async () => {
  const { vault, object, checkAll, reopen } = await project();
  await vault.removeEntry(object);
  await checkAll();

  const [first, second] = (await reopen()).revisions;
  assert.deepEqual(first.damagedFiles?.map((file) => [file.path, file.missing]), [['Part.txt', true]]);
  assert.ok(first.checkedAt);
  assert.equal(second.damagedFiles, undefined);

  // The record only says where to look: the reopen reads the file again, so a repair shows without a new check.
  await vault.writeFileBytes(object, bytes('alpha'));
  assert.ok((await reopen()).revisions.every((revision) => !revision.damagedFiles));
  await checkAll();
  assert.equal(await vault.hasFile(CONTENT_CHECK_SEGMENTS), false);
});

test('remembered damage does not block saving, and a save that needs the damaged file says what to do', async () => {
  const { main, vault, save, object, checkAll, reopen } = await project();
  await vault.writeFileBytes(object, bytes('ALPHA'));
  await checkAll();
  await main.writeFileBytes(['Part.txt'], bytes('gamma'));
  await save('still saves');
  const state = await reopen();
  assert.equal(state.revisions.length, 3);
  assert.deepEqual(state.damagedBranchHeads, {});

  await main.writeFileBytes(['Part.txt'], bytes('alpha'));
  await assert.rejects(save('back to the first part'), /Vault integrity error on reused object.*Nothing was overwritten.*Verify all file contents/);
});

test('checking one version keeps what is known about the others', async () => {
  const { vault, second, object, checkAll, reopen } = await project();
  await vault.writeFileBytes(object, bytes('ALPHA'));
  await checkAll();
  const state = await openExistingVault(vault);
  await rememberContentCheck(vault, state.project.projectId, [await verifyRevisionObjects(vault, state.revisions[1])]);
  assert.equal((await reopen()).revisions[0].damagedFiles?.length, 1);
  assert.equal(second.manifest.displayNumber, 2);
});

test('a project with no remembered damage, or an unreadable record, reads no stored files on open', async () => {
  const { vault } = await project();
  const state = await openExistingVault(vault);
  assert.equal(await applyKnownDamage(vault, state), state);
  await vault.getDirectory(['cache'], { create: true });
  await vault.writeFileText(CONTENT_CHECK_SEGMENTS, '{ not json');
  assert.equal(await applyKnownDamage(vault, state), state);
});
