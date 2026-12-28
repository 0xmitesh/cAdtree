/**
 * Whole-home Google Drive backup and restore service.
 *
 * Covers (D105, D106):
 * - Home metadata: `.cadtree-home.json`, `.cadtree-home/workspaces/`
 * - Each workspace's `.cadtree-workspace.json`
 * - Every ready project's `.cadtree/`, immutable `vault/` records, `_MAP cAdtree.txt`,
 *   and `_RESTORE cAdtree.html`
 * - Excludes `vault/staging/`, `vault/cache/`, `vault/quarantine/`, `working/`, `Discarded/`,
 *   and untracked OS clutter / temporary files.
 * - Leaves out a project with unsaved changes, and anything not ready, and backs up the rest.
 *   What was left out is returned and recorded on Drive (`.cadtree-backup-status.json`), so a
 *   partial backup is never presented as complete, and restoring from it says what it may miss.
 *   The record is marked unfinished before a run changes anything in the home's Drive folder and
 *   finished only after the home and workspace records are up, so a stopped run says so.
 *   Before adding to a project Drive already holds complete, the record also lists what that copy
 *   is made of, so a restore uses it until the project has been uploaded in full.
 *   An earlier copy of a left-out project stays on Drive untouched. Refuses when unsaved
 *   changes leave no project at all to back up. When damage does, it asks first: nothing on
 *   Drive changes until the user confirms a run that backs up no project.
 *   A record that cannot be read is kept until a run has copied every project folder Drive holds.
 * - Leaves out the copies kept by a finished Bring back, Copy files, Discard or Get this version
 *   that only repeat saved bytes.
 * - Never overwrites a revision record or immutable vault file whose checksum differs on Drive.
 * - Restores only into a new empty local folder, respects path-budget limits, downloads into staging,
 *   verifies every object with `verifyStoredObject`, and validates each project with `openExistingVault`.
 */

import { getBranchBaseline } from "../engine/branch-state";
import { componentWriteBlock } from "../engine/component-identity";
import { folderNameFor } from "../engine/folder-names";
import {
  FileConflictError,
  type FileSystemDirectoryAdapter,
  splitAndValidatePath,
  validateDirectoryIsolation,
} from "../engine/fs-adapter";
import { hashStream, hashString } from "../engine/hash";
import {
  homeIndexPath,
  homeReadmePath,
  projectMapPath,
  restorePagePath,
} from "../engine/offline-guide-paths";
import {
  BLOCK_PATH_CHARS,
  CASE_ALLOWANCE,
  CRSWAP_CHARS,
  PathBudgetError,
  checkWorstPath,
  joinAddress,
  longestOf,
  projectWorstPath,
  workspaceWorstPath,
} from "../engine/path-budget";
import {
  getObjectPathSegments,
  removeEmptyStagingSession,
  verifyStoredObject,
  writeAndVerifyObject,
} from "../engine/object-store";
import { referenceWriteBlock, verifyReferenceLibraryContent } from "../engine/references";
import {
  isEffectivelyEmpty,
  isSystemClutterName,
  isTemporaryFileName,
  scanBranchChanges,
  scanErrorDetail,
  shownPath,
} from "../engine/scanner";
import { type VaultState } from "../engine/types";
import { openExistingVault } from "../engine/vault-service";
import {
  type HomeIdentity,
  type HomeState,
  type HomeWorkspaceEntry,
  openHome,
} from "../engine/home-service";
import {
  type ManagedProject,
  managementChecksum,
  openWorkspace,
  resolveManagedProject,
} from "../engine/workspace-service";
import { applicationCaptureBlock, completedFiles, isFinishedOperation } from "../engine/application-records";
import { DRIVE_BACKUP_LOCK_HOLDER, withProjectWriterLock } from "../engine/locks";
import {
  DRIVE_FOLDER_MIME,
  type DriveAdapter,
  type DriveItem,
  DriveApiError,
  DriveChecksumError,
  DriveConflictError,
  verifyDriveItemIntegrity,
} from "./drive-adapter";
import { DriveOfflineError, DriveTokenExpiredError } from "./google-drive-auth";
import { md5Blob } from "./md5";

export const CADTREE_BACKUPS_FOLDER_NAME = "cAdtree Backups";

export interface BackupProgress {
  phase: "scanning" | "checking_drive" | "uploading" | "downloading" | "verifying" | "restoring";
  currentFile?: string;
  processedFiles: number;
  totalFiles: number;
  processedBytes: number;
  totalBytes: number;
  message: string;
}

export interface UnsavedProjectWarning {
  workspaceName: string;
  projectName: string;
  /** Project folder path inside the home. */
  path: string;
  branchName: string;
  reason: string;
  /** The browser's own message, for support. */
  detail?: string;
}

export interface SkippedBackupEntry {
  kind: "workspace" | "project";
  name: string;
  workspaceName?: string;
  status: string;
  reason: string;
  /** Folder path inside the home; absent when the workspace folder could not be found. */
  path?: string;
  /** Registration file name under `.cadtree-home/workspaces/` (workspaces only). */
  registration?: string;
  /** Tells unreadable workspaces apart: they have no readable name or folder (workspaces only). */
  key?: string;
}

/** Something a backup did not copy. Google Drive keeps any earlier copy of it as it was. */
export interface LeftOutEntry {
  kind: "workspace" | "project";
  name: string;
  workspaceName?: string;
  reason: string;
  path?: string;
  key?: string;
  hasEarlierCopy: boolean;
}

export interface HomeBackupPlan {
  /** Set after a run found that no project can be backed up, saved work or not. */
  nothingElseToBackUp?: boolean;
  home: HomeState;
  driveFolderName: string;
  workspacesToBackup: {
    entry: HomeWorkspaceEntry;
    directory: string;
    registrationFiles: string[];
  }[];
  projectsToBackup: {
    workspaceDirectory: string;
    workspaceName: string;
    containerPath: string;
    project: ManagedProject;
  }[];
  unsavedProjects: UnsavedProjectWarning[];
  skippedEntries: SkippedBackupEntry[];
}

export interface HomeBackupResult {
  driveFolderId: string;
  driveFolderName: string;
  uploadedFiles: number;
  skippedFiles: number;
  uploadedBytes: number;
  skippedBytes: number;
  workspacesBackedUp: number;
  projectsBackedUp: number;
  /** Empty only when everything in the home is in the backup. */
  leftOut: LeftOutEntry[];
  /** The earlier record could not be read, and this run copied everything so could replace it. */
  recordReplaced?: boolean;
  /** Another run stopped part way while this one ran, so Drive is still marked unfinished. */
  otherRunUnfinished?: boolean;
  /** The record on Drive changed during this run and cannot be read, so it was left as it is. */
  recordTurnedUnreadable?: boolean;
  completedAt: string;
}

export interface DriveBackupSummary {
  folderId: string;
  folderName: string;
  homeId: string;
  homeName: string;
  createdAt?: string;
  modifiedTime?: string;
  workspaceCount: number;
  projectCount: number;
  /** What the last backup left out. */
  leftOut: LeftOutEntry[];
  /** The record of what was left out is there but could not be read. */
  statusUnreadable?: boolean;
  /** The last backup stopped part way. */
  unfinished?: boolean;
  /** A first backup that stopped before anything a restore can use was there. */
  nothingToRestore?: boolean;
}

export interface HomeRestoreResult {
  homeState: HomeState;
  workspacesRestored: number;
  projectsRestored: number;
  filesRestored: number;
  bytesRestored: number;
  leftOut: LeftOutEntry[];
  statusUnreadable?: boolean;
  unfinished?: boolean;
  /** Half-copied folders on Drive that were not restored and that `leftOut` does not name. */
  notRestored: string[];
}

export class UnsavedChangesBackupError extends Error {
  /** `unavailable`: what else keeps the run from backing up any project at all. */
  constructor(
    readonly unsaved: UnsavedProjectWarning[],
    readonly unavailable: { name: string; reason: string }[] = [],
  ) {
    const details = unsaved
      .map((u) => `${u.projectName} (${u.branchName}): ${u.reason}`)
      .join("; ");
    const others = unavailable
      .map((u) => `${u.name}: ${u.reason.replace(/\.?$/, ".")}`)
      .join(" ");
    super(
      `Save a version first before backing up. Unsaved changes found in: ${details}` +
        (others
          ? ` No other project can be backed up. ${others} Nothing was changed on Google Drive.`
          : ""),
    );
    this.name = "UnsavedChangesBackupError";
  }
}

/** Something that keeps one project out of a run that would back up no project at all. */
export interface UnavailableProject {
  kind: "workspace" | "project";
  name: string;
  workspaceName?: string;
  reason: string;
  /** What reading the saved files said, for support. */
  detail?: string;
}

/**
 * Damage leaves no project to back up. Thrown before anything on Drive changes, so the user can
 * decide whether to upload the home's and workspaces' own records anyway.
 */
export class NoProjectToBackUpError extends Error {
  constructor(
    readonly projects: UnavailableProject[],
    readonly workspaceNames: string[],
  ) {
    super("No project in this home can be backed up. Nothing was changed on Google Drive.");
    this.name = "NoProjectToBackUpError";
  }
}

/** Saved file contents of a project are missing or changed, so it cannot be backed up. */
class DamagedProjectError extends Error {
  constructor(projectName: string, readonly detail: string) {
    super(`Cannot back up project "${projectName}": ${detail}`);
  }
}

/**
 * The record on Drive cannot be read and this run would not copy every project folder Drive
 * holds again. It may be the only thing saying one of them is half updated, so it is kept.
 */
export class UnreadableBackupRecordError extends Error {
  constructor(folderName: string, projectPaths: string[], nothingChanged: boolean) {
    const names = projectPaths.map((p) => p.replace("/projects/", " / ")).join(", ");
    super(
      `cAdtree cannot read the record of the last backup on Google Drive, so it cannot tell whether the copies there are complete. This run would not copy ${names} again, so ${nothingChanged ? "nothing was changed" : "it stopped"}. Save or repair what is listed and back up again, or move the folder "${folderName}" out of "${CADTREE_BACKUPS_FOLDER_NAME}" in Google Drive to start a new backup.`,
    );
    this.name = "UnreadableBackupRecordError";
  }
}

export function driveHomeFolderName(homeName: string, homeId: string): string {
  const shortId = homeId.replace(/^home-/, "").slice(0, 8) || homeId.slice(0, 8);
  const safeName = folderNameFor(homeName, "Cadtree Home");
  return `${safeName} (${shortId})`;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Operation cancelled.", "AbortError");
  }
}

function isClutterOrTempEntry(name: string, siblingNames: ReadonlySet<string>): boolean {
  if (isSystemClutterName(name) || isTemporaryFileName(name)) return true;
  if (name.startsWith("._") && name.length > 2 && siblingNames.has(name.slice(2))) return true;
  return false;
}

async function readBlobFromAdapter(
  dir: FileSystemDirectoryAdapter,
  segments: string[],
): Promise<Blob> {
  if (dir.readFileBlob) {
    return dir.readFileBlob(segments);
  }
  const bytes = await dir.readFileBytes(segments);
  return new Blob([new Uint8Array(bytes)]);
}

async function hashLocalFile(
  dir: FileSystemDirectoryAdapter,
  segments: string[],
  signal?: AbortSignal,
): Promise<{ sha256: string; size: number }> {
  const stream = await dir.readFileStream(segments);
  return hashStream(stream, { signal });
}

