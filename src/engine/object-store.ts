import { FileConflictError, type FileSystemDirectoryAdapter } from './fs-adapter';
import { hashStream, hashString } from './hash';
import { compactHex } from './path-encoding';
import type { VaultState } from './types';

export function getObjectPathSegments(sha256: string): string[] {
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error(`Invalid SHA-256 digest: "${sha256}"`);
  }
  const prefix = sha256.slice(0, 2);
  return ['objects', prefix, `${sha256}.bin`];
}

const MAX_QUARANTINE_SEQUENCE = 999_999;

export function getQuarantineObjectPathSegments(sha256: string, sequence: number): string[] {
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error(`Invalid SHA-256 digest: "${sha256}"`);
  }
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > MAX_QUARANTINE_SEQUENCE) {
    throw new Error(`Invalid quarantine sequence: ${sequence}`);
  }
  return ['quarantine', `${sha256}.${String(sequence).padStart(6, '0')}.bin`];
}

/** First 22 characters of the compact session hash: 132 bits, collision risk negligible, same safe charset. */
export const STAGING_SESSION_FOLDER_CHARS = 22;

export function getStagingSessionPathSegments(sessionId: string): string[] {
  return ['staging', compactHex(hashString(sessionId)).slice(0, STAGING_SESSION_FOLDER_CHARS)];
}

/**
 * Best-effort cleanup of a staging session folder after a successful write. Like the revision capture
 * path's cleanup, a failed removal is ignored; unlike it, nothing is removed recursively. The folder is removed only when it is empty (a surviving
 * .tmp from a failed attempt is kept and still reported); nothing else is ever deleted.
 */
export async function removeEmptyStagingSession(vaultDir: FileSystemDirectoryAdapter, sessionId: string): Promise<void> {
  try {
    const sessionPath = getStagingSessionPathSegments(sessionId);
    if (!(await vaultDir.hasDirectory(sessionPath))) return;
    if ((await (await vaultDir.getDirectory(sessionPath)).listEntries()).length > 0) return;
    await vaultDir.removeEntry(sessionPath);
  } catch {
    // Ignore staging cleanup failure
  }
}

export function getStagingObjectPathSegments(sessionId: string, sha256: string): string[] {
  // Bound temporary path length for both CAD captures and reference imports,
  // including the extra sibling filename used by browser writable streams.
  return [...getStagingSessionPathSegments(sessionId), `${compactHex(sha256)}.tmp`];
}

/**
 * Verifies a stored content object in the vault by streaming its actual bytes
 * and confirming both exact byte size and SHA-256 digest.
 * Existence or filename alone is never trusted.
 */
