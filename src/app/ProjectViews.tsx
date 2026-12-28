import { useEffect, useRef, useState } from "react";
import { storeDraft } from "./tab-session";
import { ApplicationStatus } from "../components/ApplicationStatus";
import { CreateBranchDialog } from "../components/CreateBranchDialog";
import { ChangesCaptureView, type CaptureDraft } from "../components/ChangesCaptureView";
import { DesignCases } from "../components/DesignCases";
import { DiagnosticsView } from "../components/DiagnosticsView";
import { HistoryRecoveryView } from "../components/HistoryRecoveryView";
import { ProjectContextHeader } from "../components/ProjectContextHeader";
import { Notice } from "../components/ui";
import { ReferencesView } from "../components/ReferencesView";
import {
  applicationCaptureBlock,
  branchApplications,
  isFinishedOperation,
} from "../engine/application-records";
import { caseLabel, caseLifecycle, caseWriteBlock } from "../engine/case-lifecycle";
import { componentWriteBlock } from "../engine/component-identity";
import type { FileSystemDirectoryAdapter } from "../engine/fs-adapter";
import { joinAddress } from "../engine/path-budget";
import type { resolveWorkingFilePath } from "../engine/path-shortcuts";
import { referenceWriteBlock } from "../engine/references";
import type { ProgressUpdate, ScanResult, VaultState } from "../engine/types";
import type { ManagedProject, WorkspaceState } from "../engine/workspace-service";
import type { ActiveTab, Operation } from "./types";
import type { useApplicationActions } from "./useApplicationActions";
import { scannedWorkingFile, type useGetVersionActions } from "./useGetVersionActions";
import type { useBranchActions } from "./useBranchActions";
import type { useCaptureActions } from "./useCaptureActions";
import type { useDiagnosticsActions } from "./useDiagnosticsActions";
import type { useDiscardActions } from "./useDiscardActions";
import type { DiscardController } from "../components/DiscardDialog";
import { useGuideProblem } from "./offline-guide-refresh";
import type { useReferenceActions } from "./useReferenceActions";
import type { useReviewActions } from "./useReviewActions";

type BranchActions = ReturnType<typeof useBranchActions>;
type CaptureActions = ReturnType<typeof useCaptureActions>;
type ApplicationActions = ReturnType<typeof useApplicationActions>;
type ReviewActions = ReturnType<typeof useReviewActions>;
type ReferenceActions = ReturnType<typeof useReferenceActions>;
type DiagnosticsActions = ReturnType<typeof useDiagnosticsActions>;
type DiscardActions = ReturnType<typeof useDiscardActions>;

export type ProjectViewsProps = {
  vaultState: VaultState;
  vaultDir: FileSystemDirectoryAdapter;
  workingDir: FileSystemDirectoryAdapter | null;
  activeBranchId: string;
  /** The one "Show hidden cases" switch, shared with the Explorer. */
  showHiddenCases: boolean;
  onShowHiddenCasesChange: (show: boolean) => void;
  activeTab: ActiveTab;
  managedProject: ManagedProject | null;
  workspace: WorkspaceState | null;
  managedWorkspaceKey: string | null;
  workspaceBudgetAddress: string | undefined;
  /** The open home's folder, for the offline guide notice in Settings. */
  homeRoot?: FileSystemDirectoryAdapter | null;
  draftCache: Map<string, CaptureDraft>;
  homeKey?: string;
  scanResult: ScanResult | null;
  isScanning: boolean;
  isChecking: boolean;
  isCapturing: boolean;
  isVerifyingAll: boolean;
  isCreatingBranch: boolean;
  busy: boolean;
  operation: Operation | null;
  progress: ProgressUpdate | null;
  managedBlockReason: string | undefined;
  missingConnections: string[];
  navigate: (tab: ActiveTab) => void;
  workingFolderResolver: (branchId: string) => () => ReturnType<typeof resolveWorkingFilePath>;
  workingFileResolver: (branchId: string, path: string) => () => ReturnType<typeof resolveWorkingFilePath>;
  handleCancelOperation: () => void;
  handleCaseLifecycle: BranchActions["handleCaseLifecycle"];
  handleReattachWorkingFolder: BranchActions["handleReattachWorkingFolder"];
  handleCreateBranch: BranchActions["handleCreateBranch"];
  handleScanCurrent: CaptureActions["handleScanCurrent"];
  checkFailed: boolean;
  handleCaptureRevision: CaptureActions["handleCaptureRevision"];
  handleApplyAndSave: ApplicationActions["handleApplyAndSave"];
  handleRecoverApplication: ApplicationActions["handleRecoverApplication"];
  handleSaveNow: ApplicationActions["handleSaveNow"];
  handleDontSave: ApplicationActions["handleDontSave"];
  notSavedReasons: ApplicationActions["notSavedReasons"];
  bringBackRequest: ApplicationActions["bringBackRequest"];
  capturePrefill: ApplicationActions["capturePrefill"];
  reviewDiscard: DiscardActions["reviewDiscard"];
  handleDiscard: DiscardActions["handleDiscard"];
  discardBlock: DiscardActions["discardBlock"];
  /** Get this version; undefined outside a managed project. */
  getVersionActions: ReturnType<typeof useGetVersionActions> | undefined;
  handleExportForReview: ReviewActions["handleExportForReview"];
  handleRetrieveReference: ReviewActions["handleRetrieveReference"];
  handleAddReferences: ReferenceActions["handleAddReferences"];
  handleStopApplyingReference: ReferenceActions["handleStopApplyingReference"];
  handleVerifySingleRevisionObjects: DiagnosticsActions["handleVerifySingleRevisionObjects"];
  handleVerifyAllObjects: DiagnosticsActions["handleVerifyAllObjects"];
  handleCopies: DiagnosticsActions["handleCopies"];
  handleResetConnections: DiagnosticsActions["handleResetConnections"];
  /** Built in App: uses App's operation and project setters. */
  onEnableComponentTracking: () => Promise<void>;
  /** Built in App: uses App's operation and project setters; undefined outside a managed project. */
  onPrepareWrite: (() => Promise<void>) | undefined;
};