async function findProjectUnsavedWarnings(
  workspaceName: string,
  projectName: string,
  path: string,
  project: ManagedProject,
  signal?: AbortSignal,
): Promise<UnsavedProjectWarning[]> {
  const warnings: Omit<UnsavedProjectWarning, "path">[] = [];
  for (const branch of project.vaultState.branches) {
    throwIfAborted(signal);
    const appBlock = applicationCaptureBlock(project.vaultState, branch.branchId);
    if (appBlock) {
      warnings.push({
        workspaceName,
        projectName,
        branchName: branch.name,
        reason: appBlock,
      });
      continue;
    }
    const workingDir = project.workingFolders[branch.branchId];
    if (!workingDir) {
      warnings.push({
        workspaceName,
        projectName,
        branchName: branch.name,
        reason: "Working folder is not connected.",
      });
      continue;
    }
    const baseline = getBranchBaseline(project.vaultState, branch.branchId);
    const scan = await scanBranchChanges(workingDir, branch.branchId, baseline, {
      signal,
    });
    if (scan.errors.length > 0) {
      const [first] = scan.errors;
      warnings.push({
        workspaceName,
        projectName,
        branchName: branch.name,
        reason: first.detail
          ? `Could not read ${shownPath(first.path)}.`
          : `Could not read ${shownPath(first.path)}: ${first.error}`,
        ...(first.detail ? { detail: scanErrorDetail([first]) } : {}),
      });
    } else if (scan.hasChanges) {
      warnings.push({
        workspaceName,
        projectName,
        branchName: branch.name,
        reason: "Has unsaved working changes.",
      });
    }
  }
  return warnings.map((w) => ({ ...w, path }));
}

type LeftOutPlan = Omit<LeftOutEntry, "hasEarlierCopy"> & { registration?: string };

/** One entry per project, naming every case that stops it. */
function unsavedLeftOut(warnings: UnsavedProjectWarning[]): LeftOutPlan[] {
  const byPath = new Map<string, UnsavedProjectWarning[]>();
  for (const w of warnings) byPath.set(w.path, [...(byPath.get(w.path) ?? []), w]);
  return [...byPath].map(([path, list]) => ({
    kind: "project",
    name: list[0].projectName,
    workspaceName: list[0].workspaceName,
    path,
    reason: list.map((w) => `${w.reason.replace(/\.$/, "")} in ${w.branchName}.`).join(" "),
  }));
}

/** Projects the plan can back up now: ready and with nothing unsaved. */
export function projectsReadyToBackUp(plan: HomeBackupPlan): HomeBackupPlan["projectsToBackup"] {
  const unsaved = new Set(plan.unsavedProjects.map((u) => u.path));
  return plan.projectsToBackup.filter(
    (p) => !unsaved.has(`${p.workspaceDirectory}/${p.containerPath}`),
  );
}

/** How a left-out item is named on screen. */
export function leftOutLabel(entry: Pick<LeftOutEntry, "kind" | "name" | "workspaceName">): string {
  if (entry.kind === "workspace") return `Workspace ${entry.name}`;
  return entry.workspaceName ? `${entry.workspaceName} / ${entry.name}` : entry.name;
}

/** What one left-out item means for the copy on Google Drive, in words for the screen. */
export function leftOutSentence(entry: LeftOutEntry): string {
  const copy = entry.hasEarlierCopy
    ? "Google Drive has an earlier backup of it, which may be missing newer versions."
    : "Google Drive has no complete backup of it.";
  return `${leftOutLabel(entry)}: ${entry.reason} ${copy}`;
}

const BACKUP_STATUS_FILE = ".cadtree-backup-status.json";

function isLeftOutEntry(value: unknown): value is LeftOutEntry {
  const e = value as LeftOutEntry;
  return (
    !!e &&
    typeof e === "object" &&
    (e.kind === "workspace" || e.kind === "project") &&
    typeof e.name === "string" &&
    typeof e.reason === "string" &&
    typeof e.hasEarlierCopy === "boolean" &&
    (e.workspaceName === undefined || typeof e.workspaceName === "string") &&
    (e.path === undefined || typeof e.path === "string") &&
    (e.key === undefined || typeof e.key === "string")
  );
}

/** One left-out thing, so a later run can tell which earlier entry it replaces. */
function leftOutKey(e: LeftOutEntry): string {
  return e.key ?? e.path ?? `${e.kind}:${e.name}`;
}

/**
 * Per project, the records that made up the last complete copy on Drive, listed while a newer
 * copy is only part there. Records refer to each other, so a part-uploaded set can fail to open.
 */
type EarlierCopies = Record<string, string[]>;

/** A copy always has its ready marker, so a list without one is damaged, not a small copy. */
function isEarlierCopies(value: unknown): value is EarlierCopies {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (paths) =>
        Array.isArray(paths) &&
        paths.includes(".cadtree/ready.json") &&
        paths.every((p) => typeof p === "string" && isProjectRecordPath(p)),
    )
  );
}

/** Records under a project that refer to each other. Saved file contents (objects) do not. */
function isProjectRecordPath(relative: string): boolean {
  return (
    relative.startsWith(".cadtree/") ||
    (relative.startsWith("vault/") && !relative.startsWith("vault/objects/"))
  );
}

/** Takes out what a stopped run added to a project that already had a complete copy. */
function keepEarlierCopies(items: Map<string, DriveItem>, copies: EarlierCopies): void {
  for (const [project, paths] of Object.entries(copies)) {
    const keep = new Set(paths);
    const prefix = `${project}/`;
    for (const path of [...items.keys()]) {
      if (!path.startsWith(prefix)) continue;
      const relative = path.slice(prefix.length);
      if (isProjectRecordPath(relative) && !keep.has(relative)) items.delete(path);
    }
  }
}

/** Project folders a backup holds, complete or not. */
function projectFoldersIn(filesByPath: Map<string, DriveItem>): string[] {
  const found = new Set<string>();
  for (const path of filesByPath.keys()) {
    const match = /^[^/]+\/projects\/[^/]+(?=\/)/.exec(path);
    if (match) found.add(match[0]);
  }
  return [...found].sort();
}

/** Cancelling and Drive failures are reported as they are, never read as a damaged record. */
function rethrowIfDriveFailed(error: unknown, signal?: AbortSignal): void {
  throwIfAborted(signal);
  if (
    (error instanceof DOMException && error.name === "AbortError") ||
    error instanceof DriveTokenExpiredError ||
    error instanceof DriveOfflineError ||
    error instanceof DriveApiError
  ) {
    throw error;
  }
}

const REGISTRATIONS = ".cadtree-home/workspaces/";
const readyMarkerName = (regFile: string) => regFile.replace(/\.json$/, ".ready.json");
const isRegistrationName = (name: string) =>
  name.endsWith(".json") && !name.endsWith(".ready.json");

/** The folder a workspace registration in a backup names, or "" when the record cannot be read. */
async function registeredFolder(
  drive: DriveAdapter,
  item: DriveItem,
  label: string,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const bytes = await downloadVerifiedBytes(drive, item, label, signal);
    const { directory } = JSON.parse(new TextDecoder().decode(bytes)) as { directory?: unknown };
    return typeof directory === "string" ? directory : "";
  } catch (error) {
    rethrowIfDriveFailed(error, signal);
    return "";
  }
}

/** Workspaces in a backup that a restore accepts: registration file name to folder name. */
async function restorableWorkspaces(
  drive: DriveAdapter,
  filesByPath: Map<string, DriveItem>,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const [path, item] of filesByPath) {
    if (!path.startsWith(REGISTRATIONS)) continue;
    const regFile = path.slice(REGISTRATIONS.length);
    if (!isRegistrationName(regFile)) continue;
    if (!filesByPath.has(REGISTRATIONS + readyMarkerName(regFile))) continue;
    const directory = await registeredFolder(drive, item, path, signal);
    if (directory && filesByPath.has(`${directory}/.cadtree-workspace.json`)) {
      found.set(regFile, directory);
    }
  }
  return found;
}

/** What the last backup left out. A record that cannot be read is reported, never taken as "nothing". */
async function readBackupStatus(
  drive: DriveAdapter,
  item: DriveItem | undefined,
  signal?: AbortSignal,
): Promise<{
  leftOut: LeftOutEntry[];
  unfinished?: boolean;
  statusUnreadable?: boolean;
  earlierCopies?: EarlierCopies;
  /** Which run wrote the record, so a run can tell that another one has written since. */
  runId?: string;
}> {
  if (!item) return { leftOut: [] };
  try {
    const bytes = await downloadVerifiedBytes(drive, item, BACKUP_STATUS_FILE, signal);
    const raw = JSON.parse(new TextDecoder().decode(bytes)) as {
      schemaVersion?: unknown;
      leftOut?: unknown;
      unfinished?: unknown;
      earlierCopies?: unknown;
      runId?: unknown;
      payloadSha256?: unknown;
    };
    // Anything not exactly as written makes the whole record unreadable: a part of it applied
    // on its own could drop saved versions from a restore without saying so.
    if (
      raw.schemaVersion === 1 &&
      raw.payloadSha256 === managementChecksum(raw) &&
      Array.isArray(raw.leftOut) &&
      raw.leftOut.every(isLeftOutEntry) &&
      (raw.unfinished === undefined || typeof raw.unfinished === "boolean") &&
      (raw.earlierCopies === undefined || isEarlierCopies(raw.earlierCopies))
    )
      return {
        leftOut: raw.leftOut,
        ...(raw.unfinished ? { unfinished: true } : {}),
        ...(raw.earlierCopies !== undefined
          ? { earlierCopies: raw.earlierCopies as EarlierCopies }
          : {}),
        ...(typeof raw.runId === "string" ? { runId: raw.runId } : {}),
      };
  } catch (error) {
    rethrowIfDriveFailed(error, signal);
  }
  return { leftOut: [], statusUnreadable: true };
}

/**
 * Inspects an open cAdtree home to determine what will be backed up and whether any ready
 * project has unsaved changes (D105, D106). Read-only.
 */
export async function inspectHomeForBackup(
  homeRoot: FileSystemDirectoryAdapter,
  options?: { signal?: AbortSignal; onProgress?: (p: BackupProgress) => void },
): Promise<HomeBackupPlan> {
  throwIfAborted(options?.signal);
  options?.onProgress?.({
    phase: "scanning",
    processedFiles: 0,
    totalFiles: 0,
    processedBytes: 0,
    totalBytes: 0,
    message: "Checking workspaces and projects for unsaved changes…",
  });

  const home = await openHome(homeRoot);
  const workspacesToBackup: HomeBackupPlan["workspacesToBackup"] = [];
  const projectsToBackup: HomeBackupPlan["projectsToBackup"] = [];
  const unsavedProjects: UnsavedProjectWarning[] = [];
  const skippedEntries: SkippedBackupEntry[] = [];

  for (const entry of home.workspaces) {
    throwIfAborted(options?.signal);
    if (
      !entry.workspace ||
      !entry.directory ||
      entry.status === "incomplete" ||
      entry.status === "duplicate"
    ) {
      skippedEntries.push({
        kind: "workspace",
        name: entry.name,
        status: entry.status,
        reason: entry.issues.join(" ") || `Workspace is ${entry.status}.`,
        path: entry.directory,
        key: entry.key,
        registration:
          entry.key.endsWith(".json") && !entry.key.startsWith("unregistered:")
            ? entry.key
            : undefined,
      });
      continue;
    }

    const registrationFiles: string[] = [];
    if (entry.key.endsWith(".json") && !entry.key.startsWith("unregistered:")) {
      const readyKey = entry.key.replace(/\.json$/, ".ready.json");
      registrationFiles.push(entry.key, readyKey);
    }

    workspacesToBackup.push({
      entry,
      directory: entry.directory,
      registrationFiles,
    });

    for (const projEntry of entry.workspace.projects) {
      throwIfAborted(options?.signal);
      if (projEntry.status !== "ready" || !projEntry.project) {
        skippedEntries.push({
          kind: "project",
          name: projEntry.name,
          workspaceName: entry.name,
          status: projEntry.status,
          reason: projEntry.issues.join(" ") || `Project is ${projEntry.status}.`,
          path: `${entry.directory}/${projEntry.containerPath}`,
        });
        continue;
      }

      const project = projEntry.project;
      projectsToBackup.push({
        workspaceDirectory: entry.directory,
        workspaceName: entry.name,
        containerPath: projEntry.containerPath,
        project,
      });
      unsavedProjects.push(
        ...(await findProjectUnsavedWarnings(
          entry.name,
          projEntry.name,
          `${entry.directory}/${projEntry.containerPath}`,
          project,
          options?.signal,
        )),
      );
    }
  }

  return {
    home,
    driveFolderName: driveHomeFolderName(home.identity.name, home.identity.homeId),
    workspacesToBackup,
    projectsToBackup,
    unsavedProjects,
    skippedEntries,
  };
}