export async function verifyStoredObject(
  vaultDir: FileSystemDirectoryAdapter,
  sha256: string,
  expectedSize: number,
  signal?: AbortSignal
): Promise<{ valid: boolean; reason?: string; missing?: boolean }> {
  const objectSegments = getObjectPathSegments(sha256);
  const exists = await vaultDir.hasFile(objectSegments);
  if (!exists) {
    return {
      valid: false,
      missing: true,
      reason: `Missing content object ${sha256.slice(0, 12)}... at ${objectSegments.join('/')}`,
    };
  }

  try {
    const stream = await vaultDir.readFileStream(objectSegments);
    const { sha256: actualHash, size: actualSize } = await hashStream(stream, { signal });

    if (actualSize !== expectedSize) {
      return {
        valid: false,
        reason: `Object ${sha256.slice(0, 12)}... size mismatch: expected ${expectedSize} bytes, found ${actualSize} bytes.`,
      };
    }

    if (actualHash !== sha256) {
      return {
        valid: false,
        reason: `Object ${sha256.slice(0, 12)}... hash mismatch: expected ${sha256}, computed ${actualHash}.`,
      };
    }

    return { valid: true };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      valid: false,
      reason: `Failed to read/verify object ${sha256.slice(0, 12)}...: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

function canQuarantineUnreferencedObject(state: VaultState | undefined, sha256: string): boolean {
  if (!state) return false;
  if (state.revisions.some((r) => r.integrityStatus === 'corrupted')) return false;
  if (
    state.corruptedRecords.some(
      (c) => c.recordPath.startsWith('completed/') || c.recordPath.startsWith('revisions/')
    )
  ) {
    return false;
  }
  if (!state.references || !['legacy', 'available'].includes(state.references.status)) {
    return false;
  }
  for (const rev of state.revisions) {
    if (rev.manifest.files.some((f) => f.sha256 === sha256)) return false;
  }
  for (const ref of state.references.library) {
    if (ref.versions.some((v) => v.sha256 === sha256)) return false;
  }
  for (const catalog of Object.values(state.references.catalogs)) {
    for (const ref of catalog.record.references) {
      if (ref.versions.some((v) => v.sha256 === sha256)) return false;
    }
  }
  return true;
}

async function quarantineUnreferencedObject(
  vaultDir: FileSystemDirectoryAdapter,
  objectSegments: string[],
  sha256: string,
  signal?: AbortSignal
): Promise<void> {
  const { sha256: badSha, size: badSize } = await hashStream(
    await vaultDir.readFileStream(objectSegments),
    { signal }
  );
  for (let seq = 1; seq <= MAX_QUARANTINE_SEQUENCE; seq++) {
    const candidate = getQuarantineObjectPathSegments(sha256, seq);
    if (await vaultDir.hasFile(candidate)) continue;
    try {
      const { bytesWritten } = await vaultDir.writeFileStream(
        candidate,
        await vaultDir.readFileStream(objectSegments),
        { signal, exclusive: true }
      );
      if (bytesWritten !== badSize) {
        throw new Error(`Quarantine copy size mismatch (${bytesWritten} vs ${badSize}).`);
      }
      const verified = await hashStream(await vaultDir.readFileStream(candidate), { signal });
      if (verified.size !== badSize || verified.sha256 !== badSha) {
        throw new Error('Quarantine copy readback checksum mismatch.');
      }
      await vaultDir.removeEntry(objectSegments);
      return;
    } catch (err) {
      if (err instanceof FileConflictError) continue;
      // The original is still in place (it is removed only after the copy is verified), so an
      // interrupted or failed copy is dropped: a truncated file must never look like a kept copy.
      try {
        if (await vaultDir.hasFile(candidate)) await vaultDir.removeEntry(candidate);
      } catch {
        // Best effort; the original bad bytes are untouched either way.
      }
      throw err;
    }
  }
  throw new Error(`No free quarantine slot for object ${sha256}.`);
}

export interface WriteAndVerifyObjectOptions {
  /** Committed vault state used to decide if a corrupt existing object is unreferenced and safe to quarantine. */
  vaultState?: VaultState;
}

/**
 * Stores a content-addressed binary object using staging + readback verification.
 * If the object already exists in the vault, it is verified by reading back all bytes
 * before reusing it. If an existing object is corrupt and unused by committed history,
 * it is moved aside into `vault/quarantine/` and written fresh; if committed history
 * uses it (or history state is unreadable), capture aborts with an integrity error.
 * `quarantined` tells the caller a damaged copy was set aside, so the UI can say so.
 */
export async function writeAndVerifyObject(
  vaultDir: FileSystemDirectoryAdapter,
  sessionId: string,
  expectedSha256: string,
  expectedSize: number,
  openSourceStream: () => Promise<ReadableStream<Uint8Array>>,
  signal?: AbortSignal,
  options?: WriteAndVerifyObjectOptions
): Promise<{ reused: boolean; bytesProcessed: number; quarantined: boolean }> {
  const objectSegments = getObjectPathSegments(expectedSha256);
  const alreadyExists = await vaultDir.hasFile(objectSegments);
  let quarantined = false;

  if (alreadyExists) {
    const verification = await verifyStoredObject(vaultDir, expectedSha256, expectedSize, signal);
    if (!verification.valid) {
      if (canQuarantineUnreferencedObject(options?.vaultState, expectedSha256)) {
        try {
          await quarantineUnreferencedObject(vaultDir, objectSegments, expectedSha256, signal);
        } catch (quarantineErr) {
          if (quarantineErr instanceof DOMException && quarantineErr.name === 'AbortError') {
            throw quarantineErr;
          }
          throw new Error(
            `Could not set aside damaged vault object ${expectedSha256} (${verification.reason}): ${
              quarantineErr instanceof Error ? quarantineErr.message : String(quarantineErr)
            }`,
            { cause: quarantineErr }
          );
        }
        quarantined = true;
      } else {
        throw new Error(
          `Vault integrity error on reused object ${expectedSha256}: ${verification.reason} Nothing was overwritten. See Settings → Troubleshooting → Verify all file contents.`
        );
      }
    } else {
      return { reused: true, bytesProcessed: expectedSize, quarantined: false };
    }
  }

  const stagingSegments = getStagingObjectPathSegments(sessionId, expectedSha256);

  // 1. Stream from source into staging
  const sourceStream = await openSourceStream();
  const { bytesWritten } = await vaultDir.writeFileStream(stagingSegments, sourceStream, signal);
  if (bytesWritten !== expectedSize) {
    throw new Error(
      `Source instability while staging object ${expectedSha256.slice(0, 12)}...: expected ${expectedSize} bytes, wrote ${bytesWritten} bytes.`
    );
  }

  // 2. Reopen staged bytes and verify size and SHA-256
  const stagedStreamForVerify = await vaultDir.readFileStream(stagingSegments);
  const stagedVerify = await hashStream(stagedStreamForVerify, { signal });
  if (stagedVerify.size !== expectedSize || stagedVerify.sha256 !== expectedSha256) {
    throw new Error(
      `Staged object verification failed for ${expectedSha256.slice(0, 12)}...: expected (${expectedSize}B, ${expectedSha256}), got (${stagedVerify.size}B, ${stagedVerify.sha256}).`
    );
  }

  // 3. Stream verified staged bytes into canonical object path, cleaning up our own partial/unverified write on failure.
  try {
    const stagedStreamForCommit = await vaultDir.readFileStream(stagingSegments);
    await vaultDir.writeFileStream(objectSegments, stagedStreamForCommit, { signal, exclusive: true });

    // 4. Reopen final stored object and verify size and SHA-256
    const finalVerification = await verifyStoredObject(vaultDir, expectedSha256, expectedSize, signal);
    if (!finalVerification.valid) {
      throw new Error(`Published object verification failed: ${finalVerification.reason}`);
    }
  } catch (err) {
    if (!(err instanceof FileConflictError)) {
      try {
        if (await vaultDir.hasFile(objectSegments)) {
          await vaultDir.removeEntry(objectSegments);
        }
      } catch {
        // Best-effort cleanup of our failed canonical write; unreferenced leftovers are also quarantined on retry.
      }
    }
    throw err;
  }

  // 5. Remove staged temporary file
  try {
    await vaultDir.removeEntry(stagingSegments);
  } catch {
    // Non-fatal staging cleanup
  }

  return { reused: false, bytesProcessed: expectedSize, quarantined };
}
