import type { Dispatch, RefObject, SetStateAction } from "react";
import type { HomeAddress } from "../components/FolderAddressDialog";
import type { WorkingFolderBindings } from "../engine/branch-state";
import { rememberContentCheck, withoutRepaired } from "../engine/content-check";
import type { FileSystemDirectoryAdapter } from "../engine/fs-adapter";
import {
  clearAllConvenienceMetadata,
  type RememberedHome,
  type RememberedWorkspace,
} from "../engine/idb-store";
import type { ReconstructedRevision, ScanResult, VaultState } from "../engine/types";
import {
  formatRevisionNumber,
  openExistingVault,
  verifyRevisionObjects,
} from "../engine/vault-service";
import { openWorkspace, type ManagedProject, type WorkspaceState } from "../engine/workspace-service";
import { listNames, plural } from "../utils/format";
import { locateProjectById } from "./project-lookup";
import type { ActiveTab, AssertProjectWritable, Context, Perform, StatusBanner } from "./types";

export type UseDiagnosticsActionsArgs = {
  vaultDir: FileSystemDirectoryAdapter | null;
  vaultState: VaultState | null;
  activeBranchId: string;
  managedProject: ManagedProject | null;
  workspace: WorkspaceState | null;
  homeAddressCache: RefObject<HomeAddress[]>;
  perform: Perform;
  assertProjectWritable: AssertProjectWritable;
  refindOpenProject: (context: Context) => Promise<unknown>;
  applyVaultState: (state: VaultState) => void;
  setHomeAddress: Dispatch<SetStateAction<HomeAddress | null>>;
  setConvenienceEpoch: Dispatch<SetStateAction<number>>;
  setRememberedWorkspace: Dispatch<SetStateAction<RememberedWorkspace | null>>;
  setRememberedHome: Dispatch<SetStateAction<RememberedHome | null>>;
  setWorkspace: Dispatch<SetStateAction<WorkspaceState | null>>;
  setProjectUnavailable: Dispatch<SetStateAction<string | null>>;
  setManagedProject: Dispatch<SetStateAction<ManagedProject | null>>;
  setVaultState: Dispatch<SetStateAction<VaultState | null>>;
  setWorkingFolders: Dispatch<SetStateAction<WorkingFolderBindings>>;
  setWorkingDir: Dispatch<SetStateAction<FileSystemDirectoryAdapter | null>>;
  setScanResult: Dispatch<SetStateAction<ScanResult | null>>;
  setActiveTab: Dispatch<SetStateAction<ActiveTab>>;
  setStatusBanner: Dispatch<SetStateAction<StatusBanner | null>>;
};