interface PlannedUploadFile {
  driveRelativePath: string;
  kind: "immutable" | "mutable_guide";
  order: number;
  dir: FileSystemDirectoryAdapter;
  segments: string[];
  /** Present when collection already verified sha256 + size (e.g. vault objects, M4). */
  verifiedSha256?: string;
  verifiedSize?: number;
}

const EXCLUDED_VAULT_SUBDIRS = new Set(["staging", "cache", "quarantine"]);

interface CollectedProjectData {
  files: PlannedUploadFile[];
  emptyDirs: string[];
}

async function collectDirectoryEntries(
  rootDir: FileSystemDirectoryAdapter,
  currentSegments: string[],
  drivePrefix: string[],
  kind: "immutable" | "mutable_guide",
  order: number,
  outFiles: PlannedUploadFile[],
  outEmptyDirs: string[],
  signal?: AbortSignal,
  excludeTopNames?: ReadonlySet<string>,
): Promise<void> {
  throwIfAborted(signal);
  const target = currentSegments.length
    ? await rootDir.getDirectory(currentSegments, { create: false })
    : rootDir;
  const entries = await target.listEntries();
  const siblingNames = new Set(entries.map((e) => e.name));
  let hasKeptEntry = false;
  for (const entry of entries) {
    throwIfAborted(signal);
    if (excludeTopNames?.has(entry.name)) continue;
    if (entry.kind === "directory") {
      hasKeptEntry = true;
      await collectDirectoryEntries(
        rootDir,
        [...currentSegments, entry.name],
        [...drivePrefix, entry.name],
        kind,
        order,
        outFiles,
        outEmptyDirs,
        signal,
      );
    } else if (!isClutterOrTempEntry(entry.name, siblingNames)) {
      hasKeptEntry = true;
      const segments = [...currentSegments, entry.name];
      const rel = [...drivePrefix, entry.name].join("/");
      const fileOrder =
        rel.endsWith("/.cadtree/ready.json")
          ? 6
          : rel.includes("/vault/revisions/")
            ? 3
            : rel.includes("/vault/completed/")
              ? 4
              : order;
      outFiles.push({
        driveRelativePath: rel,
        kind,
        order: fileOrder,
        dir: rootDir,
        segments,
      });
    }
  }
  if (!hasKeptEntry && currentSegments.length > 0) {
    outEmptyDirs.push(drivePrefix.join("/"));
  }
}

function collectReferencedObjects(state: VaultState): Map<string, number> {
  const referenced = new Map<string, number>();
  for (const rev of state.revisions) {
    for (const f of rev.manifest.files) {
      const existing = referenced.get(f.sha256);
      if (existing !== undefined && existing !== f.size) {
        throw new Error(`Inconsistent object size in revision ${rev.manifest.revisionId} for ${f.path}.`);
      }
      referenced.set(f.sha256, f.size);
    }
  }
  if (state.references) {
    for (const ref of state.references.library) {
      for (const v of ref.versions) {
        referenced.set(v.sha256, v.size);
      }
    }
    for (const catalog of Object.values(state.references.catalogs)) {
      for (const ref of catalog.record.references) {
        for (const v of ref.versions) {
          referenced.set(v.sha256, v.size);
        }
      }
    }
  }
  return referenced;
}

async function collectHomeAndWorkspaceMetadata(
  plan: HomeBackupPlan,
  signal?: AbortSignal,
): Promise<CollectedProjectData> {
  const files: PlannedUploadFile[] = [];
  const emptyDirs: string[] = [];
  const homeRoot = plan.home.root;

  files.push({
    driveRelativePath: ".cadtree-home.json",
    kind: "immutable",
    order: 9,
    dir: homeRoot,
    segments: [".cadtree-home.json"],
  });

  for (const guidePath of [homeReadmePath(), homeIndexPath()]) {
    throwIfAborted(signal);
    if (await homeRoot.hasFile(guidePath)) {
      files.push({
        driveRelativePath: guidePath.join("/"),
        kind: "mutable_guide",
        order: 9,
        dir: homeRoot,
        segments: guidePath,
      });
    }
  }

  for (const ws of plan.workspacesToBackup) {
    throwIfAborted(signal);
    for (const regFile of ws.registrationFiles) {
      const segments = [".cadtree-home", "workspaces", regFile];
      if (await homeRoot.hasFile(segments)) {
        files.push({
          driveRelativePath: segments.join("/"),
          kind: "immutable",
          order: regFile.endsWith(".ready.json") ? 9 : 8,
          dir: homeRoot,
          segments,
        });
      }
    }
    const wsRoot = ws.entry.workspace!.root;
    files.push({
      driveRelativePath: `${ws.directory}/.cadtree-workspace.json`,
      kind: "immutable",
      order: 7,
      dir: wsRoot,
      segments: [".cadtree-workspace.json"],
    });
  }

  return { files, emptyDirs };
}

async function collectSingleProjectUploadFiles(
  wsRoot: FileSystemDirectoryAdapter,
  workspaceDirectory: string,
  containerPath: string,
  project: ManagedProject,
  signal?: AbortSignal,
  /** Saved objects of this project already verified in this run. */
  verified = new Set<string>(),
): Promise<CollectedProjectData> {
  const files: PlannedUploadFile[] = [];
  const emptyDirs: string[] = [];
  const containerSegments = splitAndValidatePath(containerPath);
  const containerDir = await wsRoot.getDirectory(containerSegments, { create: false });
  const driveProjPrefix = [workspaceDirectory, ...containerSegments];

  // .cadtree/
  await collectDirectoryEntries(
    containerDir,
    [".cadtree"],
    [...driveProjPrefix, ".cadtree"],
    "immutable",
    5,
    files,
    emptyDirs,
    signal,
  );

  // Offline guide files per project
  for (const guidePath of [projectMapPath(), restorePagePath()]) {
    if (await containerDir.hasFile(guidePath)) {
      files.push({
        driveRelativePath: [...driveProjPrefix, ...guidePath].join("/"),
        kind: "mutable_guide",
        order: 6,
        dir: containerDir,
        segments: guidePath,
      });
    }
  }

  // Referenced objects verified once during collection; reuse sha256 + size directly (M4)
  const vaultDir = project.vaultDir;
  const referencedObjects = collectReferencedObjects(project.vaultState);
  for (const [sha256, expectedSize] of referencedObjects) {
    throwIfAborted(signal);
    if (!verified.has(`${sha256}:${expectedSize}`)) {
      const verification = await verifyStoredObject(vaultDir, sha256, expectedSize, signal);
      if (!verification.valid) {
        throw new DamagedProjectError(
          project.record.name,
          verification.reason ?? `corrupt object ${sha256}`,
        );
      }
      verified.add(`${sha256}:${expectedSize}`);
    }
    const objSegments = getObjectPathSegments(sha256);
    files.push({
      driveRelativePath: [...driveProjPrefix, "vault", ...objSegments].join("/"),
      kind: "immutable",
      order: 1,
      dir: vaultDir,
      segments: objSegments,
      verifiedSha256: sha256,
      verifiedSize: expectedSize,
    });
  }

  // Immutable vault/ records (excluding objects/ handled above and staging/cache/quarantine)
  const vaultExcludes = new Set([...EXCLUDED_VAULT_SUBDIRS, "objects"]);
  const records: PlannedUploadFile[] = [];
  await collectDirectoryEntries(
    vaultDir,
    [],
    [...driveProjPrefix, "vault"],
    "immutable",
    2,
    records,
    emptyDirs,
    signal,
    vaultExcludes,
  );

  // Older finished operations and unsaved edits may still have copies under
  // applications/. One whose bytes are a saved object is left out: the object is uploaded above
  // and nothing reads the copy once the operation is finished. Never-saved bytes may exist only
  // there, so those are uploaded. Nothing is removed from this computer or from Drive.
  const savedFiles = completedFiles(project.vaultState);
  const finished = new Set(
    (project.vaultState.applicationOperations ?? [])
      .filter(isFinishedOperation)
      .map((op) => `${op.destinationBranchId}/${op.operationId}`),
  );
  for (const file of records) {
    const [top, branchId, operationId, side] = file.segments;
    if (
      file.segments.length === 5 &&
      /^\d{6}\.bin$/.test(file.segments[4]) &&
      top === "applications" &&
      (side === "before" || side === "source") &&
      finished.has(`${branchId}/${operationId}`)
    ) {
      const digest = await hashLocalFile(vaultDir, file.segments, signal);
      if (savedFiles.get(digest.sha256) === digest.size) continue;
      file.verifiedSha256 = digest.sha256;
      file.verifiedSize = digest.size;
    }
    files.push(file);
  }

  return { files, emptyDirs };
}

/**
 * The ready projects whose saved files are damaged, when that is every one of them; null when
 * one of them can be backed up. Reads only, and the smallest project first, so a healthy home
 * costs little here. What a healthy project had verified is kept for the run.
 */
async function findAllDamaged(
  plan: HomeBackupPlan,
  projects: HomeBackupPlan["projectsToBackup"],
  verified: Map<string, Set<string>>,
  signal?: AbortSignal,
  onProgress?: (progress: BackupProgress) => void,
): Promise<(LeftOutPlan & { detail: string })[] | null> {
  const savedBytes = (p: HomeBackupPlan["projectsToBackup"][number]) =>
    [...collectReferencedObjects(p.project.vaultState).values()].reduce((sum, n) => sum + n, 0);
  const damaged: (LeftOutPlan & { detail: string })[] = [];
  for (const proj of [...projects].sort((a, b) => savedBytes(a) - savedBytes(b))) {
    const wsRoot = plan.home.workspaces.find((w) => w.directory === proj.workspaceDirectory)!
      .workspace!.root;
    const path = `${proj.workspaceDirectory}/${proj.containerPath}`;
    const seen = new Set<string>();
    onProgress?.({
      phase: "scanning",
      processedFiles: 0,
      totalFiles: 0,
      processedBytes: 0,
      totalBytes: 0,
      message: `Checking the saved files of "${proj.project.record.name}"...`,
    });
    try {
      await collectSingleProjectUploadFiles(
        wsRoot,
        proj.workspaceDirectory,
        proj.containerPath,
        proj.project,
        signal,
        seen,
      );
    } catch (error) {
      if (!(error instanceof DamagedProjectError)) throw error;
      damaged.push({
        kind: "project",
        name: proj.project.record.name,
        workspaceName: proj.workspaceName,
        path,
        reason: "Some of its saved files are missing or damaged.",
        detail: error.detail,
      });
      continue;
    }
    verified.set(path, seen);
    return null;
  }
  return damaged;
}

const LIST_TREE_CONCURRENCY = 4;

function assertSafeDriveSegment(name: string): void {
  if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\\")) {
    throw new Error(`Backup contains unsafe path segment "${name}".`);
  }
}

async function listDriveTree(
  drive: DriveAdapter,
  rootFolderId: string,
  signal?: AbortSignal,
): Promise<{
  foldersByPath: Map<string, DriveItem>;
  filesByPath: Map<string, DriveItem>;
}> {
  const foldersByPath = new Map<string, DriveItem>();
  const filesByPath = new Map<string, DriveItem>();
  const frontier: { id: string; prefix: string }[] = [{ id: rootFolderId, prefix: "" }];

  while (frontier.length > 0) {
    throwIfAborted(signal);
    const batch = frontier.splice(0, LIST_TREE_CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async (node) => ({
        prefix: node.prefix,
        children: await drive.listChildren(node.id, { signal }),
      })),
    );
    for (const { prefix, children } of batchResults) {
      for (const child of children) {
        assertSafeDriveSegment(child.name);
        const rel = prefix ? `${prefix}/${child.name}` : child.name;
        if (child.mimeType === DRIVE_FOLDER_MIME) {
          if (!foldersByPath.has(rel)) {
            foldersByPath.set(rel, child);
          }
          frontier.push({ id: child.id, prefix: rel });
        } else if (!filesByPath.has(rel)) {
          filesByPath.set(rel, child);
        }
      }
    }
  }

  return { foldersByPath, filesByPath };
}

