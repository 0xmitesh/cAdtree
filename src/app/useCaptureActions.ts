import type { Dispatch, RefObject, SetStateAction } from "react";
import { FolderAccessError } from "../utils/folder-access";
import type { AuthSnapshot } from "../auth/firebase-auth";
import type { IdentityReview } from "../engine/component-identity";
import type { FileSystemDirectoryAdapter } from "../engine/fs-adapter";
import {
  getBranchBaseline,
  validateWorkingFolderBindings,
  type WorkingFolderBindings,
} from "../engine/branch-state";
import type { ReferenceReview } from "../engine/references";
import { captureRevision, ReviewStaleError } from "../engine/revision-service";
import { quarantineNotice } from "../utils/quarantine-notice";
import { knownHashesFor, scanBranchChanges, type KnownHashes } from "../engine/scanner";
import type { FileSpecificNote, ScanResult, VaultState } from "../engine/types";
import { formatRevisionNumber, openExistingVault } from "../engine/vault-service";
import { resolveManagedProject, type ManagedProject, type WorkspaceState } from "../engine/workspace-service";
import { projectGuideTarget, refreshGuidesAfter } from "./offline-guide-refresh";
import { isProjectBlocked, renamedNotice, type OpenProjectLookup } from "./project-lookup";
import type { AssertProjectWritable, Context, Perform, StatusBanner } from "./types";

export type UseCaptureActionsArgs = {
  vaultDir: FileSystemDirectoryAdapter | null;
  workingDir: FileSystemDirectoryAdapter | null;
  workingFolders: WorkingFolderBindings;
  activeBranchId: string;
  managedProject: ManagedProject | null;
  workspace: WorkspaceState | null;
  /** The open home's folder: its guide is refreshed after a save too, so an earlier failure there can clear. */
  homeRoot?: FileSystemDirectoryAdapter | null;
  authStateRef: RefObject<AuthSnapshot>;
  /** The result on screen; the automatic scan reuses its hashes for files that did not change. */
  scanResult: ScanResult | null;
  perform: Perform;
  assertProjectWritable: AssertProjectWritable;
  refindOpenProject: (context: Context, prescanned?: WorkspaceState) => Promise<OpenProjectLookup | null>;
  /** Set while the open project can't be re-found by its ID. */
  projectUnavailable: string | null;
  showProjectRead: (context: Context, project: ManagedProject, branchId: string) => Promise<string | undefined>;
  applyVaultState: (next: VaultState) => void;
  setScanResult: Dispatch<SetStateAction<ScanResult | null>>;
  /** True when the last check of the files failed (shown as a quiet "Couldn't check files" line with Retry). */
  setCheckFailed: (failed: boolean) => void;
  setStatusBanner: Dispatch<SetStateAction<StatusBanner | null>>;
};

class NoWorkingFolderError extends Error {}