/** Diagnostics: verify saved file contents, and reset this browser's remembered connections. */
export function useDiagnosticsActions({
  vaultDir,
  vaultState,
  activeBranchId,
  managedProject,
  workspace,
  homeAddressCache,
  perform,
  assertProjectWritable,
  refindOpenProject,
  applyVaultState,
  setHomeAddress,
  setConvenienceEpoch,
  setRememberedWorkspace,
  setRememberedHome,
  setWorkspace,
  setProjectUnavailable,
  setManagedProject,
  setVaultState,
  setWorkingFolders,
  setWorkingDir,
  setScanResult,
  setActiveTab,
  setStatusBanner,
}: UseDiagnosticsActionsArgs) {
  // `ids` null means every version.
  const handleVerifyObjects = async (ids: string[] | null) => {
    if (!vaultDir || !vaultState) return;
    await perform("verify", async (context) => {
      let processedFiles = 0,
        processedBytes = 0;
      // Read the records again too, so a repaired or newly damaged record is reported as it is now.
      // The project is read first, so the read-only reason agrees with those records.
      await refindOpenProject(context);
      const fresh = await openExistingVault(vaultDir);
      if (context.current()) applyVaultState(fresh);
      const targets = fresh.revisions.filter(
        (r) => !ids || ids.includes(r.manifest.revisionId),
      );
      const totalFiles = targets.reduce(
        (n, r) => n + r.manifest.files.length,
        0,
      );
      const totalBytes = targets.reduce(
        (n, r) => n + r.manifest.files.reduce((s, f) => s + f.size, 0),
        0,
      );
      const checked: ReconstructedRevision[] = [];
      let notRemembered = "";
      try {
        for (const revision of targets) {
          if (context.signal.aborted)
            throw new DOMException(
              "Verification cancelled. Completed checks have been kept.",
              "AbortError",
            );
          context.progress({
            phase: "verifying_objects",
            processedFiles,
            totalFiles,
            processedBytes,
            totalBytes,
            message: `Verifying ${formatRevisionNumber(revision.manifest.displayNumber)}…`,
          });
          const verified = await verifyRevisionObjects(
            vaultDir,
            revision,
            context.signal,
          );
          checked.push(verified);
          if (context.current())
            setVaultState((previous) =>
              previous
                ? {
                    ...previous,
                    revisions: previous.revisions.map((r) =>
                      r.manifest.revisionId === verified.manifest.revisionId
                        ? verified
                        : withoutRepaired(r, verified),
                    ),
                  }
                : previous,
            );
          processedFiles += verified.manifest.files.length;
          processedBytes += verified.manifest.files.reduce(
            (n, f) => n + f.size,
            0,
          );
        }
      } finally {
        // Also after a cancel: what was found must still be there on the next open.
        try {
          await rememberContentCheck(vaultDir, fresh.project.projectId, checked,
            () => assertProjectWritable(context));
        } catch (error) {
          notRemembered = ` This result could not be noted in the project folder, so it will not be remembered after you close the project: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      const failed = checked
        .filter((r) => r.integrityStatus === "corrupted" || r.damagedFiles)
        .map((r) => formatRevisionNumber(r.manifest.displayNumber));
      if (context.current())
        setStatusBanner({
          type: failed.length || notRemembered ? "error" : "success",
          message:
            (failed.length
              ? `${listNames(failed)} failed the content check. Settings → Troubleshooting shows what is affected.`
              : `Verified file contents across ${plural(targets.length, "version")}.`) +
            notRemembered,
        });
    });
  };
  const handleVerifySingleRevisionObjects = (id: string) =>
    handleVerifyObjects([id]);
  const handleVerifyAllObjects = () => handleVerifyObjects(null);
  const clearConnections = async () => {
    await clearAllConvenienceMetadata();
    homeAddressCache.current = [];
    setHomeAddress(null);
    setConvenienceEpoch((value) => value + 1);
    setRememberedWorkspace(null);
    setRememberedHome(null);
    // Settings only exists for an open project, so both are always set here.
    if (!workspace || !managedProject) return;
    const current = await openWorkspace(workspace.root);
    const found = locateProjectById(
      current,
      managedProject.record.projectId,
      managedProject.record.containerPath,
    );
    if (found.kind === "unavailable") {
      setWorkspace(current);
      setProjectUnavailable(found.reason);
      setStatusBanner({ type: "error", message: found.reason });
      return;
    }
    setProjectUnavailable(null);
    const managed = found.project;
    setWorkspace(current);
    setManagedProject(managed);
    applyVaultState(managed.vaultState);
    setWorkingFolders(managed.workingFolders);
    setWorkingDir(managed.workingFolders[activeBranchId] ?? null);
    setScanResult(null);
    setActiveTab("history");
    setStatusBanner({
      type: "info",
      message:
        "Reset remembered folder connections and addresses across all workspaces in this browser. The current workspace was reread; reconnect folders and re-enter their addresses when needed.",
    });
  };
  const handleResetConnections = async () => {
    await perform("connect", clearConnections);
  };
  return {
    handleVerifySingleRevisionObjects,
    handleVerifyAllObjects,
    handleResetConnections,
  };
}