async function findBackupsRootFolder(
  drive: DriveAdapter,
  createIfMissing: boolean,
  signal?: AbortSignal,
): Promise<DriveItem | null> {
  const rootChildren = await drive.listChildren("root", { signal });
  const matches = rootChildren.filter(
    (item) =>
      item.mimeType === DRIVE_FOLDER_MIME && item.name === CADTREE_BACKUPS_FOLDER_NAME,
  );
  const tagged = matches.find((item) => item.appProperties?.cadtreeBackupRoot === "1");
  if (tagged) return tagged;
  if (matches.length > 0) return matches[0];
  if (!createIfMissing) return null;
  return drive.createFolder("root", CADTREE_BACKUPS_FOLDER_NAME, {
    appProperties: { cadtreeBackupRoot: "1" },
    signal,
  });
}

async function findOrCreateHomeFolder(
  drive: DriveAdapter,
  backupsRootId: string,
  home: HomeState,
  signal?: AbortSignal,
): Promise<{ folder: DriveItem; existed: boolean }> {
  const folderName = driveHomeFolderName(home.identity.name, home.identity.homeId);
  const children = await drive.listChildren(backupsRootId, { signal });
  const byId = children.find(
    (item) =>
      item.mimeType === DRIVE_FOLDER_MIME &&
      item.appProperties?.cadtreeHomeId === home.identity.homeId,
  );
  if (byId) return { folder: byId, existed: true };
  const byName = children.find(
    (item) => item.mimeType === DRIVE_FOLDER_MIME && item.name === folderName,
  );
  if (byName) return { folder: byName, existed: true };
  const created = await drive.createFolder(backupsRootId, folderName, {
    appProperties: {
      cadtreeHomeId: home.identity.homeId,
      cadtreeHomeName: home.identity.name,
    },
    signal,
  });
  return { folder: created, existed: false };
}

async function ensureDriveFolderPath(
  drive: DriveAdapter,
  homeFolderId: string,
  folderSegments: string[],
  foldersByPath: Map<string, DriveItem>,
  signal?: AbortSignal,
): Promise<string> {
  let parentId = homeFolderId;
  const built: string[] = [];
  for (const segment of folderSegments) {
    built.push(segment);
    const key = built.join("/");
    let folder = foldersByPath.get(key);
    if (!folder) {
      folder = await drive.createFolder(parentId, segment, { signal });
      foldersByPath.set(key, folder);
    }
    parentId = folder.id;
  }
  return parentId;
}

type ResolvedBackupAction = PlannedUploadFile & {
  sha256: string;
  size: number;
  action: "skip" | "create" | "update";
  existingFileId?: string;
};

async function resolveFilesAgainstDrive(
  plannedFiles: PlannedUploadFile[],
  filesByPath: Map<string, DriveItem>,
  signal?: AbortSignal,
): Promise<{
  toUpload: ResolvedBackupAction[];
  skipped: ResolvedBackupAction[];
  uploadBytes: number;
  skippedBytes: number;
}> {
  const resolved: ResolvedBackupAction[] = [];
  let uploadBytes = 0;

  for (const file of plannedFiles) {
    throwIfAborted(signal);
    const digest =
      file.verifiedSha256 !== undefined && file.verifiedSize !== undefined
        ? { sha256: file.verifiedSha256, size: file.verifiedSize }
        : await hashLocalFile(file.dir, file.segments, signal);

    const existing = filesByPath.get(file.driveRelativePath);
    if (existing) {
      let matchesExisting = existing.size === digest.size;
      if (matchesExisting) {
        if (existing.sha256Checksum !== undefined) {
          matchesExisting =
            existing.sha256Checksum.toLowerCase() === digest.sha256.toLowerCase();
        } else if (existing.md5Checksum !== undefined) {
          const localMd5 = await md5Blob(
            await readBlobFromAdapter(file.dir, file.segments),
            signal,
          );
          matchesExisting = existing.md5Checksum.toLowerCase() === localMd5.toLowerCase();
        } else {
          matchesExisting = digest.size === 0;
        }
      }
      if (matchesExisting) {
        resolved.push({ ...file, ...digest, action: "skip" });
        continue;
      }
      if (file.kind === "mutable_guide") {
        resolved.push({
          ...file,
          ...digest,
          action: "update",
          existingFileId: existing.id,
        });
        uploadBytes += digest.size;
        continue;
      }
      throw new DriveConflictError(
        `Backup stopped: "${file.driveRelativePath}" on Google Drive has a different checksum than your local file. cAdtree never overwrites existing backup records.`,
      );
    }

    resolved.push({ ...file, ...digest, action: "create" });
    uploadBytes += digest.size;
  }

  const toUpload = resolved
    .filter((r) => r.action !== "skip")
    .sort((a, b) => a.order - b.order || a.driveRelativePath.localeCompare(b.driveRelativePath));
  const skipped = resolved.filter((r) => r.action === "skip");
  const skippedBytes = skipped.reduce((sum, s) => sum + s.size, 0);
  return { toUpload, skipped, uploadBytes, skippedBytes };
}

/**
 * What Drive holds that this folder does not: a backup from an older copy would call Drive whole
 * again. Records are written once and the app never removes them, so for a project being backed
 * up, a record that is only on Drive means this folder is behind. Kinds as in path-budget:
 *
 *   counts:  .cadtree/ (project, ready, attempt, branches), vault/project.json and everything in
 *            vault/{branches, revisions/*.manifest.json, completed, components, case-lifecycle,
 *            references, applications, knowledge}, with their empty `.done` marker folders
 *   ignored: vault/objects (content only, reached through a record), vault/revisions/*.txt
 *            (derived listings), vault/{cache, staging, quarantine}, the offline guides,
 *            working/, Discarded/, OS clutter, temporary and lock files
 *
 * A record this folder has but no longer uploads (a staged copy of a finished operation, sent by
 * an older version of the app) is not Drive-only. A project this run leaves out is not checked:
 * nothing is added to it and its earlier copy stays listed. A project or workspace that this
 * folder does not have at all counts only while it is not whole on Drive.
 */
