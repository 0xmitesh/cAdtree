/**
 * Keeps damage found by a content check from being forgotten on reopen.
 * The record in vault/cache is only a list of where to look: every result shown
 * comes from reading the stored file again, so it can't go stale or be trusted
 * over the bytes. Version records are never touched, and nothing is repaired.
 */
import type { FileSystemDirectoryAdapter } from './fs-adapter';
import { withProjectWriterLock } from './locks';
import { verifyStoredObject } from './object-store';
import type { DamagedFile, ReconstructedRevision, VaultState } from './types';
import { withContentResult } from './vault-service';

export const CONTENT_CHECK_SEGMENTS = ['cache', 'content-check.json'];

/** An unreadable or foreign record counts as empty: the next content check rewrites it. */
async function readDamagedObjects(vaultDir: FileSystemDirectoryAdapter, projectId: string): Promise<Set<string>> {
  try {
    if (!(await vaultDir.hasFile(CONTENT_CHECK_SEGMENTS))) return new Set();
    const record = JSON.parse(await vaultDir.readFileText(CONTENT_CHECK_SEGMENTS));
    if (record?.projectId !== projectId || !Array.isArray(record.damagedObjects)) return new Set();
    return new Set(record.damagedObjects.filter((sha: unknown) => typeof sha === 'string' && /^[a-f0-9]{64}$/.test(sha)));
  } catch {
    return new Set();
  }
}

/**
 * Reads again only the stored files an earlier check found bad, and marks the
 * versions that still depend on a bad one. A project with none reads nothing extra.
 */
export async function applyKnownDamage(
  vaultDir: FileSystemDirectoryAdapter,
  state: VaultState,
  signal?: AbortSignal
): Promise<VaultState> {
  const known = await readDamagedObjects(vaultDir, state.project.projectId);
  if (known.size === 0) return state;
  const checkedAt = new Date().toISOString();
  const results = new Map<string, Awaited<ReturnType<typeof verifyStoredObject>>>();
  const revisions: ReconstructedRevision[] = [];
  for (const revision of state.revisions) {
    const damaged: DamagedFile[] = [];
    if (revision.integrityStatus !== 'corrupted') {
      for (const file of revision.manifest.files) {
        if (!known.has(file.sha256)) continue;
        let result = results.get(file.sha256);
        if (!result) {
          result = await verifyStoredObject(vaultDir, file.sha256, file.size, signal);
          results.set(file.sha256, result);
        }
        if (!result.valid) damaged.push({ path: file.path, sha256: file.sha256, missing: result.missing === true });
      }
    }
    revisions.push(damaged.length > 0 ? withContentResult(revision, damaged, checkedAt) : revision);
  }
  return { ...state, revisions };
}

/**
 * Drops another version's damage warnings for stored files that this check read and
 * found sound. It claims nothing more: that version's other files were not read now.
 */
export function withoutRepaired(revision: ReconstructedRevision, checked: ReconstructedRevision): ReconstructedRevision {
  if (!revision.damagedFiles || !(checked.integrityStatus === 'objects_verified' || checked.damagedFiles)) return revision;
  const sound = new Set(checked.manifest.files.map((file) => file.sha256));
  for (const file of checked.damagedFiles ?? []) sound.delete(file.sha256);
  const remaining = revision.damagedFiles.filter((file) => !sound.has(file.sha256));
  if (remaining.length === revision.damagedFiles.length) return revision;
  return remaining.length > 0
    ? { ...revision, damagedFiles: remaining }
    : { ...revision, damagedFiles: undefined, checkedAt: undefined };
}

/**
 * Notes what a content check found. Stored files the check read are replaced by
 * its result; ones it didn't read stay listed. With nothing to change it asks for
 * no lock and never calls `beforeWrite`, so it can't report a failure to note.
 */
export async function rememberContentCheck(
  vaultDir: FileSystemDirectoryAdapter,
  projectId: string,
  checked: ReconstructedRevision[],
  beforeWrite?: () => Promise<unknown>
): Promise<void> {
  // A damaged version record was not able to say which files to read, so it changes nothing.
  const read = checked.filter((revision) => revision.integrityStatus === 'objects_verified' || revision.damagedFiles);
  /** The new list, or null when the one on disk already says the same. */
  const changedList = async () => {
    const before = await readDamagedObjects(vaultDir, projectId);
    const after = new Set(before);
    for (const revision of read) for (const file of revision.manifest.files) after.delete(file.sha256);
    for (const revision of read) for (const file of revision.damagedFiles ?? []) after.add(file.sha256);
    return after.size === before.size && [...after].every((sha) => before.has(sha)) ? null : after;
  };
  if (!(await changedList())) return;
  await withProjectWriterLock(projectId, async () => {
    const after = await changedList();
    if (!after) return;
    await beforeWrite?.();
    if (after.size === 0) return vaultDir.removeEntry(CONTENT_CHECK_SEGMENTS);
    await vaultDir.getDirectory(['cache'], { create: true });
    await vaultDir.writeFileText(
      CONTENT_CHECK_SEGMENTS,
      JSON.stringify({ schemaVersion: 1, projectId, damagedObjects: [...after].sort() }, null, 2)
    );
  });
}
