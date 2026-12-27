import type { Dispatch, RefObject, SetStateAction } from "react";
import type { HomeAddress } from "../components/FolderAddressDialog";
import { rememberContentCheck, withoutRepaired } from "../engine/content-check";
import { removeCopies, reviewCopies, type CopyReport } from "../engine/application-copies";
import type { FileSystemDirectoryAdapter } from "../engine/fs-adapter";
import {
  clearAllConvenienceMetadata,
  type RememberedHome,
  type RememberedWorkspace,
} from "../engine/idb-store";
import type { ReconstructedRevision, VaultState } from "../engine/types";
import {
  formatRevisionNumber,
  openExistingVault,
  verifyRevisionObjects,
} from "../engine/vault-service";
import { listNames, plural } from "../utils/format";
import { isProjectBlocked, readOnlyReason, type OpenProjectLookup } from "./project-lookup";
import type { ActiveTab, AssertProjectWritable, Context, Perform, StatusBanner } from "./types";

export type UseDiagnosticsActionsArgs = {
  vaultDir: FileSystemDirectoryAdapter | null;
  vaultState: VaultState | null;
  homeAddressCache: RefObject<HomeAddress[]>;
  perform: Perform;
  assertProjectWritable: AssertProjectWritable;
  refindOpenProject: (
    context: Context,
    prescanned?: undefined,
    options?: { reshow?: boolean; remember?: boolean },
  ) => Promise<OpenProjectLookup | null>;
  applyVaultState: (state: VaultState) => void;
  setHomeAddress: Dispatch<SetStateAction<HomeAddress | null>>;
  setConvenienceEpoch: Dispatch<SetStateAction<number>>;
  setRememberedWorkspace: Dispatch<SetStateAction<RememberedWorkspace | null>>;
  setRememberedHome: Dispatch<SetStateAction<RememberedHome | null>>;
  setVaultState: Dispatch<SetStateAction<VaultState | null>>;
  setActiveTab: Dispatch<SetStateAction<ActiveTab>>;
  setStatusBanner: Dispatch<SetStateAction<StatusBanner | null>>;
};

/** Diagnostics: verify saved file contents, and reset this browser's remembered connections. */
export function useDiagnosticsActions({
  vaultDir,
  vaultState,
  homeAddressCache,
  perform,
  assertProjectWritable,
  refindOpenProject,
  applyVaultState,
  setHomeAddress,
  setConvenienceEpoch,
  setRememberedWorkspace,
  setRememberedHome,
  setVaultState,
  setActiveTab,
  setStatusBanner,
}: UseDiagnosticsActionsArgs) {
  const handleCopies = (confirmed: CopyReport | undefined, cancel: AbortSignal, progress: (message: string) => void) =>
    perform("verify", async (context) => {
      if (!vaultDir || !vaultState) throw new Error("Reopen the project.");
      const project = await assertProjectWritable(context, !confirmed);
      if (confirmed && project && isProjectBlocked(project))
        throw new Error(readOnlyReason(project));
      const dir = project?.vaultDir ?? vaultDir;
      const id = vaultState.project.projectId;
      const signal = AbortSignal.any([context.signal, cancel]);
      return confirmed
        ? removeCopies(dir, id, confirmed, signal, progress)
        : reviewCopies(dir, id, signal, progress);
    }, { rethrow: true, banner: false });
  // `ids` null means every version.
  const handleVerifyObjects = async (ids: string[] | null) => {
    if (!vaultDir || !vaultState) return;
    await perform("verify", async (context) => {
      let processedFiles = 0,
        processedBytes = 0;
      // Read the records again too, so a repaired or newly damaged record is reported as it is now.
      // The project is read first: the records, their folder and the read-only reason come from that one read.
      const found = await refindOpenProject(context);
      // Where the project can't be found, nothing is read or written and the screen keeps what it had.
      if (found?.kind === "unavailable") throw new Error(found.reason);
      const dir = found?.project.vaultDir ?? vaultDir;
      const fresh = found?.project.vaultState ?? (await openExistingVault(dir));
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
            dir,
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
          await rememberContentCheck(dir, fresh.project.projectId, checked,
            () => assertProjectWritable(context, false, found?.project));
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
  const clearConnections = async (context: Context) => {
    await clearAllConvenienceMetadata();
    homeAddressCache.current = [];
    setHomeAddress(null);
    setConvenienceEpoch((value) => value + 1);
    setRememberedWorkspace(null);
    setRememberedHome(null);
    // The project is read again and shown as any other read shows it. Nothing is remembered again.
    const found = await refindOpenProject(context, undefined, { reshow: true, remember: false });
    if (!found || !context.current()) return;
    if (found.kind === "unavailable") {
      setStatusBanner({ type: "error", message: found.reason });
      return;
    }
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
    handleCopies,
    handleVerifySingleRevisionObjects,
    handleVerifyAllObjects,
    handleResetConnections,
  };
}