async function workOnlyOnDrive(options: {
  homeRoot: FileSystemDirectoryAdapter;
  /** Projects being backed up, by their folder path. */
  projects: Map<string, string>;
  filesByPath: Map<string, DriveItem>;
  foldersByPath: Map<string, DriveItem>;
  workspacesOnDrive: Map<string, string>;
  hasProjectCopy: (path: string) => boolean;
  signal?: AbortSignal;
}): Promise<{ what: string; whole: boolean }[]> {
  const { homeRoot, projects, filesByPath, foldersByPath, workspacesOnDrive, hasProjectCopy, signal } =
    options;
  const behind = new Map<string, { what: string; whole: boolean }>();
  const siblings = new Map<string, Set<string>>();
  for (const path of filesByPath.keys()) {
    const slash = path.lastIndexOf("/");
    const folder = path.slice(0, slash);
    if (!siblings.has(folder)) siblings.set(folder, new Set());
    siblings.get(folder)!.add(path.slice(slash + 1));
  }

  const check = async (path: string, isFolder: boolean) => {
    const match = /^([^/]+\/projects\/[^/]+)\/(.+)$/.exec(path);
    if (!match) return;
    const [, project, record] = match;
    const name = projects.get(project);
    if (name === undefined || behind.has(project) || !isProjectRecordPath(record)) return;
    if (/^vault\/(cache|staging|quarantine)(\/|$)/.test(record)) return;
    if (isFolder) {
      if (!record.endsWith(".done")) return;
    } else {
      if (/^vault\/revisions\/[^/]+\.txt$/.test(record)) return;
      const slash = path.lastIndexOf("/");
      if (isClutterOrTempEntry(path.slice(slash + 1), siblings.get(path.slice(0, slash))!)) return;
    }
    throwIfAborted(signal);
    const parts = path.split("/");
    if (!(await (isFolder ? homeRoot.hasDirectory(parts) : homeRoot.hasFile(parts)))) {
      behind.set(project, { what: `"${name}"`, whole: hasProjectCopy(project) });
    }
  };
  for (const path of filesByPath.keys()) await check(path, false);
  for (const path of foldersByPath.keys()) await check(path, true);

  for (const project of projectFoldersIn(filesByPath)) {
    if (projects.has(project) || hasProjectCopy(project)) continue;
    if (await homeRoot.hasDirectory(project.split("/"))) continue;
    behind.set(project, { what: `"${project.split("/")[2]}"`, whole: false });
  }
  for (const path of filesByPath.keys()) {
    if (!path.startsWith(REGISTRATIONS)) continue;
    const regFile = path.slice(REGISTRATIONS.length);
    if (!isRegistrationName(regFile) || workspacesOnDrive.has(regFile)) continue;
    if (await homeRoot.hasFile(path.split("/"))) continue;
    behind.set(path, { what: "a new workspace", whole: false });
  }
  return [...behind.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
}

function newerWorkMessage(names: string[], folderName: string, canRestore: boolean): string {
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return (
    `Backup stopped: Google Drive holds newer work than this folder for ${list}. ` +
    "Nothing on Google Drive was changed. " +
    (canRestore
      ? "Back up from the folder that has the newer work, or restore that backup from Google Drive into a new folder and continue there. "
      : "Back up from the folder that has the newer work, so that backup can finish. ") +
    `To start a new backup from this folder instead, move the folder "${folderName}" out of "${CADTREE_BACKUPS_FOLDER_NAME}" in Google Drive, then back up again. Nothing is deleted.`
  );
}

/**
 * Backs up a whole cAdtree home (saved versions only) incrementally to Google Drive.
 * Takes `withProjectWriterLock` per project while re-opening, collecting, and uploading
 * so concurrent local saves cannot tear manifests vs vault objects (M1).
 */
export async function backupHomeToDrive(params: {
  homeRoot: FileSystemDirectoryAdapter;
  drive: DriveAdapter;
  plan?: HomeBackupPlan;
  chunkBytes?: number;
  resumableThresholdBytes?: number;
  onProgress?: (progress: BackupProgress) => void;
  signal?: AbortSignal;
  /** The user confirmed a run that backs up no project because all of them are damaged. */
  withoutProjects?: boolean;
}): Promise<HomeBackupResult> {
  const { homeRoot, drive, signal, onProgress } = params;
  throwIfAborted(signal);

  const plan = params.plan ?? (await inspectHomeForBackup(homeRoot, { signal, onProgress }));
  let readyProjects = projectsReadyToBackUp(plan);
  // Whether there is any project to back up is settled before anything on Drive changes.
  const verified = new Map<string, Set<string>>();
  let damaged: (LeftOutPlan & { detail: string })[] = [];
  const none = await findAllDamaged(plan, readyProjects, verified, signal, onProgress);
  if (none) {
    const unavailable = [...plan.skippedEntries, ...none];
    // With unsaved work there is something to save first, so there is nothing to confirm.
    if (plan.unsavedProjects.length > 0) {
      throw new UnsavedChangesBackupError(plan.unsavedProjects, unavailable);
    }
    if (unavailable.length > 0) {
      if (!params.withoutProjects) {
        throw new NoProjectToBackUpError(
          unavailable.map(({ kind, name, workspaceName, reason, ...rest }) => ({
            kind,
            name,
            workspaceName,
            reason,
            ...("detail" in rest ? { detail: rest.detail as string } : {}),
          })),
          plan.workspacesToBackup.map((w) => w.entry.name),
        );
      }
      damaged = none;
      readyProjects = [];
    }
  }

  onProgress?.({
    phase: "checking_drive",
    processedFiles: 0,
    totalFiles: 0,
    processedBytes: 0,
    totalBytes: 0,
    message: "Checking existing Google Drive backup…",
  });

  const backupsRoot = (await findBackupsRootFolder(drive, true, signal))!;
  const { folder: homeFolder, existed } = await findOrCreateHomeFolder(
    drive,
    backupsRoot.id,
    plan.home,
    signal,
  );

  const { foldersByPath, filesByPath } = existed
    ? await listDriveTree(drive, homeFolder.id, signal)
    : { foldersByPath: new Map<string, DriveItem>(), filesByPath: new Map<string, DriveItem>() };

  let totalUploadedFiles = 0;
  let totalSkippedFiles = 0;
  let totalUploadedBytes = 0;
  let totalSkippedBytes = 0;
  let totalQueuedFiles = 0;
  let totalQueuedBytes = 0;

  const uploadBatch = async (
    items: ResolvedBackupAction[],
    emptyDirs: string[],
    batchBytes: number,
  ) => {
    totalQueuedFiles += items.length;
    totalQueuedBytes += batchBytes;

    // A project's ready marker goes up after its empty marker folders, so a stopped run
    // never leaves a marker vouching for a half-copied project.
    const isReadyMarker = (item: ResolvedBackupAction) =>
      item.driveRelativePath.endsWith("/.cadtree/ready.json");

    const upload = async (item: ResolvedBackupAction) => {
      throwIfAborted(signal);
      const parts = item.driveRelativePath.split("/");
      const fileName = parts[parts.length - 1];
      const parentSegments = parts.slice(0, -1);

      onProgress?.({
        phase: "uploading",
        currentFile: item.driveRelativePath,
        processedFiles: totalUploadedFiles,
        totalFiles: totalQueuedFiles,
        processedBytes: totalUploadedBytes,
        totalBytes: totalQueuedBytes,
        message: `Uploading ${item.driveRelativePath}…`,
      });

      const parentId = await ensureDriveFolderPath(
        drive,
        homeFolder.id,
        parentSegments,
        foldersByPath,
        signal,
      );
      const blob = await readBlobFromAdapter(item.dir, item.segments);
      const uploaded = await drive.uploadFile({
        parentId,
        name: fileName,
        existingFileId: item.existingFileId,
        blob,
        size: item.size,
        sha256: item.sha256,
        resumableSessionKey: `${plan.home.identity.homeId}/${item.driveRelativePath}:${item.size}:${item.sha256}`,
        chunkBytes: params.chunkBytes,
        resumableThresholdBytes: params.resumableThresholdBytes,
        onChunkProgress: (chunkUploaded) => {
          onProgress?.({
            phase: "uploading",
            currentFile: item.driveRelativePath,
            processedFiles: totalUploadedFiles,
            totalFiles: totalQueuedFiles,
            processedBytes: totalUploadedBytes + chunkUploaded,
            totalBytes: totalQueuedBytes,
            message: `Uploading ${item.driveRelativePath}…`,
          });
        },
        signal,
      });
      const expectedMd5 =
        !uploaded.sha256Checksum && uploaded.md5Checksum !== undefined
          ? await md5Blob(blob, signal)
          : undefined;
      verifyDriveItemIntegrity(uploaded, item.size, item.sha256, item.driveRelativePath, expectedMd5);
      filesByPath.set(item.driveRelativePath, uploaded);
      totalUploadedFiles++;
      totalUploadedBytes += item.size;
    };

    for (const item of items) if (!isReadyMarker(item)) await upload(item);

    for (const emptyDir of emptyDirs) {
      throwIfAborted(signal);
      await ensureDriveFolderPath(
        drive,
        homeFolder.id,
        emptyDir.split("/"),
        foldersByPath,
        signal,
      );
    }

    for (const item of items) if (isReadyMarker(item)) await upload(item);
  };

  const statusItem = filesByPath.get(BACKUP_STATUS_FILE);
  const previous = await readBackupStatus(drive, statusItem, signal);
  // An unreadable record may be all that says a copy on Drive is half updated. It is left as it
  // is until a run has copied every project folder Drive holds.
  const recordUnreadable = !!previous.statusUnreadable;
  if (recordUnreadable) {
    const copying = new Set(
      readyProjects.map((p) => `${p.workspaceDirectory}/${p.containerPath}`),
    );
    const missed = projectFoldersIn(filesByPath).filter((p) => !copying.has(p));
    if (missed.length > 0) throw new UnreadableBackupRecordError(homeFolder.name, missed, true);
  }
  const workspacesOnDrive = await restorableWorkspaces(drive, filesByPath, signal);
  const completeWorkspaces = new Set(workspacesOnDrive.values());
  /** A restore accepts a project only inside a workspace it accepts. */
  const hasProjectCopy = (path: string) =>
    completeWorkspaces.has(path.split("/")[0]) && filesByPath.has(`${path}/.cadtree/ready.json`);
  const withEarlierCopy = ({ registration, ...entry }: LeftOutPlan): LeftOutEntry => ({
    ...entry,
    hasEarlierCopy:
      entry.kind === "project"
        ? !!entry.path && hasProjectCopy(entry.path)
        : (!!registration && workspacesOnDrive.has(registration)) ||
          (!!entry.path && completeWorkspaces.has(entry.path)),
  });
  const leftOut = [
    ...unsavedLeftOut(plan.unsavedProjects),
    ...damaged.map(({ detail: _, ...entry }): LeftOutPlan => entry),
    ...plan.skippedEntries.map(
      ({ kind, name, workspaceName, reason, path, registration, key }): LeftOutPlan => ({
        kind,
        name,
        workspaceName,
        reason,
        path,
        registration,
        key,
      }),
    ),
  ].map(withEarlierCopy);

  const behind = await workOnlyOnDrive({
    homeRoot,
    projects: new Map(
      readyProjects.map((p) => [`${p.workspaceDirectory}/${p.containerPath}`, p.project.record.name]),
    ),
    filesByPath,
    foldersByPath,
    workspacesOnDrive,
    hasProjectCopy,
    signal,
  });
  if (behind.length > 0) {
    // Restoring a backup that did not finish leaves the newer work out, so it is no way forward.
    const canRestore =
      !previous.unfinished &&
      !previous.statusUnreadable &&
      Object.keys(previous.earlierCopies ?? {}).length === 0 &&
      behind.every((b) => b.whole);
    throw new DriveConflictError(
      newerWorkMessage(behind.map((b) => b.what), homeFolder.name, canRestore),
    );
  }

  const runId = crypto.randomUUID();
  const writeBackupStatus = async (
    entries: LeftOutEntry[],
    unfinished: boolean,
    options: { again?: boolean; signal?: AbortSignal } = { signal },
  ) => {
    const existing = filesByPath.get(BACKUP_STATUS_FILE);
    const body = {
      schemaVersion: 1,
      homeId: plan.home.identity.homeId,
      runId,
      leftOut: entries,
      ...(unfinished ? { unfinished: true } : {}),
      ...(Object.keys(earlierCopies).length > 0 ? { earlierCopies } : {}),
    };
    const text = JSON.stringify({ ...body, payloadSha256: managementChecksum(body) });
    const blob = new Blob([text]);
    const sha256 = hashString(text);
    if (!options.again && existing?.sha256Checksum === sha256) return;
    const uploaded = await drive.uploadFile({
      parentId: homeFolder.id,
      name: BACKUP_STATUS_FILE,
      existingFileId: existing?.id,
      blob,
      size: blob.size,
      sha256,
      mimeType: "application/json",
      signal: options.signal,
    });
    const expectedMd5 =
      !uploaded.sha256Checksum && uploaded.md5Checksum !== undefined
        ? await md5Blob(blob, options.signal)
        : undefined;
    verifyDriveItemIntegrity(uploaded, blob.size, sha256, BACKUP_STATUS_FILE, expectedMd5);
    filesByPath.set(BACKUP_STATUS_FILE, uploaded);
  };

  // Kept until the project is uploaded in full, however many runs that takes.
  const earlierCopies: EarlierCopies = { ...previous.earlierCopies };

  // Marked unfinished before anything else in the home folder changes. What the earlier record
  // left out is carried until this run has copied it.
  const current = new Set(leftOut.map(leftOutKey));
  let carried = previous.leftOut.filter((e) => !current.has(leftOutKey(e)));
  let marked = false;
  let otherRunUnfinished = false;
  let recordTurnedUnreadable = false;
  /**
   * Another computer can back up the same home at the same time, and Drive has no lock. Says
   * whether another run has written the record since this one did, and keeps its unfinished
   * mark and its lists. A run that writes nothing more cannot be seen this way.
   */
  const noticeOtherRun = async (options: { signal?: AbortSignal } = { signal }) => {
    const own = filesByPath.get(BACKUP_STATUS_FILE);
    if (!own) return false;
    const items = await drive.listChildren(homeFolder.id, options);
    const other = await readBackupStatus(
      drive,
      items.find((item) => item.id === own.id),
      options.signal,
    );
    if (other.runId === runId) return false;
    // Left as it is, so the backup is not read as complete.
    if (other.statusUnreadable && !recordUnreadable) {
      recordTurnedUnreadable = true;
      return false;
    }
    if (other.unfinished) {
      otherRunUnfinished = true;
      for (const [path, paths] of Object.entries(other.earlierCopies ?? {})) {
        earlierCopies[path] ??= paths;
      }
    }
    return true;
  };
  const markUnfinished = async () => {
    if (recordUnreadable) return;
    if (marked) await noticeOtherRun();
    if (recordTurnedUnreadable) return;
    await writeBackupStatus([...carried, ...leftOut], true);
    marked = true;
  };
  await markUnfinished();

  /** Records at once that a project was copied, or left out after all. */
  const settleProject = async (path: string, skipped: LeftOutEntry[]) => {
    if (recordUnreadable && skipped.length > 0 && projectFoldersIn(filesByPath).includes(path)) {
      throw new UnreadableBackupRecordError(homeFolder.name, [path], false);
    }
    const before = carried.length;
    carried = carried.filter((e) => e.path !== path);
    leftOut.push(...skipped);
    // A project that was skipped keeps its list: what is on Drive for it has not changed.
    const completed = skipped.length === 0 && path in earlierCopies;
    if (completed) delete earlierCopies[path];
    if (completed || skipped.length > 0 || carried.length !== before) await markUnfinished();
  };

  /** Lists the complete copy Drive holds of a project before a run adds records to it. */
  const rememberEarlierCopy = async (path: string, toUpload: string[], emptyDirs: string[]) => {
    const prefix = `${path}/`;
    if (path in earlierCopies || !filesByPath.has(`${prefix}.cadtree/ready.json`)) return;
    const adds = [...toUpload, ...emptyDirs.filter((dir) => !foldersByPath.has(dir))];
    if (!adds.some((p) => isProjectRecordPath(p.slice(prefix.length)))) return;
    earlierCopies[path] = [...filesByPath.keys(), ...foldersByPath.keys()]
      .filter((p) => p.startsWith(prefix))
      .map((p) => p.slice(prefix.length))
      .filter(isProjectRecordPath);
    await markUnfinished();
  };

  let projectsBackedUp = 0;
  let finalLeftOut = leftOut;
  try {
    // Back up each ready project under its project writer lock (M1)
    for (const proj of readyProjects) {
      throwIfAborted(signal);
      const wsRoot = plan.home.workspaces.find((w) => w.directory === proj.workspaceDirectory)!
        .workspace!.root;

      await withProjectWriterLock(proj.project.record.projectId, async () => {
        throwIfAborted(signal);
        const freshProject = await resolveManagedProject(wsRoot, proj.containerPath);
        const path = `${proj.workspaceDirectory}/${proj.containerPath}`;
        if (!freshProject.ready || freshProject.issues.length > 0) {
          await settleProject(path, [
            withEarlierCopy({
              kind: "project",
              name: proj.project.record.name,
              workspaceName: proj.workspaceName,
              path,
              reason: freshProject.issues.join(" ") || "No longer ready for backup.",
            }),
          ]);
          return;
        }
        const freshUnsaved = await findProjectUnsavedWarnings(
          proj.workspaceName,
          freshProject.record.name,
          path,
          freshProject,
          signal,
        );
        if (freshUnsaved.length > 0) {
          await settleProject(path, unsavedLeftOut(freshUnsaved).map(withEarlierCopy));
          return;
        }

        const collected = await collectSingleProjectUploadFiles(
          wsRoot,
          proj.workspaceDirectory,
          proj.containerPath,
          freshProject,
          signal,
          verified.get(path),
        );
        const resolved = await resolveFilesAgainstDrive(
          collected.files,
          filesByPath,
          signal,
        );
        totalSkippedFiles += resolved.skipped.length;
        totalSkippedBytes += resolved.skippedBytes;
        await rememberEarlierCopy(
          path,
          resolved.toUpload.map((f) => f.driveRelativePath),
          collected.emptyDirs,
        );
        await uploadBatch(resolved.toUpload, collected.emptyDirs, resolved.uploadBytes);
        projectsBackedUp++;
        await settleProject(path, []);
      }, { holder: DRIVE_BACKUP_LOCK_HOLDER });
    }

    // Back up home & workspace metadata and guides after all projects succeed
    const homeMeta = await collectHomeAndWorkspaceMetadata(plan, signal);
    const resolvedMeta = await resolveFilesAgainstDrive(homeMeta.files, filesByPath, signal);
    totalSkippedFiles += resolvedMeta.skipped.length;
    totalSkippedBytes += resolvedMeta.skippedBytes;
    await uploadBatch(resolvedMeta.toUpload, homeMeta.emptyDirs, resolvedMeta.uploadBytes);
    // The workspaces this run copied are complete now, so earlier copies inside them count.
    for (const workspace of plan.workspacesToBackup) completeWorkspaces.add(workspace.directory);
    finalLeftOut = leftOut.map((entry) =>
      entry.kind === "project" && entry.path
        ? { ...entry, hasEarlierCopy: hasProjectCopy(entry.path) }
        : entry,
    );
    await noticeOtherRun();
    if (!recordTurnedUnreadable) await writeBackupStatus(finalLeftOut, otherRunUnfinished);
  } catch (error) {
    // A run that finished meanwhile may have marked the backup whole: say again that it is not.
    // Best effort, also after a cancel, and it never hides the error that stopped this run.
    if (!recordUnreadable) {
      try {
        if (await noticeOtherRun({})) {
          await writeBackupStatus([...carried, ...leftOut], true, { again: true });
        }
      } catch {
        // Drive cannot be reached: the record stays as the other run wrote it.
      }
    }
    throw error;
  }

  onProgress?.({
    phase: "uploading",
    processedFiles: totalUploadedFiles,
    totalFiles: totalQueuedFiles,
    processedBytes: totalUploadedBytes,
    totalBytes: totalQueuedBytes,
    message: finalLeftOut.length ? "Partial backup finished." : "Backup complete.",
  });

  return {
    driveFolderId: homeFolder.id,
    driveFolderName: homeFolder.name,
    uploadedFiles: totalUploadedFiles,
    skippedFiles: totalSkippedFiles,
    uploadedBytes: totalUploadedBytes,
    skippedBytes: totalSkippedBytes,
    workspacesBackedUp: plan.workspacesToBackup.length,
    projectsBackedUp,
    leftOut: finalLeftOut,
    ...(recordUnreadable ? { recordReplaced: true } : {}),
    ...(otherRunUnfinished ? { otherRunUnfinished: true } : {}),
    ...(recordTurnedUnreadable ? { recordTurnedUnreadable: true } : {}),
    completedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Listing & Restore
// ---------------------------------------------------------------------------

async function downloadVerifiedBytes(
  drive: DriveAdapter,
  item: DriveItem,
  label: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const stream = await drive.downloadFileStream(item.id, { signal });
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    bytes.set(c, pos);
    pos += c.byteLength;
  }
  const sha = await hashStream(
    new ReadableStream({
      start(c) {
        if (bytes.byteLength > 0) c.enqueue(bytes);
        c.close();
      },
    }),
    { signal },
  );
  if (item.size !== undefined && sha.size !== item.size) {
    throw new DriveChecksumError(
      `Downloaded size mismatch for ${label}: expected ${item.size}, got ${sha.size}.`,
    );
  }
  if (item.sha256Checksum) {
    if (sha.sha256 !== item.sha256Checksum.toLowerCase()) {
      throw new DriveChecksumError(
        `Downloaded checksum mismatch for ${label}: expected ${item.sha256Checksum}, got ${sha.sha256}.`,
      );
    }
  } else if (item.md5Checksum) {
    const actualMd5 = await md5Blob(new Blob([bytes]), signal);
    if (actualMd5 !== item.md5Checksum.toLowerCase()) {
      throw new DriveChecksumError(
        `Downloaded MD5 checksum mismatch for ${label}: expected ${item.md5Checksum}, got ${actualMd5}.`,
      );
    }
  }
  return bytes;
}

function assertSafeRestorePaths(
  filesByPath: Map<string, DriveItem>,
  foldersByPath: Map<string, DriveItem>,
): void {
  const check = (relPath: string) => {
    const segs = splitAndValidatePath(relPath);
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].toLowerCase() === "projects" && i + 2 < segs.length) {
        const sub = segs[i + 2].toLowerCase();
        if (sub === "working" || sub === "discarded") {
          throw new Error(
            `Restore rejected: backup contains excluded path "${relPath}".`,
          );
        }
        if (sub === "vault" && i + 3 < segs.length && EXCLUDED_VAULT_SUBDIRS.has(segs[i + 3].toLowerCase())) {
          throw new Error(
            `Restore rejected: backup contains excluded vault directory "${relPath}".`,
          );
        }
      }
    }
  };
  for (const relPath of foldersByPath.keys()) check(relPath);
  for (const relPath of filesByPath.keys()) check(relPath);
}

