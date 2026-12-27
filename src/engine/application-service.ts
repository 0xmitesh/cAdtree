import { FolderAccessError, type FileSystemDirectoryAdapter } from "./fs-adapter";
import {
  FileConflictError,
  splitAndValidatePath,
  validateDirectoryIsolation,
} from "./fs-adapter";
import {
  prepareApplyPreview,
  buildApplyPreview,
  buildReplacePlan,
  isReplaceMode,
  replaceKeepsCopy,
  replacePlanHash,
  ReplacePlanChangedError,
  type ApplyPreviewPlan,
  type ReplaceMode,
  type ReplacePlan,
} from "./apply-preview";
import {
  appendApplicationEvent,
  applicationPath,
  applicationPlanPath,
  applicationStagedPath,
  applicationUnexpectedFolder,
  applicationUnexpectedPath,
  branchApplications,
  changedActions,
  foldersToCreate,
  foldersToRemove,
  isFinishedOperation,
  sealApplication,
  type ApplicationOperation,
  type ApplicationEventKind,
  type ApplicationRecord,
  type OperationMode,
  type ApplicationReview,
} from "./application-records";
import {
  validateWorkingFolderBindings,
  type WorkingFolderBindings,
} from "./branch-state";
import { getObjectPathSegments, verifyStoredObject } from "./object-store";
import { hashStream, hashString } from "./hash";
import {
  assertHoldsProjectWriterLock,
  withProjectWriterLock,
  type ProjectWriterLock,
} from "./locks";
import { eventIdBase, eventIdCandidate } from "./ids";
import {
  isSystemClutterName,
  isTemporaryFileName,
  partitionSystemFiles,
  scanBranchChanges,
  listedErrors,
  scanErrorDetail,
} from "./scanner";
import { errorWithDetail } from "./plain-error";
import {
  inventorySignature,
  readVerifiedInventory,
  throwIfCancelled,
  type CopyOptions,
} from "./copy-service";
import { formatRevisionNumber, openExistingVault } from "./vault-service";
import {
  captureUnderLock,
  type CaptureRevisionResult,
} from "./revision-service";
import { assertCaseWritable } from "./case-lifecycle";
import type {
  CaptureRevisionInput,
  FileEntry,
  RevisionManifest,
  RevisionNotes,
  ScanResult,
  VaultState,
} from "./types";
import { getBranchBaseline } from "./branch-state";
import {
  DISCARDED_FOLDER,
  DISCARDED_MAX_COUNTER,
  DISCARDED_NOTE_FALLBACK,
  DISCARDED_NOTE_FILENAME,
  discardedFolderBase,
  discardedFolderPath,
} from "./discarded-paths";
import { clashKey, withCounter } from "./folder-names";
import { PathTooLongError } from "./path-limits";
import { isNameAliasUncertain, nameFoldKey, pathFoldKey } from "./case-paths";

export interface ApplicationOptions extends CopyOptions {
  /** Clock for new event IDs; defaults to the current time. Tests inject a fixed one. */
  now?: () => Date;
  workingFolders: WorkingFolderBindings;
  resolveWorkingFolders?: (state: VaultState) => Promise<WorkingFolderBindings>;
}
/** Called only from an explicit Confirm/Recover user gesture. Engine execution
 * only checks permissions; it never silently elevates a remembered connection. */