/** Scan and capture: scan a branch's working folder against its saved revision, and save a revision. */
export function useCaptureActions({
  vaultDir,
  workingDir,
  workingFolders,
  activeBranchId,
  managedProject,
  workspace,
  homeRoot,
  authStateRef,
  scanResult,
  perform,
  assertProjectWritable,
  refindOpenProject,
  projectUnavailable,
  showProjectRead,
  applyVaultState,
  setScanResult,
  setCheckFailed,
  setStatusBanner,
}: UseCaptureActionsArgs) {
  /** A stop because there is no folder to check: the project was read, so no check has failed. */
  const noFolder = (context: Context, message: string) => {
    if (context.current()) setCheckFailed(false);
    return new NoWorkingFolderError(message);
  };
  const scan = async (
    vault: FileSystemDirectoryAdapter,
    folders: WorkingFolderBindings,
    branchId: string,
    context: Context,
    explicitContext?: {
      root: FileSystemDirectoryAdapter;
      path: string;
    } | null,
    // Called when the open project was re-found at a new folder during this scan (the banner is already set).
    onRebound?: (notice: string) => void,
    // Only the automatic scan passes this (display only): capture always hashes every byte itself.
    knownHashes?: KnownHashes,
  ) => {
    let folder = folders[branchId];
    let state: VaultState;
    // Without an explicit location, the open project's stored path is used, and re-found by ID if it moved.
    const managedContext =
      explicitContext !== undefined
        ? explicitContext
        : managedProject && workspace
          ? { root: workspace.root, path: managedProject.record.containerPath }
          : null;
    if (managedContext) {
      let current: ManagedProject;
      try {
        // A project marked unavailable is found by its ID again, so it is only unmarked when that succeeds.
        if (explicitContext === undefined && projectUnavailable)
          throw new Error(projectUnavailable);
        current = await resolveManagedProject(
          managedContext.root,
          managedContext.path,
        );
        if (
          explicitContext === undefined &&
          current.record.projectId !== managedProject?.record.projectId
        )
          throw new Error("The project at the stored location changed.");
      } catch (error) {
        if (explicitContext !== undefined) throw error;
        const found = await refindOpenProject(context);
        if (!found) throw error;
        if (found.kind === "unavailable") throw new Error(found.reason);
        current = found.project;
        vault = current.vaultDir;
        if (found.renamed) {
          const notice = renamedNotice(found.project);
          if (context.current()) setStatusBanner({ type: "info", message: notice });
          onRebound?.(notice);
        }
      }
      // Shown before the stop below, so a read-only project shows what is on disk now.
      const shown = await showProjectRead(context, current, branchId);
      // A case the read took out of the list is gone from the screen too: go on with the case shown instead,
      // and reuse nothing that was learnt about the other folder.
      if (shown !== undefined && shown !== branchId) {
        branchId = shown;
        knownHashes = undefined;
      }
      if (isProjectBlocked(current)) {
        const message = `This project is read-only. ${current.issues.join(" ")}`;
        throw current.workingFolders[branchId] ? new Error(message) : noFolder(context, message);
      }
      folders = current.workingFolders;
      folder = folders[branchId];
      state = current.vaultState;
    } else state = await openExistingVault(vault);
    if (!folder) throw noFolder(context, "Connect the selected case’s working folder first.");
    if (!context.current()) return;
    if (!managedContext) applyVaultState(state);
    await validateWorkingFolderBindings(state, vault, folders, false);
    if ((await folder.queryPermission("read")) !== "granted")
      throw new FolderAccessError(
        "Reconnect the selected case’s working folder to restore read permission.",
      );
    const baseline = getBranchBaseline(state, branchId);
    const result = await scanBranchChanges(folder, branchId, baseline, {
      signal: context.signal,
      knownHashes,
      onProgress: (path, files, bytes) =>
        context.progress({
          phase: "scanning_source",
          currentFile: path,
          processedFiles: files,
          totalFiles: files,
          processedBytes: bytes,
          totalBytes: bytes,
          message: `Scanning ${path}…`,
        }),
    });
    if (context.current()) {
      setScanResult(result);
      setCheckFailed(false);
    }
    return result;
  };
  /**
   * The quiet rescan of the active case (see useAutoRefresh): same scan, but outside `perform`, no banner, and
   * files whose size and date match the result on screen are not read again. A failure keeps the last result.
   */
  const autoScanCurrent = async (context: Context) => {
    // A project in a workspace is read again even with no folder bound: putting a damaged record back binds it.
    if (!vaultDir || (!managedProject && !workingFolders[activeBranchId])) return;
    try {
      await scan(
        vaultDir,
        workingFolders,
        activeBranchId,
        context,
        undefined,
        undefined,
        knownHashesFor(scanResult, activeBranchId),
      );
    } catch (error) {
      // Not current any more: say so quietly (no banner). A cancelled scan is not a failure.
      const failed = !(error instanceof NoWorkingFolderError) &&
        !(error instanceof DOMException && error.name === "AbortError");
      if (context.current() && failed) setCheckFailed(true);
      throw error;
    }
  };
  const handleScanCurrent = async () => {
    if (!vaultDir) return;
    await perform("scan", async (context) => {
      setScanResult(null);
      let renamed: string | null = null;
      const result = await scan(
        vaultDir,
        workingFolders,
        activeBranchId,
        context,
        undefined,
        (notice) => {
          renamed = notice;
        },
      );
      if (result && context.current())
        setStatusBanner({
          type: "info",
          message: `${renamed ? `${renamed} ` : ""}${
            result.hasChanges
              ? `Checked your files: ${result.added.length} added, ${result.modified.length} modified, ${result.deleted.length} deleted.`
              : "This working folder matches its case’s saved version."
          }`,
        });
    });
  };
  const handleCaptureRevision = async (
    branchId: string,
    params: {
      summary: string;
      notes: { problem: string; modification: string; observations: string };
      fileNotes: FileSpecificNote[];
      reviewedChangesSignature: string;
      identityReview?: IdentityReview;
      referenceReview?: ReferenceReview;
      referenceAttachments?: import('../engine/references').PendingReferenceAttachment[];
      onReferenceAttachmentsStored?: (review: ReferenceReview) => void;
    },
  ) => {
    if (!workingDir || !vaultDir || branchId !== activeBranchId)
      throw new Error(
        "The active case connection changed. Check your files again before saving.",
      );
    await perform(
      "capture",
      async (context) => {
        try {
          await assertProjectWritable(context);
          const result = await captureRevision(workingDir, vaultDir, {
            ...params,
            referenceAuthor: authStateRef.current.user ? { id: authStateRef.current.user.uid, displayName: authStateRef.current.user.displayName || authStateRef.current.user.email || 'User' } : undefined,
            onReferenceAttachmentsStored: (review, state) => {
              if (!context.current()) return;
              applyVaultState(state);
              params.onReferenceAttachmentsStored?.(review);
            },
            branchId,
            workingFolders,
            resolveWorkingFolders:
              managedProject && workspace
                ? async (state) => {
                    const current = await resolveManagedProject(
                      workspace.root,
                      managedProject.record.containerPath,
                      state,
                    );
                    if (!current.ready || current.issues.length)
                      throw new Error(current.issues.join(" "));
                    return current.workingFolders;
                  }
                : undefined,
            signal: context.signal,
            onProgress: context.progress,
          });
          // The revision is published and its lock released: update the Map and the revision listing.
          refreshGuidesAfter({ project: projectGuideTarget(workspace, managedProject), homeRoot });
          if (!context.current()) return;
          applyVaultState(result.vaultState);
          setScanResult(null);
          // Publication succeeded even if a subsequent scan loses folder access.
          try {
            await scan(vaultDir, workingFolders, branchId, context);
          } catch {
            // The page then says "Couldn't check files" with a Retry.
            if (context.current()) setCheckFailed(true);
          }
          if (context.current())
            setStatusBanner({
              type: "success",
              message: [
                `Saved ${formatRevisionNumber(result.revision.manifest.displayNumber)} on this case.`,
                result.cacheWarning,
                quarantineNotice(result.quarantinedObjects),
              ]
                .filter(Boolean)
                .join(" "),
            });
        } catch (error) {
          if (error instanceof ReviewStaleError && context.current())
            setScanResult(error.freshScan);
          throw error;
        }
      },
      true,
    );
  };
  return { scan, autoScanCurrent, handleScanCurrent, handleCaptureRevision };
}