function validateHomeIdentityRecord(raw: unknown): HomeIdentity {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid cAdtree home record in backup.");
  }
  const r = raw as Record<string, unknown>;
  if (r.schemaVersion !== 1 || r.payloadSha256 !== managementChecksum(r)) {
    throw new Error("cAdtree home record checksum mismatch in backup.");
  }
  if (typeof r.homeId !== "string" || typeof r.name !== "string" || typeof r.createdAt !== "string") {
    throw new Error("Invalid cAdtree home identity fields in backup.");
  }
  return r as unknown as HomeIdentity;
}

/** Counts the workspaces and projects a restore of this folder brings back. */
async function countRestorable(
  drive: DriveAdapter,
  inside: DriveItem[],
  signal?: AbortSignal,
): Promise<{ workspaceCount: number; projectCount: number }> {
  const list = (folder: DriveItem) => drive.listChildren(folder.id, { signal });
  const folderIn = (items: DriveItem[], name: string) =>
    items.find((f) => f.mimeType === DRIVE_FOLDER_MIME && f.name === name);
  const hasFile = (items: DriveItem[], name: string) =>
    items.some((f) => f.mimeType !== DRIVE_FOLDER_MIME && f.name === name);

  let workspaceCount = 0;
  let projectCount = 0;
  const meta = folderIn(inside, ".cadtree-home");
  const workspacesDir = meta && folderIn(await list(meta), "workspaces");
  const regs = workspacesDir ? await list(workspacesDir) : [];
  for (const reg of regs) {
    if (!isRegistrationName(reg.name) || !hasFile(regs, readyMarkerName(reg.name))) continue;
    const directory = await registeredFolder(drive, reg, REGISTRATIONS + reg.name, signal);
    const wsFolder = directory ? folderIn(inside, directory) : undefined;
    if (!wsFolder) continue;
    const wsInside = await list(wsFolder);
    if (!hasFile(wsInside, ".cadtree-workspace.json")) continue;
    workspaceCount++;
    const projectsDir = folderIn(wsInside, "projects");
    if (!projectsDir) continue;
    for (const project of await list(projectsDir)) {
      if (project.mimeType !== DRIVE_FOLDER_MIME) continue;
      const cadtree = folderIn(await list(project), ".cadtree");
      if (cadtree && hasFile(await list(cadtree), "ready.json")) projectCount++;
    }
  }
  return { workspaceCount, projectCount };
}

/** Lists backed-up cAdtree homes under `My Drive / cAdtree Backups`. */
export async function listDriveHomeBackups(
  drive: DriveAdapter,
  options?: { signal?: AbortSignal },
): Promise<DriveBackupSummary[]> {
  const signal = options?.signal;
  throwIfAborted(signal);
  const root = await findBackupsRootFolder(drive, false, signal);
  if (!root) return [];
  const children = await drive.listChildren(root.id, { signal });
  const folders = children.filter((item) => item.mimeType === DRIVE_FOLDER_MIME);
  const summaries: DriveBackupSummary[] = [];

  for (const folder of folders) {
    throwIfAborted(signal);
    const inside = await drive.listChildren(folder.id, { signal });
    const fileNamed = (name: string) =>
      inside.find((f) => f.mimeType !== DRIVE_FOLDER_MIME && f.name === name);
    const homeFile = fileNamed(".cadtree-home.json");
    const statusFile = fileNamed(BACKUP_STATUS_FILE);
    if (!homeFile && !statusFile) continue;

    try {
      const { earlierCopies: _, runId: __, ...status } = await readBackupStatus(
        drive,
        statusFile,
        signal,
      );
      const base = {
        ...status,
        folderId: folder.id,
        folderName: folder.name,
        modifiedTime: folder.modifiedTime,
      };

      if (!homeFile) {
        // A first backup stopped before the home record: say so rather than list nothing.
        const homeId = folder.appProperties?.cadtreeHomeId;
        if (!status.unfinished || !homeId) continue;
        summaries.push({
          ...base,
          homeId,
          homeName: folder.appProperties?.cadtreeHomeName || folder.name,
          workspaceCount: 0,
          projectCount: 0,
          nothingToRestore: true,
        });
        continue;
      }

      const bytes = await downloadVerifiedBytes(
        drive,
        homeFile,
        `${folder.name}/.cadtree-home.json`,
        signal,
      );
      const identity = validateHomeIdentityRecord(JSON.parse(new TextDecoder().decode(bytes)));
      const counts = await countRestorable(drive, inside, signal);
      summaries.push({
        ...base,
        homeId: identity.homeId,
        homeName: identity.name,
        createdAt: identity.createdAt,
        ...counts,
        // No workspace is whole on Drive and something is missing: a restore would make an
        // empty home.
        ...(counts.workspaceCount === 0 && (status.unfinished || status.leftOut.length > 0)
          ? { nothingToRestore: true }
          : {}),
      });
    } catch (error) {
      rethrowIfDriveFailed(error, signal);
      // Skip a backup folder whose home record is unreadable.
    }
  }

  return summaries.sort((a, b) => a.homeName.localeCompare(b.homeName));
}

/**
 * Takes the half-copied folders of a stopped or partial backup out of the files to restore, and
 * names the ones the left-out list does not already say have no complete backup.
 */
function dropHalfCopied(
  filesByPath: Map<string, DriveItem>,
  workspaces: { wsDir: string; regFile: string; projects: { drivePrefix: string }[] }[],
  leftOut: LeftOutEntry[],
): string[] {
  const folders = new Set(workspaces.map((w) => w.wsDir));
  const projects = new Set(workspaces.flatMap((w) => w.projects.map((p) => p.drivePrefix)));
  const registrations = new Set(
    workspaces.flatMap((w) => [w.regFile, readyMarkerName(w.regFile)]),
  );
  const said = new Set(leftOut.filter((e) => !e.hasEarlierCopy).map((e) => e.path));
  const dropped = new Set<string>();

  for (const path of [...filesByPath.keys()]) {
    if (path.startsWith(REGISTRATIONS)) {
      if (!registrations.has(path.slice(REGISTRATIONS.length))) filesByPath.delete(path);
      continue;
    }
    const match = /^([^/]+)\/(?:projects\/([^/]+)\/|\.cadtree-workspace\.json$)/.exec(path);
    if (!match) continue;
    const [, workspace, project] = match;
    const projectPath = project && `${workspace}/projects/${project}`;
    if (!folders.has(workspace)) {
      filesByPath.delete(path);
      if (!said.has(workspace)) dropped.add(workspace);
    } else if (projectPath && !projects.has(projectPath)) {
      filesByPath.delete(path);
      if (!said.has(projectPath)) dropped.add(`${workspace} / ${project}`);
    }
  }
  return [...dropped].sort();
}