export async function requestApplicationWriteAccess(
  vault: FileSystemDirectoryAdapter,
  working: FileSystemDirectoryAdapter | null,
) {
  if (!working)
    throw new FolderAccessError(
      "Reconnect the destination working folder first.",
    );
  for (const folder of [working, vault]) {
    if ((await folder.queryPermission("readwrite")) === "granted") continue;
    try {
      if ((await folder.requestPermission("readwrite")) !== "granted")
        throw new FolderAccessError("Permission was not granted.");
    } catch (error) {
      throw new FolderAccessError(
        `Read/write access to "${folder.name}" is required. Try again to renew permission, or reconnect the folder. ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
export function applicationReview(
  plan: ApplyPreviewPlan,
  choices: ApplicationReview["choices"],
): ApplicationReview {
  return {
    mode: plan.mode,
    projectId: plan.projectId,
    sourceRevisionId: plan.sourceRevisionId,
    destinationBranchId: plan.destinationBranchId,
    expectedPlanHash: hashString(JSON.stringify(plan)),
    choices: structuredClone(choices),
    reason: plan.reason,
  };
}
function recompute(state: VaultState, review: ApplicationReview, workingAddress?: string) {
  assertCaseWritable(state,review.destinationBranchId);
  if (state.project.projectId !== review.projectId)
    throw new Error("The project changed. Refresh and review again.");
  const preparation = prepareApplyPreview(
    state,
    review.sourceRevisionId,
    review.destinationBranchId,
    review.mode ?? "merge",
  );
  if (preparation.status !== "available") throw new Error(preparation.reason);
  const plan = buildApplyPreview(
    preparation.context,
    review.choices,
    review.reason,
    workingAddress,
  );
  if (!plan.ready) throw new Error(plan.blockers.join(" "));
  if (hashString(JSON.stringify(plan)) !== review.expectedPlanHash)
    throw new Error(
      "The saved version or the reviewed records changed. Refresh and review again; no working files were changed.",
    );
  return { plan, context: preparation.context };
}
async function connections(
  vault: FileSystemDirectoryAdapter,
  state: VaultState,
  branchId: string,
  options: ApplicationOptions,
) {
  const bindings = options.resolveWorkingFolders
    ? await options.resolveWorkingFolders(state)
    : options.workingFolders;
  await validateWorkingFolderBindings(state, vault, bindings);
  const working = bindings[branchId];
  if (!working) throw new FolderAccessError("Reconnect the destination working folder.");
  if (
    (await working.queryPermission("readwrite")) !== "granted" ||
    (await vault.queryPermission("readwrite")) !== "granted"
  )
    throw new FolderAccessError(
      "Read/write permission is required for the destination and vault. Reconnect explicitly.",
    );
  return working;
}
/** What the user calls an operation of this mode. */
function operationName(mode: OperationMode | undefined) {
  switch (mode ?? "merge") {
    case "revert":
      return "Bring back";
    case "discard":
      return "Discard";
    case "restore-file":
      return "Get this version";
    default:
      return "Copy";
  }
}
function noUnfinished(state: VaultState, branchId: string) {
  const op = branchApplications(state, branchId).find(
    (candidate) => !isFinishedOperation(candidate),
  );
  if (!op) return;
  if (!op.record)
    throw new Error(
      "This case has an unfinished operation whose record can't be read. See the notice at the top before making another change to your files.",
    );
  const name = operationName(op.record.plan.mode);
  throw new Error(
    op.status === "applied"
      ? `This case has an unfinished ${name}: its files were written but not saved. Choose Save now or Don't save it before starting another.`
      : `This case has an unfinished ${name}. Choose Put files back as they were (see the notice at the top) before starting another.`,
  );
}
async function cleanDestination(
  working: FileSystemDirectoryAdapter,
  state: VaultState,
  review: ApplicationReview,
  options: CopyOptions,
) {
  const { context, plan } = recompute(state, review, working.address);
  const scan = await scanBranchChanges(
    working,
    review.destinationBranchId,
    context.destination.manifest,
    {
      signal: options.signal,
      onProgress: (path, count, bytes) =>
        options.onProgress?.({
          phase: "scanning_source",
          currentFile: path,
          processedFiles: count,
          totalFiles: count,
          processedBytes: bytes,
          totalBytes: bytes,
          message: `Checking destination: ${path}…`,
        }),
    },
  );
  if (scan.errors.length)
    throw errorWithDetail(
      `Destination scan unavailable: ${listedErrors(scan.errors)}.`,
      scanErrorDetail(scan.errors),
    );
  const blocked = plan.actions
    .filter((a) => a.operation !== "keep")
    .filter((a) =>
    scan.skippedSystemFiles?.includes(a.path),
  );
  if (blocked.length)
    throw new Error(
      `An untracked system or temporary file ${blocked.map((a) => a.path).join(", ")} is in the way at this path in the destination. Remove or rename it, then try again. No working files were changed.`,
    );
  if (scan.hasChanges)
    throw new Error(
      "The destination has unsaved file or folder changes. Save a version first, then refresh and review again. Nothing was discarded or saved automatically.",
    );
  await assertFolderRemovalsReady(working, plan, context.destination.manifest.files);
}
/**
 * Before any write: every folder this application removes must end up empty. What
 * remains after this apply's own deletions must not be user data (a destination
 * change) and must not be untracked OS clutter or temporary or lock files either: cAdtree never deletes user
 * files, clutter included, so the user is asked to delete it or untick the folder.
 */
async function assertFolderRemovalsReady(
  working: FileSystemDirectoryAdapter,
  plan: ApplyPreviewPlan,
  destinationFiles: FileEntry[],
) {
  const removals = plan.folderActions
    .filter((action) => action.operation === "remove")
    .map((action) => action.path)
    .sort((a, b) => a.localeCompare(b));
  if (!removals.length) return;
  const removed = new Set(removals);
  const deleted = new Set(
    plan.actions
      .filter((action) => action.operation === "delete")
      .map((action) => action.path),
  );
  const tracked = new Set(destinationFiles.map((file) => file.path));
  const other: string[] = [];
  const clutter = new Map<string, string[]>();
  for (const path of removals) {
    let entries;
    try {
      entries = await (
        await working.getDirectory(splitAndValidatePath(path))
      ).listEntries();
    } catch {
      other.push(path);
      continue;
    }
    const names = new Set(entries.map((entry) => entry.name));
    for (const entry of entries) {
      const child = `${path}/${entry.name}`;
      if (entry.kind === "directory") {
        if (!removed.has(child)) other.push(child);
      } else if (!deleted.has(child)) {
        const isClutter =
          !tracked.has(child) &&
          entry.kind === "file" &&
          (isSystemClutterName(entry.name) ||
            isTemporaryFileName(entry.name) ||
            (entry.name.startsWith("._") &&
              entry.name.length > 2 &&
              names.has(entry.name.slice(2))));
        if (isClutter) clutter.set(path, [...(clutter.get(path) ?? []), entry.name]);
        else other.push(child);
      }
    }
  }
  if (other.length)
    throw new Error(
      `Destination changed: ${other.join(", ")} would remain inside a folder this change removes. Save a version first, then refresh and review again. No working files were changed.`,
    );
  for (const [path, names] of clutter)
    throw new Error(
      `Folder "${path}" holds only system or temporary files (${names.join(", ")}). Close the app that uses them or delete them, or untick the folder, then try again. No working files were changed.`,
    );
}
/** Absence is established by readable directory entries, never by hasFile (which
 * deliberately hides errors in some adapters). Reject case aliases and directory paths,
 * except that a different-case entry at a path in `otherSpellings` means this exact
 * name is absent (recovery of an operation that changed only capital letters). */
async function currentFile(
  root: FileSystemDirectoryAdapter,
  path: string,
  signal?: AbortSignal,
  /** Other spellings that mean only "this exact name is not there". */
  otherSpellings?: ReadonlySet<string>,
): Promise<FileEntry | null> {
  const segments = splitAndValidatePath(path);
  let dir = root;
  for (const [index, name] of segments.entries()) {
    const entries = await dir.listEntries();
    const key = nameFoldKey(name);
    const uncertain = entries.find((e) => isNameAliasUncertain(e.name, name));
    if (uncertain) {
      const spelled = [...segments.slice(0, index), uncertain.name].join("/");
      if (otherSpellings?.has(spelled)) return null;
      throw new Error(
        `Uncertain spelling conflict at ${path} (collides with "${spelled}"). Manual inspection required.`,
      );
    }
    const matches = entries.filter((e) => nameFoldKey(e.name) === key);
    if (!matches.length) {
      // Never rely on the folding helper alone: ask the disk directly with a
      // non-creating lookup so OS-specific aliases (e.g. Unicode folding quirks)
      // cannot be mistaken for absent files or folders.
      if (!otherSpellings && ((await dir.hasFile([name])) || (await dir.hasDirectory([name])))) {
        const at = segments.slice(0, index + 1).join("/");
        throw new Error(
          `A file or folder already opens as "${at}" on this disk (different spelling of an existing entry). Nothing was written.`,
        );
      }
      return null;
    }
    if (matches.length !== 1 || matches[0].name !== name) {
      const spelled = [...segments.slice(0, index), matches[0].name].join("/");
      if (matches.length === 1 && otherSpellings?.has(spelled)) return null;
      throw new Error(`Case collision at ${path}. Manual inspection required.`);
    }
    if (index < segments.length - 1) {
      if (matches[0].kind !== "directory")
        throw new Error(`File/directory collision at ${path}.`);
      dir = await dir.getDirectory([name]);
    } else {
      if (matches[0].kind !== "file")
        throw new Error(`File/directory collision at ${path}.`);
      const stat = await dir.statFile([name]);
      const actual = await hashStream(await dir.readFileStream([name]), {
        signal,
      });
      if (stat.size !== actual.size) throw new Error(`Unstable file: ${path}`);
      return {
        path,
        size: actual.size,
        sha256: actual.sha256,
        lastModified: stat.lastModified,
      };
    }
  }
  return null;
}
const same = (a: FileEntry | null, b: FileEntry | null) =>
  a && b ? a.sha256 === b.sha256 && a.size === b.size : a === b;
/** "directory" / "missing" / "other" (a file, or a parent that is not a folder).
 * Established from exact directory entries using `nameFoldKey` plus a direct
 * non-creating disk lookup when absent. */
async function folderState(
  root: FileSystemDirectoryAdapter,
  path: string,
  otherSpellings?: ReadonlySet<string>,
): Promise<"directory" | "missing" | "other"> {
  const segments = splitAndValidatePath(path);
  let dir = root;
  for (const [index, name] of segments.entries()) {
    const entries = await dir.listEntries();
    const key = nameFoldKey(name);
    const uncertain = entries.find((e) => isNameAliasUncertain(e.name, name));
    if (uncertain) {
      const spelled = [...segments.slice(0, index), uncertain.name].join("/");
      if (otherSpellings?.has(spelled)) return "missing";
      throw new Error(
        `Uncertain spelling conflict at ${path} (collides with "${spelled}"). Manual inspection required.`,
      );
    }
    const matches = entries.filter((e) => nameFoldKey(e.name) === key);
    if (!matches.length) {
      if (!otherSpellings && ((await dir.hasFile([name])) || (await dir.hasDirectory([name])))) {
        const at = segments.slice(0, index + 1).join("/");
        throw new Error(
          `A file or folder already opens as "${at}" on this disk (different spelling of an existing entry). Nothing was written.`,
        );
      }
      return "missing";
    }
    if (matches.length !== 1 || matches[0].name !== name) {
      const spelled = [...segments.slice(0, index), matches[0].name].join("/");
      if (matches.length === 1 && otherSpellings?.has(spelled)) return "missing";
      throw new Error(`Case collision at ${path}. Manual inspection required.`);
    }
    if (matches[0].kind !== "directory") return "other";
    if (index < segments.length - 1) dir = await dir.getDirectory([name]);
  }
  return "directory";
}
const folderDepth = (path: string) => path.split("/").length;
/** Every path an operation names, with the folders above each. */
function plannedPaths(record: ApplicationRecord) {
  const paths = new Set<string>();
  for (const action of [...changedActions(record), ...record.plan.folderActions]) {
    const segments = action.path.split("/");
    for (let i = 1; i <= segments.length; i++)
      paths.add(segments.slice(0, i).join("/"));
  }
  return paths;
}
function stagedPath(
  op: ApplicationOperation,
  side: "before" | "source",
  index: number,
) {
  return applicationStagedPath(
    op.destinationBranchId,
    op.operationId,
    side,
    index,
  );
}
async function verifiedFile(
  dir: FileSystemDirectoryAdapter,
  path: string[],
  expected: FileEntry,
  signal?: AbortSignal,
) {
  const result = await hashStream(await dir.readFileStream(path), { signal });
  if (result.sha256 !== expected.sha256 || result.size !== expected.size)
    throw new Error(
      `Staged/recovered file verification failed for ${expected.path}.`,
    );
}
async function stageFile(
  vault: FileSystemDirectoryAdapter,
  path: string[],
  source: FileSystemDirectoryAdapter,
  sourcePath: string[],
  expected: FileEntry,
  signal?: AbortSignal,
) {
  const result = await vault.writeFileStream(
    path,
    await source.readFileStream(sourcePath),
    { signal, exclusive: true },
  );
  if (result.bytesWritten !== expected.size)
    throw new Error(`Incomplete staged copy: ${expected.path}`);
  await verifiedFile(vault, path, expected, signal);
}
function progress(
  options: CopyOptions,
  phase: "restoring_files" | "verifying_restored_files",
  path: string,
  count: number,
  total: number,
  bytes: number,
) {
  options.onProgress?.({
    phase,
    currentFile: path,
    processedFiles: count,
    totalFiles: total,
    processedBytes: bytes,
    totalBytes: bytes,
    message: `${phase === "restoring_files" ? "Applying" : "Verifying"} ${path}…`,
  });
}
const MAX_EVENT_ATTEMPTS = 999;
/**
 * Creates a new folder named by a fresh event ID (YYYYMMDD-HHMMSS, then -2, -3, ...) with
 * exclusiveCreate. Only an "already exists" clash moves to the next candidate; any other
 * error is rethrown unchanged. Nothing existing is ever reused or overwritten.
 */
export async function createEventFolder(
  vault: FileSystemDirectoryAdapter,
  now: (() => Date) | undefined,
  folderFor: (eventId: string) => string[],
  what: string,
): Promise<string> {
  const base = eventIdBase(now ? now() : new Date());
  for (let attempt = 1; attempt <= MAX_EVENT_ATTEMPTS; attempt++) {
    const candidate = eventIdCandidate(base, attempt);
    try {
      await vault.getDirectory(folderFor(candidate), {
        create: true,
        exclusiveCreate: true,
      });
      return candidate;
    } catch (error) {
      if (!(error instanceof FileConflictError)) throw error;
    }
  }
  throw new Error(
    `No free ${what} ID for ${base}: all ${MAX_EVENT_ATTEMPTS} candidates are taken. Nothing was written.`,
  );
}
/**
 * First durable step of every operation (Apply and replace): a fresh event-ID
 * folder (never reused) and its sealed `plan.json`, read back. A durable plan
 * precedes staging; a durable attempt precedes each write, so any uncertain
 * outcome remains discoverable.
 */
async function startOperation(
  vault: FileSystemDirectoryAdapter,
  options: Pick<ApplicationOptions, "now">,
  body: Pick<ApplicationRecord, "sourceBranchId" | "review" | "plan">,
): Promise<ApplicationOperation> {
  const branchId = body.plan.destinationBranchId;
  const now = options.now ? options.now() : new Date();
  const operationId = await createEventFolder(
    vault,
    () => now,
    (id) => applicationPath(branchId, id),
    "application",
  );
  const record: ApplicationRecord = sealApplication({
    schemaVersion: 1 as const,
    kind: "cadtree-file-application" as const,
    operationId,
    createdAt: now.toISOString(),
    sourceBranchId: body.sourceBranchId,
    review: body.review,
    plan: body.plan,
  });
  const text = JSON.stringify(record, null, 2);
  const planPath = applicationPlanPath(branchId, operationId);
  await vault.writeFileText(planPath, text, {
    exclusive: true,
  });
  if ((await vault.readFileText(planPath)) !== text)
    throw new Error(
      "The plan could not be read back. Reopen the project and look at the kept operation.",
    );
  return {
    operationId,
    destinationBranchId: branchId,
    relativePath: applicationPath(branchId, operationId).join("/"),
    status: "unresolved",
    record,
    events: [],
  };
}
/**
 * Verified copies in the vault of every changed path: the after-state from its
 * stored object (`source/`), the current bytes (`before/`) after checking they
 * still match the plan. Ends with the `staged` event. No working-folder write.
 */
async function stageOperation(
  vault: FileSystemDirectoryAdapter,
  working: FileSystemDirectoryAdapter,
  op: ApplicationOperation,
  options: ApplicationOptions,
) {
  const record = op.record!;
    const actions = changedActions(record);
    for (const [index, action] of actions.entries()) {
      throwIfCancelled(options.signal);
      progress(
        options,
        "verifying_restored_files",
        action.path,
        index,
        actions.length,
        0,
      );
      if (action.after) {
        const verification = await verifyStoredObject(
          vault,
          action.after.sha256,
          action.after.size,
          options.signal,
        );
        if (!verification.valid)
          throw new Error(
            `Source object unavailable for ${action.path}: ${verification.reason}. This change is unfinished; choose Put files back as they were before retrying.`,
          );
        await stageFile(
          vault,
          stagedPath(op, "source", index),
          vault,
          getObjectPathSegments(action.after.sha256),
          action.after,
          options.signal,
        );
      }
      if (
        !same(
          await currentFile(working, action.path, options.signal),
          action.before,
        )
      )
        throw new Error(
          `Destination changed before staging ${action.path}. Reopen the project and choose Put files back as they were.`,
        );
      if (action.before)
        await stageFile(
          vault,
          stagedPath(op, "before", index),
          working,
          splitAndValidatePath(action.path),
          action.before,
          options.signal,
        );
    }
    for (const folder of foldersToCreate(record)) {
      throwIfCancelled(options.signal);
      if ((await folderState(working, folder.path)) !== "missing")
        throw new Error(
          `Destination changed before staging: folder "${folder.path}" already exists. Nothing was written.`,
        );
    }
    await appendApplicationEvent(vault, op, { kind: "staged" });
}
/**
 * The working-folder writes of an operation, after staging: folders created,
 * files written or removed (each with an attempt event, a check that the bytes
 * still match `before`, a verified result and a written event), then folders
 * removed. Stops at the first difference; recovery undoes what was written.
 */
async function writeOperation(
  vault: FileSystemDirectoryAdapter,
  working: FileSystemDirectoryAdapter,
  op: ApplicationOperation,
  options: ApplicationOptions,
) {
  const record = op.record!;
  const actions = changedActions(record);
    // Folders first (shallowest first), so files can land in them; removals come
    // after the file writes, deepest first, and only for folders that are empty.
    for (const folder of foldersToCreate(record)) {
      throwIfCancelled(options.signal);
      await appendApplicationEvent(vault, op, {
        kind: "attempt",
        path: folder.path,
      });
      try {
        await working.getDirectory(splitAndValidatePath(folder.path), {
          create: true,
          exclusiveCreate: true,
        });
      } catch (error) {
        if (error instanceof FileConflictError)
          throw new Error(
            `Destination changed at ${folder.path}; stopped. Reopen to recover; unexpected edits will be kept.`,
          );
        throw error;
      }
      if ((await folderState(working, folder.path)) !== "directory")
        throw new Error(
          `Applied result verification failed at ${folder.path}; choose Put files back as they were.`,
        );
      await appendApplicationEvent(vault, op, {
        kind: "written",
        path: folder.path,
      });
    }
    let bytes = 0;
    for (const [index, action] of actions.entries()) {
      throwIfCancelled(options.signal);
      progress(
        options,
        "restoring_files",
        action.path,
        index,
        actions.length,
        bytes,
      );
      await appendApplicationEvent(vault, op, {
        kind: "attempt",
        path: action.path,
      });
      if (
        !same(
          await currentFile(working, action.path, options.signal),
          action.before,
        )
      )
        throw new Error(
          `Destination changed at ${action.path}; stopped. Reopen to recover; unexpected edits will be kept.`,
        );
      throwIfCancelled(options.signal);
      if (action.after) {
        await verifiedFile(
          vault,
          stagedPath(op, "source", index),
          action.after,
          options.signal,
        );
        await working.writeFileStream(
          splitAndValidatePath(action.path),
          await vault.readFileStream(stagedPath(op, "source", index)),
          { signal: options.signal, exclusive: action.before === null },
        );
      } else await working.removeEntry(splitAndValidatePath(action.path));
      if (
        !same(
          await currentFile(working, action.path, options.signal),
          action.after,
        )
      )
        throw new Error(
          `Applied result verification failed at ${action.path}; choose Put files back as they were.`,
        );
      bytes += action.after?.size ?? 0;
      await appendApplicationEvent(vault, op, {
        kind: "written",
        path: action.path,
      });
    }
    for (const folder of foldersToRemove(record)) {
      throwIfCancelled(options.signal);
      await appendApplicationEvent(vault, op, {
        kind: "attempt",
        path: folder.path,
      });
      const segments = splitAndValidatePath(folder.path);
      if ((await folderState(working, folder.path)) !== "directory")
        throw new Error(
          `Destination changed at ${folder.path}; stopped. Reopen to recover; unexpected edits will be kept.`,
        );
      if ((await (await working.getDirectory(segments)).listEntries()).length)
        throw new Error(
          `Folder ${folder.path} is no longer empty; stopped. Nothing inside it was deleted. Reopen to recover.`,
        );
      await working.removeEntry(segments);
      if ((await folderState(working, folder.path)) !== "missing")
        throw new Error(
          `Applied result verification failed at ${folder.path}; choose Put files back as they were.`,
        );
      await appendApplicationEvent(vault, op, {
        kind: "written",
        path: folder.path,
      });
    }
}
/**
 * The apply steps of `applyAndSave`, for a caller that already holds the project
 * writer lock (`lock`). Checks, then writes (plan, staged copies, attempt/written
 * events, folder and file changes, full inventory check, `applied` last). Exported
 * so tests can stop at the `applied` state without saving.
 */
export async function applyUnderLock(
  vault: FileSystemDirectoryAdapter,
  review: ApplicationReview,
  options: ApplicationOptions,
  lock: ProjectWriterLock,
): Promise<{
  op: ApplicationOperation;
  plan: ApplyPreviewPlan;
  working: FileSystemDirectoryAdapter;
  state: VaultState;
}> {
  assertHoldsProjectWriterLock(lock, review.projectId);
  {
    throwIfCancelled(options.signal);
    const state = await openExistingVault(vault);
    const { plan, context } = recompute(state, review);
    noUnfinished(state, review.destinationBranchId);
    const working = await connections(
      vault,
      state,
      review.destinationBranchId,
      options,
    );
    await validateDirectoryIsolation(working, vault, "Working folder", "Saved versions folder");
    await cleanDestination(working, state, review, options);
    const op = await startOperation(vault, options, {
      sourceBranchId: context.source.manifest.branchId,
      review: structuredClone(review),
      plan: {
        mode: plan.mode,
        projectId: plan.projectId,
        sourceRevisionId: plan.sourceRevisionId,
        destinationRevisionId: plan.destinationRevisionId,
        baseRevisionId: plan.baseRevisionId,
        destinationBranchId: plan.destinationBranchId,
        reason: plan.reason,
        actions: structuredClone(plan.actions),
        folderActions: structuredClone(plan.folderActions),
      },
    });
    await stageOperation(vault, working, op, options);
    // Detect edits anywhere in the destination during staging, including new empty folders.
    const reloaded = await openExistingVault(vault);
    recompute(reloaded, review);
    const reconnected = await connections(
      vault,
      reloaded,
      review.destinationBranchId,
      options,
    );
    if (!(await reconnected.isSameEntry(working)))
      throw new Error(
        "Destination mapping changed during staging. Recover the kept operation before retrying.",
      );
    await cleanDestination(working, reloaded, review, options);
    await writeOperation(vault, working, op, options);
    const resultPaths = new Set(plan.resultFiles.map((f) => f.path));
    // An unreadable untracked lock or temp file never blocks the check, as in a scan.
    const rawResult = await readVerifiedInventory(working, options, resultPaths);
    const result = {
      ...rawResult,
      files: partitionSystemFiles(rawResult.files, resultPaths).files,
    };
    if (
      inventorySignature(result) !==
      inventorySignature({
        ...result,
        files: plan.resultFiles,
        directories: plan.resultDirectories,
      })
    )
      throw new Error(
        "The destination changed during the operation. Do not save the partial result; recover this operation.",
      );
    throwIfCancelled(options.signal);
    await appendApplicationEvent(vault, op, { kind: "applied" });
    op.status = "applied";
    return { op, plan, working, state };
  }
}
export interface ApplyAndSaveOptions extends ApplicationOptions {
  /** Test seam passed to the save: supplies each candidate revision record ID. */
  newRevisionId?: CaptureRevisionInput["newRevisionId"];
}
/**
 * `applyAndSave` either saved the result, or wrote it and then could not save it.
 * Anything that fails before the `applied` event is thrown (nothing written, or
 * an `unresolved` operation that the existing recovery undoes).
 */
export type ApplyAndSaveResult =
  | ({
      status: "saved";
      operation: ApplicationOperation;
      summary: string;
    } & CaptureRevisionResult)
  | {
      /** The working files hold the verified result; the operation stays
       * `applied`. A normal save (summary/notes below as a prefill) links its
       * provenance once, as after a manual Apply. */
      status: "not-saved";
      operation: ApplicationOperation;
      summary: string;
      notes: RevisionNotes;
      reason: string;
      error: unknown;
    };
/** "Brought back V3" or "Copied 2 files from <case>". */
export function applySaveSummary(
  state: VaultState,
  record: ApplicationRecord,
): string {
  if ((record.plan.mode ?? "merge") === "revert") {
    const source = state.revisions.find(
      (r) => r.manifest.revisionId === record.plan.sourceRevisionId,
    );
    return source
      ? `Brought back ${formatRevisionNumber(source.manifest.displayNumber)}`
      : "Brought back an earlier version";
  }
  const name =
    state.branches.find((b) => b.branchId === record.sourceBranchId)?.name ??
    "a design case";
  const files = changedActions(record).length;
  if (!files) {
    const folders = record.plan.folderActions.length;
    return `Copied ${folders} folder change${folders === 1 ? "" : "s"} from ${name}`;
  }
  return `Copied ${files} file${files === 1 ? "" : "s"} from ${name}`;
}
/**
 * Bring back (revert) or Copy files from a case (merge), then save the result as
 * a revision, all under ONE project writer lock (the lock cannot be taken twice:
 * see `captureUnderLock`). The apply steps are `applyUnderLock`'s;
 * the save is a normal capture whose fresh scan must equal the plan's result
 * (`expectedSnapshot`), so an edit made meanwhile is never swept in. Provenance is
 * linked by capture exactly as for a manual save after Apply (`captured` status,
 * identity transfers, the graph's copy links). The optional reason becomes the
 * revision's Why (`notes.problem`).
 */
export async function applyAndSave(
  vault: FileSystemDirectoryAdapter,
  review: ApplicationReview,
  options: ApplyAndSaveOptions,
): Promise<ApplyAndSaveResult> {
  return withProjectWriterLock(review.projectId, async (lock) => {
    const { op, plan, working, state } = await applyUnderLock(
      vault,
      review,
      options,
      lock,
    );
    const summary = applySaveSummary(state, op.record!);
    const notes: RevisionNotes = {
      problem: (review.reason ?? "").trim(),
      modification: "",
      observations: "",
    };
    try {
      const saved = await captureUnderLock(
        working,
        vault,
        {
          branchId: review.destinationBranchId,
          summary,
          notes,
          expectedSnapshot: {
            files: plan.resultFiles.map(({ path, sha256, size }) => ({
              path,
              sha256,
              size,
            })),
            directories: [...plan.resultDirectories],
          },
          workingFolders: options.workingFolders,
          resolveWorkingFolders: options.resolveWorkingFolders,
          newRevisionId: options.newRevisionId,
          signal: options.signal,
          onProgress: options.onProgress,
        },
        review.projectId,
        lock,
      );
      const linked = branchApplications(
        saved.vaultState,
        review.destinationBranchId,
      ).find((o) => o.operationId === op.operationId);
      return { status: "saved", operation: linked ?? op, summary, ...saved };
    } catch (error) {
      // The write succeeded; only the save did not. If the save did publish
      // before failing (e.g. a lost acknowledgement), report it as saved.
      try {
        const reloaded = await openExistingVault(vault);
        const current = branchApplications(
          reloaded,
          review.destinationBranchId,
        ).find((o) => o.operationId === op.operationId);
        const revision =
          current?.status === "captured"
            ? reloaded.revisions.find(
                (r) => r.manifest.revisionId === current.capturedRevisionId,
              )
            : undefined;
        if (current && revision)
          return {
            status: "saved",
            operation: current,
            summary,
            revision,
            vaultState: reloaded,
            quarantinedObjects: 0,
            cacheWarning: `The version was published, but its last step reported: ${error instanceof Error ? error.message : String(error)}`,
          };
        if (current) op.status = current.status;
      } catch {
        // Keep the in-memory `applied` operation; the vault is re-read later.
      }
      return {
        status: "not-saved",
        operation: op,
        summary,
        notes,
        reason: error instanceof Error ? error.message : String(error),
        error,
      };
    }
  });
}
/**
 * The scan a replace plan (Discard) is built from: every file hashed (never the
 * display cache) and untracked OS clutter kept, so clutter inside a folder being
 * removed is moved with it. Use it for the plan a confirmation shows, so its hash
 * matches the one rebuilt under the lock.
 */
export function scanForReplace(
  working: FileSystemDirectoryAdapter,
  branchId: string,
  baseline: RevisionManifest | null,
  options: CopyOptions = {},
): Promise<ScanResult> {
  return scanBranchChanges(working, branchId, baseline, {
    signal: options.signal,
    keepSystemFiles: true,
    onProgress: (path, count, bytes) =>
      options.onProgress?.({
        phase: "scanning_source",
        currentFile: path,
        processedFiles: count,
        totalFiles: count,
        processedBytes: bytes,
        totalBytes: bytes,
        message: `Checking working files: ${path}…`,
      }),
  });
}
export interface ReplaceWorkingFilesRequest extends ApplicationOptions {
  mode: ReplaceMode;
  projectId: string;
  branchId: string;
  /** Discard: the branch's latest saved revision. Get this version: the revision to take the file from. */
  targetRevisionId: string;
  /** The selected files and folders, as given to `buildReplacePlan`. */
  paths: readonly string[];
  /** `replacePlanHash` of the plan the user confirmed. */
  expectedPlanHash: string;
}
export interface ReplaceWorkingFilesResult {
  operation: ApplicationOperation;
  plan: ReplacePlan;
  /** Project-relative folder of the readable copy (`Discarded/<name>`), or null when nothing needed keeping. */
  keptAs: string | null;
  /** Paths whose readable copy could not be written (path too long); their copy stays in the vault. */
  keptInsideOnly: string[];
}
/**
 * Discard and Get this version ("restore-file": one file from an older
 * revision): makes the selected working paths match a
 * saved revision without saving, keeping a copy of what it replaces. Under the
 * project lock: a fresh full-hash scan, the plan rebuilt and compared with the
 * confirmed hash ("Changes differ from what you saw; review again"), then the
 * Apply write path: plan record, staged after/before copies (`staged`), the
 * readable copy in Discarded/ (`kept`), per-path attempt / check / write /
 * verify / written, folder changes, and `applied`, which for these modes is
 * terminal (`done`). Only the selected paths are checked and written; other
 * unsaved files are neither touched nor blocking. Anything that stops before
 * the first working-folder write changes nothing there; an interrupted write is
 * undone by `recoverApplication` from the staged copies.
 */
export async function replaceWorkingFiles(
  vault: FileSystemDirectoryAdapter,
  projectFolder: FileSystemDirectoryAdapter,
  request: ReplaceWorkingFilesRequest,
): Promise<ReplaceWorkingFilesResult> {
  return withProjectWriterLock(request.projectId, async (lock) => {
    assertHoldsProjectWriterLock(lock, request.projectId);
    throwIfCancelled(request.signal);
    const state = await openExistingVault(vault);
    if (state.project.projectId !== request.projectId)
      throw new Error("The project changed. Refresh and review again.");
    assertCaseWritable(state, request.branchId);
    noUnfinished(state, request.branchId);
    const working = await connections(vault, state, request.branchId, request);
    await validateDirectoryIsolation(working, vault, "Working folder", "Saved versions folder");
    const vaultPlace = await projectFolder.resolveRelativePath(vault);
    if (vaultPlace?.length !== 1 || vaultPlace[0] !== "vault")
      throw new Error(
        "The project folder does not hold this vault. Reopen the project. Nothing was changed.",
      );
    if ((await projectFolder.queryPermission("readwrite")) !== "granted")
      throw new FolderAccessError(
        "Read/write permission is required for the project folder. Reconnect explicitly.",
      );
    const scan = await scanForReplace(
      working,
      request.branchId,
      getBranchBaseline(state, request.branchId),
      request,
    );
    const plan = buildReplacePlan(
      state,
      scan,
      request.targetRevisionId,
      request.paths,
      request.mode,
      working.address,
    );
    if (replacePlanHash(plan) !== request.expectedPlanHash)
      throw new ReplacePlanChangedError();
    if (!plan.ready)
      throw new Error(`${plan.blockers.join(" ")} Nothing was changed.`);
    // Refuse before any record is written; checked again just before the first
    // working-folder write, for anything that appears while copies are kept.
    await assertReplaceRemovalsReady(working, plan);
    if (replaceKeepsCopy(plan)) {
      const at = request.now ? request.now() : new Date();
      if (!(await freeDiscardedName(projectFolder, at))) throw tooManyDiscards(at);
    }
    const choices = Object.fromEntries(
      [...plan.actions, ...plan.folderActions].map((action) => [
        action.path,
        { selected: true, decision: "use-source" as const },
      ]),
    );
    const op = await startOperation(vault, request, {
      sourceBranchId: request.branchId,
      review: {
        mode: plan.mode,
        projectId: plan.projectId,
        sourceRevisionId: plan.sourceRevisionId,
        destinationBranchId: plan.destinationBranchId,
        expectedPlanHash: request.expectedPlanHash,
        choices,
        reason: plan.reason,
      },
      plan: {
        mode: plan.mode,
        projectId: plan.projectId,
        sourceRevisionId: plan.sourceRevisionId,
        destinationRevisionId: plan.destinationRevisionId,
        baseRevisionId: plan.baseRevisionId,
        destinationBranchId: plan.destinationBranchId,
        reason: plan.reason,
        actions: structuredClone(plan.actions),
        folderActions: structuredClone(plan.folderActions),
        ...(plan.componentId ? { componentId: plan.componentId } : {}),
      },
    });
    await stageOperation(vault, working, op, request);
    const kept = await keepDiscardedCopy(projectFolder, vault, working, op, state, request);
    await appendApplicationEvent(vault, op, {
      kind: "kept",
      ...(kept.keptAs ? { keptAs: kept.keptAs } : {}),
    });
    await assertReplaceRemovalsReady(working, op.record!.plan, plan.mode);
    await writeOperation(vault, working, op, request);
    throwIfCancelled(request.signal);
    await appendApplicationEvent(vault, op, { kind: "applied" });
    op.status = "done";
    return { operation: op, plan, ...kept };
  });
}
interface DiscardedEntry {
  path: string;
  kind: "edit" | "new file" | "deleted file" | "new folder" | "deleted folder";
  /** The readable copy is in the Discarded folder. */
  copied: boolean;
  /** Vault copy (project-relative) when the readable one could not be written. */
  insideOnly?: string;
  sha256?: string;
}
/** The opaque refusal Chrome gives for a too-long path when the address is unknown. */
const isOpaqueRefusal = (error: unknown) =>
  typeof DOMException !== "undefined" &&
  error instanceof DOMException &&
  (error.name === "InvalidStateError" || error.name === "NotFoundError");
/**
 * The readable copy of a discard, after staging and before any working-folder
 * write: `Discarded/<YYYY-MM-DD HH.MM local>` (counter on a clash, created with
 * exclusiveCreate), each replaced file written from its verified staged
 * before-copy (exclusive, then hash-verified), each removed folder recreated,
 * and `_DISCARDED cAdtree.txt` written last. A copy whose path is too long is
 * skipped and listed as kept inside cAdtree only (the vault's staged copy stays).
 * Nothing is kept when the discard replaces no bytes and removes no folder.
 */
async function keepDiscardedCopy(
  projectFolder: FileSystemDirectoryAdapter,
  vault: FileSystemDirectoryAdapter,
  working: FileSystemDirectoryAdapter,
  op: ApplicationOperation,
  state: VaultState,
  options: ApplicationOptions,
): Promise<{ keptAs: string | null; keptInsideOnly: string[] }> {
  const record = op.record!;
  const actions = changedActions(record);
  if (!replaceKeepsCopy(record.plan))
    return { keptAs: null, keptInsideOnly: [] };
  const at = options.now ? options.now() : new Date();
  const parent = await projectFolder.getDirectory([DISCARDED_FOLDER], {
    create: true,
  });
  const base = discardedFolderBase(at);
  // The folder-name allocator's rules (case-insensitive clash, counter), bounded
  // so the prefix stays within the path budget; exclusiveCreate is the backstop.
  const taken = new Set(
    (await parent.listEntries()).map((entry) => clashKey(entry.name)),
  );
  let name: string | undefined;
  for (let n = 1; n <= DISCARDED_MAX_COUNTER && !name; n++) {
    const candidate = withCounter(base, n);
    if (taken.has(clashKey(candidate))) continue;
    try {
      await parent.getDirectory([candidate], {
        create: true,
        exclusiveCreate: true,
      });
      name = candidate;
    } catch (error) {
      if (!(error instanceof FileConflictError)) throw error;
    }
  }
  if (!name) throw tooManyDiscards(at);
  const folder = await parent.getDirectory([name]);
  const entries: DiscardedEntry[] = [];
  for (const action of foldersToRemove(record).reverse()) {
    throwIfCancelled(options.signal);
    try {
      await folder.getDirectory(splitAndValidatePath(action.path), {
        create: true,
      });
      entries.push({ path: action.path, kind: "new folder", copied: true });
    } catch (error) {
      if (!(error instanceof PathTooLongError) && !isOpaqueRefusal(error)) throw error;
      entries.push({ path: action.path, kind: "new folder", copied: false });
    }
  }
  for (const action of foldersToCreate(record))
    entries.push({ path: action.path, kind: "deleted folder", copied: false });
  for (const [index, action] of actions.entries()) {
    throwIfCancelled(options.signal);
    if (!action.before) {
      entries.push({ path: action.path, kind: "deleted file", copied: false });
      continue;
    }
    const kind = action.after ? "edit" : "new file";
    const staged = stagedPath(op, "before", index);
    const segments = splitAndValidatePath(action.path);
    // Reading the vault copy is outside the path-failure handling: if it fails,
    // the discard stops before any working file changes.
    const source = await vault.readFileStream(staged);
    try {
      const result = await folder.writeFileStream(segments, source, {
        signal: options.signal,
        exclusive: true,
      });
      if (result.bytesWritten !== action.before.size)
        throw new Error(`Incomplete discarded copy: ${action.path}`);
      await verifiedFile(folder, segments, action.before, options.signal);
      entries.push({ path: action.path, kind, copied: true, sha256: action.before.sha256 });
    } catch (error) {
      if (!(error instanceof PathTooLongError)) {
        if (!isOpaqueRefusal(error)) throw error;
        // An opaque refusal counts as a path failure only while the vault copy
        // is intact (re-verified here); otherwise it stops the discard.
        await verifiedFile(vault, staged, action.before, options.signal);
      }
      await removePartialCopy(folder, segments);
      entries.push({
        path: action.path,
        kind,
        copied: false,
        insideOnly: ["vault", ...staged].join("/"),
        sha256: action.before.sha256,
      });
    }
  }
  const noteName = actions.some(
    (a) => a.before && pathFoldKey(a.path) === pathFoldKey(DISCARDED_NOTE_FILENAME),
  )
    ? DISCARDED_NOTE_FALLBACK
    : DISCARDED_NOTE_FILENAME;
  const target = state.revisions.find(
    (r) => r.manifest.revisionId === record.plan.sourceRevisionId,
  );
  const text = discardedNoteText({
    at,
    projectName: state.project.name,
    caseName:
      state.branches.find((b) => b.branchId === record.plan.destinationBranchId)
        ?.name ?? record.plan.destinationBranchId,
    workingFolder: working.name,
    revision: target
      ? `${formatRevisionNumber(target.manifest.displayNumber)} (${target.manifest.revisionId})`
      : record.plan.sourceRevisionId,
    operation: ["vault", ...applicationPath(op.destinationBranchId, op.operationId)].join("/"),
    restore: record.plan.mode === "restore-file",
    entries: entries.sort((a, b) => a.path.localeCompare(b.path)),
  });
  const notePath = [noteName];
  await folder.writeFileText(notePath, text, { exclusive: true });
  if ((await folder.readFileText(notePath)) !== text)
    throw new Error(
      "The note of the discarded copy did not read back. No working files were changed.",
    );
  return {
    keptAs: discardedFolderPath(name).join("/"),
    keptInsideOnly: entries.filter((e) => e.insideOnly).map((e) => e.path),
  };
}
/** Removes what a failed readable-copy write may have left (only that file, best effort). */
async function removePartialCopy(
  folder: FileSystemDirectoryAdapter,
  segments: string[],
) {
  try {
    const parent = await folder.getDirectory(segments.slice(0, -1));
    if (
      (await parent.listEntries()).some(
        (entry) => entry.kind === "file" && entry.name === segments.at(-1),
      )
    )
      await parent.removeEntry([segments.at(-1)!]);
  } catch {
    // Nothing was written there, or it cannot be removed: the note still says
    // the readable copy is missing and where the vault keeps it.
  }
}
/**
 * Read-only: the first free `Discarded/` name for `at` (counter up to
 * DISCARDED_MAX_COUNTER), or undefined when all are taken. Checked before an
 * operation starts; the exclusive create later is the backstop.
 */
async function freeDiscardedName(
  projectFolder: FileSystemDirectoryAdapter,
  at: Date,
): Promise<string | undefined> {
  const base = discardedFolderBase(at);
  const entry = (await projectFolder.listEntries()).find(
    (e) => e.name === DISCARDED_FOLDER,
  );
  const taken = new Set(
    entry?.kind === "directory"
      ? (
          await (await projectFolder.getDirectory([DISCARDED_FOLDER])).listEntries()
        ).map((e) => clashKey(e.name))
      : [],
  );
  for (let n = 1; n <= DISCARDED_MAX_COUNTER; n++) {
    const candidate = withCounter(base, n);
    if (!taken.has(clashKey(candidate))) return candidate;
  }
  return undefined;
}
const tooManyDiscards = (at: Date) =>
  new Error(
    `Too many discards in the same minute (${discardedFolderBase(at)}). Wait a minute and try again. No working files were changed.`,
  );
/** Text of `_DISCARDED cAdtree.txt`. Pure. */
export function discardedNoteText(input: {
  at: Date;
  projectName: string;
  caseName: string;
  workingFolder: string;
  revision: string;
  operation: string;
  /** Get this version: the file was replaced by an older version, not discarded. */
  restore?: boolean;
  entries: DiscardedEntry[];
}): string {
  const lines: string[] = [
    input.restore ? "cAdtree: file replaced by Get this version" : "cAdtree: discarded changes",
    "",
    input.restore
      ? "This folder keeps a copy of the working file that Get this version replaced in cAdtree."
      : "This folder keeps copies of unsaved changes that were discarded in cAdtree.",
    "cAdtree never deletes it. Delete it yourself when you no longer need it.",
    "The copies were made just before the working files were replaced. If that step was",
    "interrupted and then undone in cAdtree, the files are back in the working folder as well",
    "and these copies are spares.",
    "",
    `Discarded at (UTC): ${input.at.toISOString()}`,
    `Project: ${input.projectName}`,
    `Case: ${input.caseName}`,
    `Working folder: working/${input.workingFolder}`,
    `${input.restore ? "Got this version from" : "Went back to"}: ${input.revision}`,
    `cAdtree record: ${input.operation}`,
    "",
    input.restore ? "WHAT WAS REPLACED" : "WHAT WAS DISCARDED",
  ];
  const what: Record<DiscardedEntry["kind"], string> = {
    edit: input.restore ? "Replaced file" : "Unsaved edit",
    "new file": "Unsaved new file",
    "deleted file": "Unsaved deletion",
    "new folder": "Unsaved new folder",
    "deleted folder": "Unsaved folder deletion",
  };
  for (const entry of input.entries) {
    const where = entry.copied
      ? "copy in this folder"
      : entry.insideOnly
        ? "kept inside cAdtree only (see below)"
        : entry.kind === "new folder"
          ? "not copied (path too long)"
          : "put back from the saved version; nothing to keep";
    lines.push(`  ${what[entry.kind]}: ${entry.path}`, `    ${where}`);
  }
  const inside = input.entries.filter((e) => e.insideOnly);
  if (inside.length) {
    lines.push(
      "",
      "KEPT INSIDE cAdtree ONLY",
      "The path was too long for a readable copy here. The bytes are kept in the vault:",
    );
    for (const entry of inside)
      lines.push(
        `  ${entry.path}`,
        `    ${entry.insideOnly}`,
        `    SHA-256 ${entry.sha256}`,
      );
  }
  lines.push(
    "",
    "HOW TO PUT FILES BACK",
    `Copy a file from this folder to the same place under working/${input.workingFolder}/ in the`,
    "project folder (same relative path), replacing the file there. It then shows as an unsaved",
    "change in cAdtree.",
  );
  if (inside.length)
    lines.push(
      "For a file kept inside cAdtree only, copy the .bin file named above to that place and",
      "rename it to the original name; its SHA-256 checksum must match the one above.",
    );
  return `${lines.join("\n")}\n`;
}
/**
 * Before a replace writes anything (no record yet) and again before its first
 * working-folder write: each folder it removes must hold nothing but what the
 * plan removes (its files, clutter included, and its removed subfolders).
 * Something that appeared since the scan stops here: before the operation
 * started, with `ReplacePlanChangedError` (nothing was written, review again);
 * once it has started (`startedMode`), with a plain error, because its record
 * and kept copy exist and the unfinished operation must be undone first.
 */
async function assertReplaceRemovalsReady(
  working: FileSystemDirectoryAdapter,
  plan: Pick<ReplacePlan, "actions" | "folderActions">,
  startedMode?: ReplaceMode,
) {
  const removed = new Set(
    plan.folderActions
      .filter((action) => action.operation === "remove")
      .map((action) => action.path),
  );
  const deleted = new Set(
    plan.actions
      .filter((action) => action.operation === "delete")
      .map((action) => action.path),
  );
  const appeared: string[] = [];
  for (const path of removed) {
    let entries;
    try {
      entries = await (
        await working.getDirectory(splitAndValidatePath(path))
      ).listEntries();
    } catch {
      appeared.push(path);
      continue;
    }
    for (const entry of entries) {
      const child = `${path}/${entry.name}`;
      if (!(entry.kind === "directory" ? removed : deleted).has(child))
        appeared.push(child);
    }
  }
  if (!appeared.length) return;
  if (!startedMode) throw new ReplacePlanChangedError(appeared);
  const name = operationName(startedMode);
  throw new Error(
    `Changes differ from what you saw: ${appeared.join(", ")}. No working files were changed. Choose Put files back as they were (see the notice at the top), then try again.`,
  );
}
export interface RecoveryResult {
  manualPaths: string[];
  nothingWritten?: boolean;
  /** Browser swap files found beside the files of this change. Never removed. */
  swapFiles?: string[];
  /** Folders the change made that stay because they hold a swap file. */
  keptFolders?: string[];
  /** Empty files removed where the change was adding a file; a copy is kept. */
  removedEmpty?: string[];
}
export async function recoverApplication(
  vault: FileSystemDirectoryAdapter,
  projectId: string,
  branchId: string,
  operationId: string,
  options: ApplicationOptions,
): Promise<RecoveryResult> {
  return withProjectWriterLock(projectId, async () => {
    const state = await openExistingVault(vault);
    if (state.project.projectId !== projectId)
      throw new Error("The project changed.");
    const op = branchApplications(state, branchId).find(
      (o) => o.operationId === operationId,
    );
    if (!op?.record || op.status !== "unresolved")
      throw new Error(
        "Only an unfinished Bring back or Copy can be recovered here. If its records are unavailable, look at it yourself; a Bring back or Copy that was written can be saved (Save now) or left unsaved (Don't save it).",
      );
    const working = await connections(vault, state, branchId, options);
    // The records as the stopped run left them, before this run adds to them.
    const earlier = [...op.events];
    // With an incomplete record, a path with no attempt record may still have
    // been written, so every path of the plan counts as possibly attempted.
    const uncertain = (op.emptyEvents ?? 0) > 0;
    await appendApplicationEvent(vault, op, { kind: "recovery-start" });
    // Every write to the folder is preceded by a verified attempt record. With
    // all records complete and none of those, nothing was written: what the
    // folder holds now is the user's own.
    if (!uncertain && !earlier.some((e) => e.kind === "attempt")) {
      await appendApplicationEvent(vault, op, { kind: "recovered" });
      return { manualPaths: [], nothingWritten: true };
    }
    const actions = changedActions(op.record);
    const planned = plannedPaths(op.record);
    const pathsOf = (kind: ApplicationEventKind) =>
      new Set(earlier.filter((e) => e.kind === kind).map((e) => e.path));
    const touched: Set<string | undefined> = uncertain
        ? new Set(
            [...actions, ...op.record.plan.folderActions].map((a) => a.path),
          )
        : pathsOf("attempt"),
      written = pathsOf("written");
    // True when an earlier Put files back found this file missing and started to
    // write it, with no record about anything else since. An empty file there
    // is what that write left.
    const provenMissing = (path: string) => {
      for (let i = earlier.length - 1; i >= 0; i--) {
        const event = earlier[i];
        if (event.kind === "recovery-start") continue;
        if (event.kind !== "recovery-attempt" || event.path !== path) break;
        if (event.missing) return true;
      }
      return false;
    };
    const manualPaths: string[] = [],
      removedEmpty: string[] = [],
      keptFolders: string[] = [];
    // Nothing is put back under a path that is already left for the user.
    const blocked = (path: string) =>
      manualPaths.some((manual) =>
        pathFoldKey(`${path}/`).startsWith(pathFoldKey(`${manual}/`)),
      );
    // The recovery ID is allocated lazily, when the first copy is kept.
    let recoveryId: string | undefined;
    const keepCopy = async (index: number, path: string, file: FileEntry) => {
      recoveryId ??= await createEventFolder(
        vault,
        options.now,
        (id) => applicationUnexpectedFolder(branchId, operationId, id),
        "recovery",
      );
      await stageFile(
        vault,
        applicationUnexpectedPath(branchId, operationId, recoveryId, index),
        working,
        splitAndValidatePath(path),
        file,
        options.signal,
      );
    };
    const putBackFile = async (index: number) => {
      const action = actions[index];
      throwIfCancelled(options.signal);
      // Where the file has to be absent, the other spelling that belongs to
      // another step of this operation is that step's business, not this one's.
      const read = () =>
        currentFile(
          working,
          action.path,
          options.signal,
          action.before === null ? planned : undefined,
        );
      let current: FileEntry | null;
      try {
        current = await read();
      } catch (error) {
        if (options.signal?.aborted) throw error;
        manualPaths.push(action.path);
        return;
      }
      if (same(current, action.before)) return;
      // Putting a missing file back overwrites nothing, so it needs no proof.
      // This is also the way out after a kept file is moved out of the folder.
      const missing = current === null && action.before !== null;
      const applied = touched.has(action.path) && same(current, action.after);
      // An empty file proves nothing about who made it. Where a file was being
      // added it goes only after a copy is kept; where a file was there before,
      // only the records of an earlier recovery can show it is a leftover.
      const empty = !uncertain && current?.size === 0;
      const emptyAdded =
        empty &&
        action.before === null &&
        touched.has(action.path) &&
        !written.has(action.path);
      const emptyLeftover =
        empty && action.before !== null && provenMissing(action.path);
      if (!missing && !applied && !emptyAdded && !emptyLeftover) {
        // Retain a verified copy of unexpected bytes as well as leaving the live
        // file untouched. No blind rollback of truncated writes or later CAD edits.
        if (current) await keepCopy(index, action.path, current);
        manualPaths.push(action.path);
        return;
      }
      if (action.before)
        await verifiedFile(
          vault,
          stagedPath(op, "before", index),
          action.before,
          options.signal,
        );
      else if (!applied) await keepCopy(index, action.path, current!);
      await appendApplicationEvent(vault, op, {
        kind: "recovery-attempt",
        path: action.path,
        ...(current === null ? { missing: true as const } : {}),
      });
      // Second read prevents a slow backup read from authorizing a later edit.
      if (!same(await read(), current)) {
        manualPaths.push(action.path);
        return;
      }
      throwIfCancelled(options.signal);
      if (action.before)
        await working.writeFileStream(
          splitAndValidatePath(action.path),
          await vault.readFileStream(stagedPath(op, "before", index)),
          { signal: options.signal, exclusive: current === null },
        );
      else await working.removeEntry(splitAndValidatePath(action.path));
      if (!same(await read(), action.before))
        throw new Error(
          `Recovery verification failed for ${action.path}. Records are kept.`,
        );
      if (!action.before && !applied) removedEmpty.push(action.path);
    };
    // Undo in reverse. What the change added goes first, then the folders it
    // made, so that a name that differs only in capitals is free again.
    for (const [index, action] of actions.entries())
      if (action.before === null) await putBackFile(index);
    await removeCreatedFolders(
      vault,
      op,
      working,
      state,
      touched,
      manualPaths,
      keptFolders,
      options,
    );
    // Then the folders it removed come back (shallowest first, so files can be
    // restored into them). Never touches a folder that is already there.
    for (const folder of foldersToRemove(op.record).reverse()) {
      throwIfCancelled(options.signal);
      if (!touched.has(folder.path) || blocked(folder.path)) continue;
      let found;
      try {
        found = await folderState(working, folder.path, planned);
      } catch (error) {
        if (options.signal?.aborted) throw error;
        manualPaths.push(folder.path);
        continue;
      }
      if (found === "directory") continue;
      if (found === "other") {
        manualPaths.push(folder.path);
        continue;
      }
      await appendApplicationEvent(vault, op, {
        kind: "recovery-attempt",
        path: folder.path,
      });
      try {
        await working.getDirectory(splitAndValidatePath(folder.path), {
          create: true,
          exclusiveCreate: true,
        });
      } catch (error) {
        if (!(error instanceof FileConflictError)) throw error;
        manualPaths.push(folder.path);
        continue;
      }
      if ((await folderState(working, folder.path)) !== "directory")
        throw new Error(
          `Recovery verification failed for ${folder.path}. Records are kept.`,
        );
    }
    for (const [index, action] of actions.entries())
      if (action.before !== null && !blocked(action.path))
        await putBackFile(index);
    let swapFiles: string[] = [];
    if (!manualPaths.length) {
      await appendApplicationEvent(vault, op, { kind: "recovered" });
      // Real files of the case, never mistaken for a swap file.
      const realFiles = new Set([
        ...actions.map((a) => a.path),
        ...(state.revisions
          .find(
            (r) =>
              r.manifest.revisionId === op.record!.plan.destinationRevisionId,
          )
          ?.manifest.files.map((f) => f.path) ?? []),
      ]);
      swapFiles = await findSwapFiles(
        working,
        actions.map((a) => a.path),
        keptFolders,
        realFiles,
      );
    }
    return {
      manualPaths,
      ...(swapFiles.length ? { swapFiles } : {}),
      ...(keptFolders.length ? { keptFolders } : {}),
      ...(removedEmpty.length ? { removedEmpty } : {}),
    };
  });
}
/**
 * A write stopped by a crash or a closed tab can leave the browser's swap file,
 * "<name>.crswap" (or "<name>.1.crswap"), beside the target. Nothing proves who
 * wrote one and it blocks nothing, so it is only named to the user: never read,
 * never removed. A folder that cannot be listed is passed over.
 */
async function findSwapFiles(
  working: FileSystemDirectoryAdapter,
  paths: string[],
  keptFolders: string[],
  realFiles: ReadonlySet<string>,
) {
  const found = new Set<string>();
  const entriesOf = async (segments: string[]) => {
    let dir = working;
    for (const folder of segments) {
      const entry = (await dir.listEntries()).find((e) => e.name === folder);
      if (entry?.kind !== "directory") return [];
      dir = await dir.getDirectory([folder]);
    }
    return dir.listEntries();
  };
  const collect = async (
    segments: string[],
    matches: (name: string) => boolean,
  ) => {
    try {
      for (const entry of await entriesOf(segments)) {
        const path = [...segments, entry.name].join("/");
        if (entry.kind === "file" && matches(entry.name) && !realFiles.has(path))
          found.add(path);
      }
    } catch {
      /* Only a notice: recovery has already finished. */
    }
  };
  for (const path of paths) {
    const segments = splitAndValidatePath(path);
    const name = segments.pop()!;
    await collect(
      segments,
      (other) =>
        other.startsWith(`${name}.`) &&
        /^(\d+\.)?crswap$/.test(other.slice(name.length + 1)),
    );
  }
  for (const folder of keptFolders)
    await collect(splitAndValidatePath(folder), isSwapName);
  return [...found].sort();
}
const isSwapName = (name: string) => /\.crswap$/i.test(name);
/**
 * Remove the folders this apply created, after the files it added are gone.
 * Candidates are the created folder actions and the parent folders that file adds and
 * created folders brought along (never folders the destination baseline already had).
 * Deepest first; only a folder that is empty is removed. One that holds nothing but
 * swap files stays and is named; anything else is reported for manual inspection.
 * No file is ever deleted.
 */
async function removeCreatedFolders(
  vault: FileSystemDirectoryAdapter,
  op: ApplicationOperation,
  working: FileSystemDirectoryAdapter,
  state: VaultState,
  touched: Set<string | undefined>,
  manualPaths: string[],
  keptFolders: string[],
  options: ApplicationOptions,
) {
  const record = op.record!;
  const touchedAdds = changedActions(record)
    .filter((a) => a.operation === "add" && touched.has(a.path))
    .map((a) => a.path);
  const touchedCreates = foldersToCreate(record)
    .filter((a) => touched.has(a.path))
    .map((a) => a.path);
  const candidates = new Set<string>(touchedCreates);
  // A replace plan lists every folder it creates (missing parents included), so
  // exactly those are candidates; the baseline does not describe the working
  // folder it started from.
  const replace = isReplaceMode(record.plan.mode);
  if (!replace)
    for (const path of [...touchedAdds, ...touchedCreates]) {
      const segments = path.split("/");
      for (let i = 1; i < segments.length; i++)
        candidates.add(segments.slice(0, i).join("/"));
    }
  if (!candidates.size) return;
  const baseline = state.revisions.find(
    (r) => r.manifest.revisionId === record.plan.destinationRevisionId,
  );
  const baselineDirs = new Set(baseline?.manifest.directories ?? []);
  const ordered = [...candidates]
    .filter((path) => replace || !baselineDirs.has(path))
    .sort((a, b) => folderDepth(b) - folderDepth(a) || a.localeCompare(b));
  for (const path of ordered) {
    throwIfCancelled(options.signal);
    let current;
    try {
      // Every candidate is a folder to remove, so another spelling that the
      // operation also names counts as already gone.
      current = await folderState(working, path, plannedPaths(record));
    } catch (error) {
      if (options.signal?.aborted) throw error;
      manualPaths.push(path);
      continue;
    }
    if (current === "missing") continue;
    const inspect = async () => {
      const entries = await (
        await working.getDirectory(splitAndValidatePath(path))
      ).listEntries();
      if (!entries.length) return "empty";
      return entries.every((entry) =>
        entry.kind === "file"
          ? isSwapName(entry.name)
          : keptFolders.includes(`${path}/${entry.name}`),
      )
        ? "swap"
        : "other";
    };
    // A deeper manual path (or unknown baseline) keeps this folder as it is.
    const covered = () =>
      manualPaths.some((m) => m === path || m.startsWith(`${path}/`));
    let content: Awaited<ReturnType<typeof inspect>> = "other";
    if ((baseline || replace) && current === "directory" && !covered())
      content = await inspect();
    if (content === "swap") {
      keptFolders.push(path);
      continue;
    }
    if (content === "other") {
      if (!covered()) manualPaths.push(path);
      continue;
    }
    await appendApplicationEvent(vault, op, {
      kind: "recovery-attempt",
      path,
    });
    // Second read prevents a slow check from authorizing a later edit.
    const again = await inspect();
    if (again === "swap") keptFolders.push(path);
    else if (again === "other") manualPaths.push(path);
    if (again !== "empty") continue;
    await working.removeEntry(splitAndValidatePath(path));
    if ((await folderState(working, path)) !== "missing")
      throw new Error(
        `Recovery verification failed for ${path}. Records are kept.`,
      );
  }
}
export async function abandonApplication(
  vault: FileSystemDirectoryAdapter,
  projectId: string,
  branchId: string,
  operationId: string,
) {
  return withProjectWriterLock(projectId, async () => {
    const state = await openExistingVault(vault);
    if (state.project.projectId !== projectId)
      throw new Error("The project changed.");
    const op = branchApplications(state, branchId).find(
      (o) => o.operationId === operationId,
    );
    if (op?.status !== "applied")
      throw new Error(
        "Only a finished Bring back or Copy that is not yet saved can be left unsaved. Recover unfinished work first.",
      );
    await appendApplicationEvent(vault, op, { kind: "abandoned" });
  });
}