/**
 * The open project's tabs (Changes per branch, References, History, Diagnostics) under its context header.
 * App renders this inside the project container, which carries the remount key and the hidden flag,
 * so every tab stays mounted while the user switches tabs.
 */
export function ProjectViews({
  vaultState,
  vaultDir,
  workingDir,
  activeBranchId,
  showHiddenCases,
  onShowHiddenCasesChange,
  activeTab,
  managedProject,
  workspace,
  managedWorkspaceKey,
  workspaceBudgetAddress,
  homeRoot,
  draftCache,
  homeKey,
  scanResult,
  isScanning,
  isChecking,
  isCapturing,
  isVerifyingAll,
  isCreatingBranch,
  busy,
  operation,
  progress,
  managedBlockReason,
  missingConnections,
  navigate,
  workingFileResolver,
  workingFolderResolver,
  handleCancelOperation,
  handleCaseLifecycle,
  handleReattachWorkingFolder,
  handleCreateBranch,
  handleScanCurrent,
  checkFailed,
  handleCaptureRevision,
  handleApplyAndSave,
  handleRecoverApplication,
  handleSaveNow,
  handleDontSave,
  notSavedReasons,
  bringBackRequest,
  capturePrefill,
  reviewDiscard,
  handleDiscard,
  discardBlock,
  getVersionActions,
  handleExportForReview,
  handleRetrieveReference,
  handleAddReferences,
  handleStopApplyingReference,
  handleVerifySingleRevisionObjects,
  handleVerifyAllObjects,
  handleCopies,
  handleResetConnections,
  onEnableComponentTracking,
  onPrepareWrite,
}: ProjectViewsProps) {
  const guideProblem = useGuideProblem(workspace?.root, managedProject?.record.containerPath, homeRoot);
  // The Undo link asks for Bring back: show History, where its dialog opens. A
  // request made before this view mounted is not replayed.
  const bringBackNonce = bringBackRequest?.nonce;
  const handledBringBack = useRef(bringBackNonce);
  useEffect(() => {
    if (bringBackNonce === undefined || handledBringBack.current === bringBackNonce) return;
    handledBringBack.current = bringBackNonce;
    if (bringBackRequest?.projectId === vaultState.project.projectId) navigate("history");
  }, [bringBackNonce]);
  // The blocked notice's Create design case. It stays open while the app moves to the new case.
  const [caseSourceId, setCaseSourceId] = useState<string | null>(null);
  const caseSource = vaultState.revisions.find(
    (r) => r.manifest.revisionId === caseSourceId,
  )?.manifest;
  const projectAddress =
    managedProject && workspaceBudgetAddress
      ? joinAddress(workspaceBudgetAddress, managedProject.record.containerPath)
      : undefined;
  const activeScan =
    scanResult?.branchId === activeBranchId ? scanResult : null;
  const unsavedChanges = activeScan?.hasChanges
    ? activeScan.added.length +
      activeScan.modified.length +
      activeScan.deleted.length +
      activeScan.addedDirectories.length +
      activeScan.deletedDirectories.length
    : 0;
  const unfinishedBlock = (branchId: string) =>
    branchApplications(vaultState, branchId).some((op) => !isFinishedOperation(op))
      ? "Finish the earlier change to your files on this case first (see the notice at the top)."
      : undefined;
  const draftKey = (branchId: string) =>
    `${homeKey ?? ""}:${managedWorkspaceKey ?? ""}:${workspace?.identity.workspaceId ?? ""}:${vaultState.project.projectId}:${branchId}`;
  const [discarded, setDiscarded] = useState<Record<string, number>>({});
  const discardController = (branchId: string): DiscardController => ({
    review: reviewDiscard,
    discard: async review => {
      const result = await handleDiscard(review);
      if (!result) return;
      const key = draftKey(branchId);
      const draft = draftCache.get(key);
      // A partial discard leaves the notes for the other changes in place.
      if (draft && !review.discardAll) {
        const fileNotes = { ...draft.fileNotes };
        // The completed plan includes the exact files changed under each selected folder.
        for (const action of result.plan.actions) delete fileNotes[action.path];
        const notePath = draft.notePath && fileNotes[draft.notePath] ? draft.notePath : null;
        draftCache.set(key, { ...draft, fileNotes, notePath });
      } else draftCache.delete(key);
      if (homeKey) storeDraft(key, vaultState, draftCache.get(key));
      setDiscarded(previous => ({ ...previous, [branchId]: (previous[branchId] ?? 0) + 1 }));
      return result;
    },
    progress,
    cancel: handleCancelOperation,
    blockedReason:
      discardBlock ??
      componentWriteBlock(vaultState) ??
      caseWriteBlock(vaultState, branchId) ??
      unfinishedBlock(branchId) ??
      managedBlockReason ??
      (missingConnections.length
        ? `Reconnect ${missingConnections.join(", ")} before discarding.`
        : undefined),
  });
  return (
    <>
      <ProjectContextHeader
        state={vaultState}
        activeBranchId={activeBranchId}
        showWorkingCase={activeTab !== 'references'}
      />
      {caseLifecycle(vaultState, activeBranchId).status === "archived" ? (
        <div className="page hidden-case-notice">
          <Notice type="info">
            This case is hidden, so you can look but not change it. Unhide it in History → Design cases to work on it again.
          </Notice>
        </div>
      ) : null}
      <ApplicationStatus
        key={`${vaultState.project.projectId}:${activeBranchId}`}
        state={vaultState}
        branchId={activeBranchId}
        busy={busy}
        progress={progress}
        onCancel={handleCancelOperation}
        notSavedReasons={notSavedReasons}
        onRecover={handleRecoverApplication}
        onDontSave={handleDontSave}
        onSaveNow={(op) => {
          handleSaveNow(op);
          navigate("changes");
        }}
        onCreateCase={
          managedProject && !managedBlockReason && !missingConnections.length
            ? setCaseSourceId
            : undefined
        }
      />
      {caseSource && managedProject ? (
        <CreateBranchDialog
          source={caseSource}
          sourceBranchName={caseLabel(vaultState, caseSource.branchId)}
          branchNames={vaultState.branches.map((b) => b.name)}
          busy={isCreatingBranch}
          progress={progress}
          onCreate={handleCreateBranch}
          onClose={() => setCaseSourceId(null)}
          onCancel={handleCancelOperation}
          managedDestination={`${managedProject.record.containerPath}/working`}
          projectAddress={projectAddress}
        />
      ) : null}
      {vaultState.branches.map((branch) => (
        <div
          key={branch.branchId}
          hidden={
            activeTab !== "changes" ||
            activeBranchId !== branch.branchId
          }
        >
          <ChangesCaptureView
            key={discarded[branch.branchId] ?? 0}
            vaultState={vaultState}
            draftCache={draftCache}
            draftKey={draftKey(branch.branchId)}
            persistDraft={Boolean(homeKey)}
            activeBranchId={branch.branchId}
            workingFolderName={
              branch.branchId === activeBranchId
                ? (workingDir?.name ?? null)
                : null
            }
            workingAddress={
              branch.branchId === activeBranchId
                ? workingDir?.address
                : undefined
            }
            vaultFolderName={vaultDir.name}
            scanResult={
              scanResult?.branchId === branch.branchId &&
              branch.branchId === activeBranchId
                ? scanResult
                : null
            }
            isScanning={isScanning}
            isChecking={isChecking && branch.branchId === activeBranchId}
            checkFailed={checkFailed && branch.branchId === activeBranchId}
            isCapturing={isCapturing}
            progress={progress}
            statusBanner={null}
            onScan={handleScanCurrent}
            onCapture={(params) =>
              handleCaptureRevision(branch.branchId, params)
            }
            onEnableComponentTracking={onEnableComponentTracking}
            onCancelOperation={handleCancelOperation}
            onReattachWorkingFolder={handleReattachWorkingFolder}
            operationBlockReason={
              componentWriteBlock(vaultState) ??
              referenceWriteBlock(vaultState) ??
              caseWriteBlock(vaultState, branch.branchId) ??
              applicationCaptureBlock(vaultState, branch.branchId) ??
              managedBlockReason ??
              (missingConnections.length
                ? `Reconnect ${missingConnections.join(", ")} before saving, so folder isolation can be verified.`
                : undefined)
            }
            resolveFilePath={(path) =>
              workingFileResolver(branch.branchId, path)()
            }
            resolveFolderPath={() => workingFolderResolver(branch.branchId)()}
            discard={discardController(branch.branchId)}
            prefill={
              capturePrefill &&
              capturePrefill.projectId === vaultState.project.projectId &&
              capturePrefill.branchId === branch.branchId
                ? capturePrefill
                : undefined
            }
          />
        </div>
      ))}
      <div hidden={activeTab !== 'references'}>
        <ReferencesView state={vaultState} busy={busy} progress={progress} onCancel={handleCancelOperation}
          onRetrieve={handleRetrieveReference} onAdd={handleAddReferences} onStopApplying={handleStopApplyingReference}
          addBlockReason={referenceWriteBlock(vaultState) ?? managedBlockReason} />
      </div>
      <div hidden={activeTab !== "history"}>
        <HistoryRecoveryView
          showHiddenCases={showHiddenCases}
          onShowHiddenCasesChange={onShowHiddenCasesChange}
          caseControls={(showHidden) => (
            <DesignCases
              state={vaultState}
              activeBranchId={activeBranchId}
              busy={busy}
              progress={progress}
              showHidden={showHidden}
              onCancel={handleCancelOperation}
              onChange={handleCaseLifecycle}
            />
          )}
          onRetrieveReference={handleRetrieveReference}
          application={{
            applyAndSave: handleApplyAndSave,
            progress,
            cancel: handleCancelOperation,
            unsavedChanges,
            workingAddress: workingDir?.address,
            onSaveFirst: () => navigate("changes"),
            discard: discardController(activeBranchId),
            blockedReason:
              caseWriteBlock(vaultState, activeBranchId) ??
              managedBlockReason ??
              (branchApplications(vaultState, activeBranchId).some(
                (op) => !isFinishedOperation(op),
              )
                ? "Finish the earlier change to your files on this case first (see the notice at the top)."
                : undefined),
          }}
          getVersion={
            getVersionActions
              ? {
                  ...getVersionActions,
                  workingFile: (path) =>
                    scannedWorkingFile(scanResult, activeBranchId, path),
                  blockedReason:
                    caseWriteBlock(vaultState, activeBranchId) ??
                    managedBlockReason ??
                    (branchApplications(vaultState, activeBranchId).some(
                      (op) => !isFinishedOperation(op),
                    )
                      ? "Finish the earlier change to your files on this case first (see the notice at the top)."
                      : undefined),
                }
              : undefined
          }
          bringBackRequest={
            bringBackRequest?.projectId === vaultState.project.projectId
              ? bringBackRequest
              : undefined
          }
          vaultState={vaultState}
          activeBranchId={activeBranchId}
          progress={progress}
          statusBanner={null}
          onExportForReview={handleExportForReview}
          isExporting={operation === 'export'}
          onVerifySingleRevisionObjects={
            handleVerifySingleRevisionObjects
          }
          onCancelOperation={handleCancelOperation}
          onGoToChanges={() => navigate("changes")}
          onPrepareWrite={onPrepareWrite}
          managedDestination={managedProject?.record.containerPath}
          projectAddress={projectAddress}
          operationsBlockedReason={
            managedBlockReason ??
            (managedProject && missingConnections.length
              ? "Reconnect workspace before creating cases."
              : undefined)
          }
          onCreateBranch={handleCreateBranch}
          isCreatingBranch={isCreatingBranch}
        />
      </div>
      <div hidden={activeTab !== "diagnostics"}>
        <DiagnosticsView
          vaultState={vaultState}
          isVerifyingAll={isVerifyingAll}
          onVerifyAllObjects={handleVerifyAllObjects}
          onCopies={handleCopies}
          onResetConnections={handleResetConnections}
          workingFolderName={
            managedProject
              ? (managedProject.workingPaths[activeBranchId] ?? null)
              : (workingDir?.name ?? null)
          }
          vaultFolderName={vaultDir.name}
          onReattachWorkingFolder={handleReattachWorkingFolder}
          missingConnections={missingConnections}
          resolveFolderPath={workingFolderResolver(activeBranchId)}
          guideProblem={guideProblem}
        />
      </div>
    </>
  );
}