function checkRestorePathBudget(
  destinationAddress: string,
  filesByPath: Map<string, DriveItem>,
  workspaceDirs: string[],
  projectInfos: {
    wsDir: string;
    containerPath: string;
    projLeaf: string;
    longestUserFile: string;
    longestUserDir: string;
    caseAllowance: number;
    workingPathsToWrite: { path: string; isFile: boolean }[];
  }[],
): void {
  for (const wsDir of workspaceDirs) {
    checkWorstPath(
      workspaceWorstPath(joinAddress(destinationAddress, wsDir)),
      "workspace",
      wsDir,
    );
  }
  for (const info of projectInfos) {
    const projAddress = joinAddress(destinationAddress, info.wsDir, "projects", info.projLeaf);
    checkWorstPath(
      projectWorstPath({
        projectAddress: projAddress,
        longestUserFile: info.longestUserFile,
        longestUserDir: info.longestUserDir,
        caseAllowance: info.caseAllowance,
      }),
      "project",
      info.projLeaf,
    );
    for (const workingItem of info.workingPathsToWrite) {
      const full =
        joinAddress(projAddress, ...workingItem.path.split("/")) +
        (workingItem.isFile ? ".crswap" : "");
      if (full.length > BLOCK_PATH_CHARS) {
        throw new PathBudgetError(full.length, full, "project", info.projLeaf);
      }
    }
  }
  for (const relPath of filesByPath.keys()) {
    const full = joinAddress(destinationAddress, ...relPath.split("/")) + ".crswap";
    if (full.length > BLOCK_PATH_CHARS) {
      const segments = relPath.split("/");
      const shorten =
        segments.length >= 4 && segments[1] === "projects"
          ? ("project" as const)
          : ("workspace" as const);
      const checkedName = shorten === "project" ? segments[2] : segments[0];
      throw new PathBudgetError(full.length, full, shorten, checkedName);
    }
  }
}

/**
 * Restores a backed-up cAdtree home from Google Drive into a new, empty local folder.
 * Downloads objects into vault staging, verifies every object with `verifyStoredObject`,
 * validates every project with `openExistingVault`, materializes each case's latest saved
 * version into its working folder, and marks the home ready only after all checks pass.
 */
export async function restoreHomeFromDrive(params: {
  drive: DriveAdapter;
  backup: DriveBackupSummary;
  destinationRoot: FileSystemDirectoryAdapter;
  destinationAddress?: string;
  existingOpenHomeRoot?: FileSystemDirectoryAdapter | null;
  onProgress?: (progress: BackupProgress) => void;
  signal?: AbortSignal;
}): Promise<HomeRestoreResult> {
  const { drive, backup, destinationRoot, destinationAddress, onProgress, signal } = params;
  throwIfAborted(signal);

  if ((await destinationRoot.queryPermission("readwrite")) !== "granted") {
    throw new Error("Grant read/write access to the destination folder before restoring.");
  }
  if (!isEffectivelyEmpty(await destinationRoot.listEntries())) {
    throw new Error(
      `Destination "${destinationRoot.name}" is not empty. Choose a new empty folder to restore from Google Drive.`,
    );
  }
  if (params.existingOpenHomeRoot) {
    await validateDirectoryIsolation(
      params.existingOpenHomeRoot,
      destinationRoot,
      "Open cAdtree home",
      "Restore destination",
    );
  }

  onProgress?.({
    phase: "checking_drive",
    processedFiles: 0,
    totalFiles: 0,
    processedBytes: 0,
    totalBytes: 0,
    message: `Reading "${backup.homeName}" backup from Google Drive…`,
  });

  const { foldersByPath, filesByPath } = await listDriveTree(drive, backup.folderId, signal);
  assertSafeRestorePaths(filesByPath, foldersByPath);
  const homeIdentityItem = filesByPath.get(".cadtree-home.json");
  if (!homeIdentityItem) {
    throw new Error("Backup is missing .cadtree-home.json and cannot be restored.");
  }
  const homeIdentityBytes = await downloadVerifiedBytes(
    drive,
    homeIdentityItem,
    ".cadtree-home.json",
    signal,
  );
  const homeIdentity = validateHomeIdentityRecord(
    JSON.parse(new TextDecoder().decode(homeIdentityBytes)),
  );
  if (homeIdentity.homeId !== backup.homeId) {
    throw new Error("Backup home identity does not match the selected backup.");
  }

  // The record of what was left out is about the backup, not part of the home.
  const { earlierCopies, runId: _, ...status } = await readBackupStatus(
    drive,
    filesByPath.get(BACKUP_STATUS_FILE),
    signal,
  );
  filesByPath.delete(BACKUP_STATUS_FILE);
  if (earlierCopies) {
    keepEarlierCopies(filesByPath, earlierCopies);
    keepEarlierCopies(foldersByPath, earlierCopies);
  }
  // A stopped or partial backup can hold half-copied folders. Those are left alone; in a
  // backup that says it is whole, the same thing is damage and stops the restore.
  const partial = !!status.unfinished || !!status.statusUnreadable || status.leftOut.length > 0;

  // Discover workspaces & projects from the Drive tree
  const regEntries = [...filesByPath.entries()]
    .filter(
      ([path]) =>
        path.startsWith(".cadtree-home/workspaces/") &&
        path.endsWith(".json") &&
        !path.endsWith(".ready.json"),
    )
    .sort(([a], [b]) => a.localeCompare(b));

  interface WorkspaceRestoreSpec {
    wsDir: string;
    regFile: string;
    readyRegFile: string;
    regBytes: Uint8Array;
    readyRegBytes: Uint8Array;
    wsMetaBytes: Uint8Array;
    projects: {
      containerPath: string;
      projLeaf: string;
      drivePrefix: string;
    }[];
  }

  const workspaces: WorkspaceRestoreSpec[] = [];
  for (const [regPath, regItem] of regEntries) {
    throwIfAborted(signal);
    const regFile = regPath.slice(".cadtree-home/workspaces/".length);
    const readyRegFile = regFile.replace(/\.json$/, ".ready.json");
    const readyItem = filesByPath.get(`.cadtree-home/workspaces/${readyRegFile}`);
    if (!readyItem) {
      if (partial) continue;
      throw new Error(`Backup workspace registration ${regFile} is incomplete (missing ready marker).`);
    }
    const regBytes = await downloadVerifiedBytes(drive, regItem, regPath, signal);
    const readyRegBytes = await downloadVerifiedBytes(
      drive,
      readyItem,
      `.cadtree-home/workspaces/${readyRegFile}`,
      signal,
    );
    const regParsed = JSON.parse(new TextDecoder().decode(regBytes)) as { directory?: unknown };
    const wsDir = typeof regParsed.directory === "string" ? regParsed.directory : "";
    if (!wsDir) throw new Error(`Invalid workspace directory in ${regFile}.`);

    const wsMetaItem = filesByPath.get(`${wsDir}/.cadtree-workspace.json`);
    if (!wsMetaItem) {
      if (partial) continue;
      throw new Error(`Backup is missing ${wsDir}/.cadtree-workspace.json.`);
    }
    const wsMetaBytes = await downloadVerifiedBytes(
      drive,
      wsMetaItem,
      `${wsDir}/.cadtree-workspace.json`,
      signal,
    );

    // Find all projects under <wsDir>/projects/<projLeaf>/
    const projLeaves = new Set<string>();
    const projPrefix = `${wsDir}/projects/`;
    for (const p of filesByPath.keys()) {
      if (p.startsWith(projPrefix)) {
        const rest = p.slice(projPrefix.length);
        const leaf = rest.split("/")[0];
        if (leaf) projLeaves.add(leaf);
      }
    }

    const projects = [...projLeaves]
      .sort()
      .filter((leaf) => !partial || filesByPath.has(`${projPrefix}${leaf}/.cadtree/ready.json`))
      .map((projLeaf) => ({
        containerPath: `projects/${projLeaf}`,
        projLeaf,
        drivePrefix: `${wsDir}/projects/${projLeaf}`,
      }));
    workspaces.push({
      wsDir,
      regFile,
      readyRegFile,
      regBytes,
      readyRegBytes,
      wsMetaBytes,
      projects,
    });
  }

  const notRestored = partial ? dropHalfCopied(filesByPath, workspaces, status.leftOut) : [];

  // Pre-parse manifests / case locations for path-budget checks before writing any local files
  if (destinationAddress) {
    const budgetInfos: Parameters<typeof checkRestorePathBudget>[3] = [];
    for (const ws of workspaces) {
      for (const proj of ws.projects) {
        let longestUserFile = "";
        let longestUserDir = "";
        let caseAllowance = CASE_ALLOWANCE;
        const workingPathsToWrite: { path: string; isFile: boolean }[] = [];

        const branchLocationPrefix = `${proj.drivePrefix}/.cadtree/branches/`;
        for (const [p, item] of filesByPath.entries()) {
          if (p.startsWith(branchLocationPrefix) && p.endsWith(".json")) {
            const locBytes = await downloadVerifiedBytes(drive, item, p, signal);
            const loc = JSON.parse(new TextDecoder().decode(locBytes)) as { workingPath?: string };
            const leaf = typeof loc.workingPath === "string" ? loc.workingPath.split("/").pop() ?? "" : "";
            if (leaf.length > caseAllowance) caseAllowance = leaf.length;
          }
        }
        const manifestPrefix = `${proj.drivePrefix}/vault/revisions/`;
        for (const [p, item] of filesByPath.entries()) {
          if (p.startsWith(manifestPrefix) && p.endsWith(".manifest.json")) {
            const mBytes = await downloadVerifiedBytes(drive, item, p, signal);
            const m = JSON.parse(new TextDecoder().decode(mBytes)) as {
              files?: { path: string }[];
              directories?: string[];
            };
            longestUserFile = longestOf([
              longestUserFile,
              ...(m.files?.map((f) => f.path) ?? []),
            ]);
            longestUserDir = longestOf([longestUserDir, ...(m.directories ?? [])]);
            for (const f of m.files ?? []) {
              workingPathsToWrite.push({
                path: `working/${"x".repeat(caseAllowance)}/${f.path}`,
                isFile: true,
              });
            }
            for (const d of m.directories ?? []) {
              workingPathsToWrite.push({
                path: `working/${"x".repeat(caseAllowance)}/${d}`,
                isFile: false,
              });
            }
          }
        }
        budgetInfos.push({
          wsDir: ws.wsDir,
          containerPath: proj.containerPath,
          projLeaf: proj.projLeaf,
          longestUserFile,
          longestUserDir,
          caseAllowance,
          workingPathsToWrite,
        });
      }
    }
    checkRestorePathBudget(
      destinationAddress,
      filesByPath,
      workspaces.map((w) => w.wsDir),
      budgetInfos,
    );
  }

  return withProjectWriterLock(`home-restore:${homeIdentity.homeId}`, async () => {
    if (!isEffectivelyEmpty(await destinationRoot.listEntries())) {
      throw new Error(
        `Destination "${destinationRoot.name}" is no longer empty. Choose a fresh empty folder.`,
      );
    }

    const totalFiles = filesByPath.size;
    const totalBytes = [...filesByPath.values()].reduce((sum, f) => sum + (f.size ?? 0), 0);
    let processedFiles = 0;
    let processedBytes = 0;

    const advanceProgress = (
      phase: BackupProgress["phase"],
      currentFile: string,
      bytesDelta: number,
    ) => {
      processedFiles++;
      processedBytes += bytesDelta;
      onProgress?.({
        phase,
        currentFile,
        processedFiles: Math.min(processedFiles, totalFiles),
        totalFiles,
        processedBytes: Math.min(processedBytes, totalBytes),
        totalBytes,
        message: `Restoring ${currentFile}…`,
      });
    };

    await destinationRoot.getDirectory([".cadtree-home", "workspaces"], {
      create: true,
      exclusiveCreate: true,
    });

    let projectsRestored = 0;

    for (const ws of workspaces) {
      throwIfAborted(signal);
      const wsRoot = await destinationRoot.getDirectory([ws.wsDir], {
        create: true,
        exclusiveCreate: true,
      });
      await wsRoot.getDirectory(["projects"], { create: true, exclusiveCreate: true });

      for (const proj of ws.projects) {
        throwIfAborted(signal);
        const container = await wsRoot.getDirectory(["projects", proj.projLeaf], {
          create: true,
          exclusiveCreate: true,
        });
        const vaultDir = await container.getDirectory(["vault"], {
          create: true,
          exclusiveCreate: true,
        });
        await vaultDir.getDirectory(["branches"], { create: true });
        await vaultDir.getDirectory(["revisions"], { create: true });
        await vaultDir.getDirectory(["completed"], { create: true });
        await vaultDir.getDirectory(["objects"], { create: true });
        await vaultDir.getDirectory(["staging"], { create: true });
        await vaultDir.getDirectory(["cache"], { create: true });

        const objectPrefix = `${proj.drivePrefix}/vault/objects/`;
        const vaultPrefix = `${proj.drivePrefix}/vault/`;
        const cadtreePrefix = `${proj.drivePrefix}/.cadtree/`;

        // 1. Download all objects into staging -> verify -> commit -> verifyStoredObject
        const objectEntries = [...filesByPath.entries()]
          .filter(([p]) => p.startsWith(objectPrefix))
          .sort(([a], [b]) => a.localeCompare(b));
        const sessionId = `restore-${crypto.randomUUID()}`;
        for (const [drivePath, driveItem] of objectEntries) {
          throwIfAborted(signal);
          const relObj = drivePath.slice(objectPrefix.length);
          const match = /^[0-9a-f]{2}\/([0-9a-f]{64})\.bin$/.exec(relObj);
          if (!match) {
            throw new Error(`Invalid object path in backup: ${drivePath}`);
          }
          const expectedSha = match[1];
          if (
            driveItem.sha256Checksum &&
            driveItem.sha256Checksum.toLowerCase() !== expectedSha
          ) {
            throw new DriveChecksumError(
              `Drive object ${drivePath} checksum ${driveItem.sha256Checksum} does not match its object ID ${expectedSha}.`,
            );
          }
          if (driveItem.size === undefined) {
            throw new Error(`Drive object ${drivePath} is missing byte size.`);
          }
          await writeAndVerifyObject(
            vaultDir,
            sessionId,
            expectedSha,
            driveItem.size,
            () => drive.downloadFileStream(driveItem.id, { signal }),
            signal,
          );
          const verified = await verifyStoredObject(vaultDir, expectedSha, driveItem.size, signal);
          if (!verified.valid) {
            throw new Error(verified.reason ?? `Failed to verify restored object ${expectedSha}.`);
          }
          advanceProgress("downloading", drivePath, driveItem.size);
        }
        await removeEmptyStagingSession(vaultDir, sessionId);

        // 2. Download all remaining vault metadata records
        const vaultMetaEntries = [...filesByPath.entries()]
          .filter(([p]) => p.startsWith(vaultPrefix) && !p.startsWith(objectPrefix))
          .sort(([a], [b]) => a.localeCompare(b));
        for (const [drivePath, driveItem] of vaultMetaEntries) {
          throwIfAborted(signal);
          const relVault = drivePath.slice(vaultPrefix.length);
          const segs = splitAndValidatePath(relVault);
          const bytes = await downloadVerifiedBytes(drive, driveItem, drivePath, signal);
          await vaultDir.writeFileBytes(segs, bytes, { exclusive: true });
          advanceProgress("downloading", drivePath, bytes.byteLength);
        }

        // 2b. Recreate empty publication marker folders under vault/ (e.g. references/*.done, knowledge/*.done)
        for (const driveFolderPath of [...foldersByPath.keys()].sort()) {
          if (!driveFolderPath.startsWith(vaultPrefix)) continue;
          const relVaultDir = driveFolderPath.slice(vaultPrefix.length);
          if (!relVaultDir) continue;
          const segs = splitAndValidatePath(relVaultDir);
          if (EXCLUDED_VAULT_SUBDIRS.has(segs[0].toLowerCase())) continue;
          if (!(await vaultDir.hasDirectory(segs))) {
            await vaultDir.getDirectory(segs, { create: true });
          }
        }

        // 3. Validate vault with openExistingVault + verifyStoredObject for every revision file
        onProgress?.({
          phase: "verifying",
          processedFiles,
          totalFiles,
          processedBytes,
          totalBytes,
          message: `Verifying restored vault for ${proj.projLeaf}…`,
        });
        const vaultState = await openExistingVault(vaultDir);
        if (
          vaultState.corruptedRecords.length > 0 ||
          vaultState.revisions.some((r) => r.integrityStatus === "corrupted") ||
          Object.keys(vaultState.damagedBranchHeads).length > 0 ||
          Object.values(vaultState.competingHeads).some((h) => h.length > 0) ||
          Boolean(componentWriteBlock(vaultState)) ||
          Boolean(referenceWriteBlock(vaultState))
        ) {
          throw new Error(
            `Restored project "${proj.projLeaf}" failed vault integrity validation.`,
          );
        }
        for (const rev of vaultState.revisions) {
          for (const f of rev.manifest.files) {
            const check = await verifyStoredObject(vaultDir, f.sha256, f.size, signal);
            if (!check.valid) {
              throw new Error(
                `Restored project "${proj.projLeaf}" is missing or corrupt object for ${f.path}: ${check.reason}`,
              );
            }
          }
        }
        await verifyReferenceLibraryContent(vaultDir, vaultState, signal);

        // 4. Write .cadtree/ records (holding ready.json until working folders are materialized)
        await container.getDirectory([".cadtree", "branches"], { create: true });
        let readyItem: { path: string; item: DriveItem } | null = null;
        const cadtreeEntries = [...filesByPath.entries()]
          .filter(([p]) => p.startsWith(cadtreePrefix))
          .sort(([a], [b]) => a.localeCompare(b));
        for (const [drivePath, driveItem] of cadtreeEntries) {
          throwIfAborted(signal);
          const rel = drivePath.slice(cadtreePrefix.length);
          if (rel === "ready.json") {
            readyItem = { path: drivePath, item: driveItem };
            continue;
          }
          const segs = splitAndValidatePath(rel);
          const bytes = await downloadVerifiedBytes(drive, driveItem, drivePath, signal);
          await (await container.getDirectory([".cadtree"])).writeFileBytes(segs, bytes, {
            exclusive: true,
          });
          advanceProgress("downloading", drivePath, bytes.byteLength);
        }

        // Write optional offline guide files for the project
        for (const guidePath of [projectMapPath(), restorePagePath()]) {
          const drivePath = `${proj.drivePrefix}/${guidePath.join("/")}`;
          const item = filesByPath.get(drivePath);
          if (item) {
            const bytes = await downloadVerifiedBytes(drive, item, drivePath, signal);
            await container.writeFileBytes(guidePath, bytes, { exclusive: true });
            advanceProgress("downloading", drivePath, bytes.byteLength);
          }
        }

        // 5. Materialize working/<leaf> from each branch's latest saved version
        const workingRoot = await container.getDirectory(["working"], {
          create: true,
          exclusiveCreate: true,
        });
        for (const branch of vaultState.branches) {
          throwIfAborted(signal);
          const branchLocRaw = JSON.parse(
            await container.readFileText([".cadtree", "branches", `${branch.branchId}.json`]),
          ) as { workingPath?: string };
          const leaf =
            typeof branchLocRaw.workingPath === "string"
              ? branchLocRaw.workingPath.split("/").pop() || (branch.isMain ? "main" : branch.branchId)
              : branch.isMain
                ? "main"
                : branch.branchId;
          const branchWorkingDir = await workingRoot.getDirectory([leaf], {
            create: true,
            exclusiveCreate: true,
          });
          const baseline = getBranchBaseline(vaultState, branch.branchId);
          if (baseline) {
            for (const dirRel of baseline.directories) {
              const dirSegs = splitAndValidatePath(dirRel);
              if (await branchWorkingDir.hasFile(dirSegs)) {
                throw new FileConflictError(`Working directory conflict at ${dirRel}`);
              }
              await branchWorkingDir.getDirectory(dirSegs, { create: true, exclusiveCheck: true });
            }
            for (const fileEntry of baseline.files) {
              throwIfAborted(signal);
              const fileSegs = splitAndValidatePath(fileEntry.path);
              const objStream = await vaultDir.readFileStream(getObjectPathSegments(fileEntry.sha256));
              const { bytesWritten } = await branchWorkingDir.writeFileStream(fileSegs, objStream, {
                signal,
                exclusive: true,
              });
              if (bytesWritten !== fileEntry.size) {
                throw new Error(
                  `Working file size mismatch restoring ${fileEntry.path}: expected ${fileEntry.size}, wrote ${bytesWritten}.`,
                );
              }
              const verifiedWorking = await hashStream(
                await branchWorkingDir.readFileStream(fileSegs),
                { signal },
              );
              if (
                verifiedWorking.size !== fileEntry.size ||
                verifiedWorking.sha256 !== fileEntry.sha256
              ) {
                throw new Error(`Working file checksum mismatch restoring ${fileEntry.path}.`);
              }
            }
          }
        }

        // 6. Write .cadtree/ready.json LAST after working folders & vault are verified
        if (!readyItem) {
          throw new Error(`Backup project "${proj.projLeaf}" is missing .cadtree/ready.json.`);
        }
        const readyBytes = await downloadVerifiedBytes(
          drive,
          readyItem.item,
          readyItem.path,
          signal,
        );
        await container.writeFileBytes([".cadtree", "ready.json"], readyBytes, {
          exclusive: true,
        });
        advanceProgress("downloading", readyItem.path, readyBytes.byteLength);

        // Validate workspace-level project opening (requires .cadtree-workspace.json present first?
        // No, write .cadtree-workspace.json after or before? Let's write .cadtree-workspace.json first?
        // Actually writing .cadtree-workspace.json before resolveManagedProject lets us validate each project!)
        projectsRestored++;
      }

      await wsRoot.writeFileBytes([".cadtree-workspace.json"], ws.wsMetaBytes, { exclusive: true });
      advanceProgress(
        "restoring",
        `${ws.wsDir}/.cadtree-workspace.json`,
        ws.wsMetaBytes.byteLength,
      );

      // Validate every project in this workspace with resolveManagedProject
      const openedWs = await openWorkspace(wsRoot);
      if (openedWs.projects.some((p) => p.status !== "ready")) {
        const bad = openedWs.projects.find((p) => p.status !== "ready");
        throw new Error(
          `Restored project "${bad?.name ?? "unknown"}" is not ready: ${bad?.issues.join(" ") ?? "unknown issue"}`,
        );
      }

      // Publish workspace registration & ready marker under .cadtree-home/workspaces/
      await destinationRoot.writeFileBytes(
        [".cadtree-home", "workspaces", ws.regFile],
        ws.regBytes,
        { exclusive: true },
      );
      advanceProgress(
        "restoring",
        `.cadtree-home/workspaces/${ws.regFile}`,
        ws.regBytes.byteLength,
      );
      await destinationRoot.writeFileBytes(
        [".cadtree-home", "workspaces", ws.readyRegFile],
        ws.readyRegBytes,
        { exclusive: true },
      );
      advanceProgress(
        "restoring",
        `.cadtree-home/workspaces/${ws.readyRegFile}`,
        ws.readyRegBytes.byteLength,
      );
    }

    // Write optional home guide files
    for (const guidePath of [homeReadmePath(), homeIndexPath()]) {
      const drivePath = guidePath.join("/");
      const item = filesByPath.get(drivePath);
      if (item) {
        const bytes = await downloadVerifiedBytes(drive, item, drivePath, signal);
        await destinationRoot.writeFileBytes(guidePath, bytes, { exclusive: true });
        advanceProgress("restoring", drivePath, bytes.byteLength);
      }
    }

    // Write .cadtree-home.json LAST to mark the restored home ready
    await destinationRoot.writeFileBytes([".cadtree-home.json"], homeIdentityBytes, {
      exclusive: true,
    });
    advanceProgress("restoring", ".cadtree-home.json", homeIdentityBytes.byteLength);

    const homeState = await openHome(destinationRoot);
    if (homeState.workspaces.some((w) => w.status !== "ready")) {
      const badWs = homeState.workspaces.find((w) => w.status !== "ready");
      throw new Error(
        `Restored workspace "${badWs?.name ?? "unknown"}" is not ready: ${badWs?.issues.join(" ") ?? "unknown issue"}`,
      );
    }

    return {
      homeState,
      workspacesRestored: workspaces.length,
      projectsRestored,
      filesRestored: processedFiles,
      bytesRestored: processedBytes,
      ...status,
      notRestored,
    };
  }).catch((error: unknown) => {
    // A stopped run can leave a half-copied change behind: say so, and what to do about it.
    if (error instanceof Error && error.name === "Error") {
      if (status.statusUnreadable) {
        error.message +=
          " cAdtree could not read the record of the last backup, so it cannot tell which copies are complete. Save every project, run Back up again on the computer that has the home, then restore.";
      } else if (status.unfinished) {
        error.message +=
          " The last backup did not finish. Run Back up again on the computer that has the home, then restore.";
      }
    }
    throw error;
  });
}
