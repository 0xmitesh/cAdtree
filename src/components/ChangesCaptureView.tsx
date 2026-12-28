import { useEffect, useMemo, useState } from "react";
import { File, RefreshCw, Save, StickyNote } from "lucide-react";
import type {
  FileSpecificNote,
  ProgressUpdate,
  RevisionNotes,
  ScanResult,
  VaultState,
} from "../engine/types";
import { formatRevisionNumber } from "../engine/vault-service";
import { formatBytes, formatTimestamp, plural } from "../utils/format";
import { Notice, OperationProgress, StatusBadge } from "./ui";
import { NoteEditor } from "./NoteEditor";
import { CopyPathButton, FilePathActions } from "./FilePathShortcuts";
import type { FilePathLocation, ResolveFilePath } from "../utils/folder-path";
import { createIdentityReview, prepareComponentRecord, type IdentityReview } from '../engine/component-identity';
import { canMatchRename, canTreatAsNew, ComponentIdentityControls, identityReviewStale, MatchRenameDialog, TreatAsNewDialog } from './ComponentIdentityControls';
import { createReferenceReview, prepareReferenceContext, referenceSelectionChanged, type ReferenceReview, type PendingReferenceAttachment } from '../engine/references';
import { RevisionAttachments, type DraftReferenceAttachment } from './RevisionAttachments';
import { DiscardDialog, type DiscardController } from "./DiscardDialog";
import type { DiscardSelection } from "../app/useDiscardActions";
import { caseLabel, caseLifecycle, caseWriteBlock } from "../engine/case-lifecycle";
import { classifyScanCaseChanges } from "../engine/case-paths";
import { unwritablePaths } from "../engine/path-limits";

export interface ChangesCaptureViewProps {
  onEnableComponentTracking?: () => Promise<void>;
  draftCache?: Map<string, CaptureDraft>;
  draftKey?: string;
  vaultState: VaultState;
  activeBranchId: string;
  workingFolderName: string | null;
  /** Full path of the working folder; unknown means path lengths are unchecked. */
  workingAddress?: string;
  vaultFolderName: string;
  scanResult: ScanResult | null;
  isScanning: boolean;
  /** A quiet background check of the files is running (shown as a small line, never blocks anything). */
  isChecking?: boolean;
  /** The last check of the files failed: the result on screen (if any) is not current. */
  checkFailed?: boolean;
  isCapturing: boolean;
  progress: ProgressUpdate | null;
  statusBanner: { type: "success" | "error" | "info"; message: string } | null;
  onScan: () => Promise<void>;
  onCapture: (params: {
    summary: string;
    notes: RevisionNotes;
    fileNotes: FileSpecificNote[];
    reviewedChangesSignature: string;
    identityReview?: IdentityReview;
    referenceReview?: ReferenceReview;
    referenceAttachments?: PendingReferenceAttachment[];
    onReferenceAttachmentsStored?: (review: ReferenceReview) => void;
  }) => Promise<void>;
  onCancelOperation: () => void;
  onReattachWorkingFolder: () => Promise<void>;
  operationBlockReason?: string;
  resolveFilePath?: (path: string) => Promise<FilePathLocation>;
  resolveFolderPath?: ResolveFilePath;
  /** Save now after a Bring back or Copy that wasn't saved: fills the summary and
   * notes once per `key`. */
  prefill?: { summary: string; notes: RevisionNotes; key: string };
  /** Discard all… and Discard per row (keeps a copy in Discarded/). Absent: no Discard controls. */
  discard?: DiscardController;
}
export interface CaptureDraft {
  identityReview?: IdentityReview;
  referenceReview?: ReferenceReview;
  summary: string;
  notes: RevisionNotes;
  fileNotes: Record<string, FileSpecificNote>;
  notePath: string | null;
  attachments?: DraftReferenceAttachment[];
  showAttachments?: boolean;
}
const emptyNotes: RevisionNotes = {
  problem: "",
  modification: "",
  observations: "",
};
export function ChangesCaptureView({
  vaultState,
  activeBranchId,
  workingFolderName,
  workingAddress,
  scanResult: scan,
  isScanning,
  isChecking = false,
  checkFailed = false,
  isCapturing,
  progress,
  onScan,
  onCapture,
  onCancelOperation,
  onReattachWorkingFolder,
  operationBlockReason,
  resolveFilePath,
  resolveFolderPath,
  draftCache,
  draftKey,
  onEnableComponentTracking,
  prefill,
  discard,
}: ChangesCaptureViewProps) {
  const savedDraft = draftKey ? draftCache?.get(draftKey) : undefined;
  const [summary, setSummary] = useState(savedDraft?.summary ?? "");
  const [identityReview, setIdentityReview] = useState<IdentityReview | undefined>(savedDraft?.identityReview);
  const [referenceReview, setReferenceReview] = useState<ReferenceReview | undefined>(savedDraft?.referenceReview);
  const [attachments, setAttachments] = useState<DraftReferenceAttachment[]>(savedDraft?.attachments ?? []);
  const [showAttachments, setShowAttachments] = useState(savedDraft?.showAttachments ?? Boolean(savedDraft?.referenceReview?.explicit.length));
  const effectiveReferences = scan ? referenceReview ?? createReferenceReview(vaultState, scan) : undefined;
  const referenceChanged = Boolean(attachments.length || (scan && referenceSelectionChanged(vaultState, scan, effectiveReferences)));
  const [notes, setNotes] = useState<RevisionNotes>(
    savedDraft?.notes ?? emptyNotes,
  );
  const [fileNotes, setFileNotes] = useState<Record<string, FileSpecificNote>>(
    savedDraft?.fileNotes ?? {},
  );
  const [notePath, setNotePath] = useState<string | null>(
    savedDraft?.notePath ?? null,
  );
  useEffect(() => {
    if (draftKey)
      draftCache?.set(draftKey, {
        summary,
        notes,
        fileNotes,
        notePath,
        identityReview,
        referenceReview,
        attachments,
        showAttachments,
      });
  }, [draftCache, draftKey, summary, notes, fileNotes, notePath, identityReview, referenceReview, attachments, showAttachments]);
  const prefillKey = prefill?.key;
  useEffect(() => {
    if (!prefill) return;
    // Fill only empty fields: the user's own draft is never overwritten.
    setSummary((current) => (current.trim() ? current : prefill.summary));
    setNotes((current) => {
      const next = { ...current };
      for (const key of Object.keys(prefill.notes) as (keyof RevisionNotes)[])
        if (!next[key]?.trim()) next[key] = prefill.notes[key];
      return next;
    });
    // Only a new Save now request fills the form again.
  }, [prefillKey]);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [treatAsNewPath, setTreatAsNewPath] = useState<string | null>(null);
  const [matchPath, setMatchPath] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [discardSelection, setDiscardSelection] = useState<{ selection: DiscardSelection; folder?: boolean } | null>(null);
  const [reviewedSignature, setReviewedSignature] = useState<string | null>(
    null,
  );
  const head = vaultState.revisions.find(
    (r) => r.manifest.revisionId === vaultState.branchHeads[activeBranchId],
  );
  const damaged =
    vaultState.damagedBranchHeads[activeBranchId] ||
    vaultState.competingHeads[activeBranchId]?.length ||
    vaultState.revisions.some(
      (r) =>
        r.manifest.branchId === activeBranchId &&
        r.integrityStatus === "corrupted",
    );
  const busy = isScanning || isCapturing;
  const identityConflict = useMemo(() => {
    if (!scan) return undefined;
    try {
      prepareComponentRecord(vaultState, scan, identityReview);
      return undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [vaultState, scan, identityReview]);
  const referenceConflict = useMemo(() => {
    if (!scan || identityConflict) return undefined;
    try { prepareReferenceContext(vaultState, scan, prepareComponentRecord(vaultState, scan, identityReview)?.files ?? [], effectiveReferences); }
    catch (error) { return error instanceof Error ? error.message : String(error); }
  }, [vaultState, scan, identityReview, identityConflict, effectiveReferences]);
  const renames = identityReview?.changesSignature === scan?.changesSignature ? identityReview?.renames ?? [] : [];
  const classified = useMemo(
    () => (scan ? classifyScanCaseChanges(scan) : null),
    [scan],
  );
  const headLabel = head ? formatRevisionNumber(head.manifest.displayNumber) : "the saved version";
  const matchingSpellingDirs = (classified?.spellingOnlyDirectories ?? []).filter((d) => d.contentsMatch);
  const changedSpellingDirs = (classified?.spellingOnlyDirectories ?? []).filter((d) => !d.contentsMatch);
  const hasSpellingOnly = Boolean(
    classified &&
      (classified.spellingOnlyFiles.length > 0 || matchingSpellingDirs.length > 0),
  );
  const hasChangedSpellingDirs = changedSpellingDirs.length > 0;
  const hasRealChanges = Boolean(
    classified &&
      (classified.added.length > 0 ||
        (scan?.modified.length ?? 0) > 0 ||
        classified.modifiedWithSpelling.length > 0 ||
        classified.deleted.length > 0 ||
        classified.addedDirectories.length > 0 ||
        classified.deletedDirectories.length > 0),
  );
  const addedCount = (classified?.added ?? []).filter((f) => !renames.some((r) => r.to === f.path)).length;
  const deletedCount = (classified?.deleted ?? []).filter((f) => !renames.some((r) => r.from === f.path)).length;
  const modifiedCount = (scan?.modified.length ?? 0) + (classified?.modifiedWithSpelling.length ?? 0);
  const changes = [
    ...(classified?.added ?? []).filter(file => !renames.some(r => r.to === file.path)).map((file) => ({ file, status: "Added", from: '', spellingOnly: false })),
    ...(scan?.modified ?? []).map((m) => ({
      file: m.current,
      status: "Modified",
      from: '',
      spellingOnly: false,
    })),
    ...(classified?.modifiedWithSpelling ?? []).filter(item => !renames.some(r => r.to === item.to)).map((item) => ({
      file: item.file,
      status: "Modified",
      from: item.from,
      spellingOnly: true,
    })),
    ...(classified?.deleted ?? []).filter(file => !renames.some(r => r.from === file.path)).map((file) => ({ file, status: "Deleted", from: '', spellingOnly: false })),
    ...renames.flatMap(rename => {
      const file = scan?.added.find(f => f.path === rename.to);
      return file ? [{ file, status: 'Renamed', from: rename.from, spellingOnly: false }] : [];
    }),
  ].sort((a, b) => a.file.path.localeCompare(b.file.path));
  const rows = [
    ...changes,
    ...(showUnchanged
      ? (scan?.unchanged ?? []).map((file) => ({ file, status: "Unchanged", from: '', spellingOnly: false }))
      : []),
  ];
  const validPaths = new Set([...(scan?.added ?? []).map(f => f.path), ...(scan?.modified ?? []).map(m => m.current.path), ...(scan?.deleted ?? []).map(f => f.path)]);
  const hasDraft =
    referenceChanged || showAttachments ||
    Boolean(identityReview?.replacements.length) ||
    summary ||
    Object.values(notes).some((v) => v) ||
    Object.values(fileNotes).some(
      (n) => n.problem || n.modification || n.observations,
    );
  const staleNotes = Object.values(fileNotes).filter(
    (n) =>
      !validPaths.has(n.path) &&
      (n.problem.trim() || n.modification.trim() || n.observations.trim()),
  );
  // A warning only: a project is never blocked from saving what is already on disk.
  const tooLong = unwritablePaths(
    workingAddress,
    [
      ...(scan?.added ?? []).map((f) => f.path),
      ...(scan?.modified ?? []).map((m) => m.current.path),
    ],
    scan?.addedDirectories,
  );
  const longFolders = tooLong.filter((item) =>
    scan?.addedDirectories.includes(item.path),
  ).length;
  const longNoun =
    longFolders === 0 ? "file" : longFolders === tooLong.length ? "folder" : null;
  // While saving is refused (a hidden case, a damaged history, an unfinished Apply...),
  // the Save version form cannot be edited either.
  const saveBlocked = Boolean(operationBlockReason) || Boolean(damaged);
  const formDisabled = busy || saveBlocked;
  // A hidden case already shows one notice at the top of the project page.
  const hiddenCase = caseLifecycle(vaultState, activeBranchId).status === "archived";
  const showBlockNotice =
    Boolean(operationBlockReason) &&
    !(hiddenCase && operationBlockReason === caseWriteBlock(vaultState, activeBranchId));
  const discardDisabled = busy || !workingFolderName || Boolean(discard?.blockedReason);
  const discardReason = discard?.blockedReason ?? (!workingFolderName ? "Connect the working folder first." : undefined);
  const discardItem = (path: string, renamed = false) =>
    discard
      ? [{
          label: "Discard",
          ariaLabel: `Discard — ${path}`,
          disabled: discardDisabled || renamed,
          title: renamed
            ? "To discard a renamed file, use Discard all or undo the match first."
            : discardDisabled
              ? discardReason
              : undefined,
          onSelect: () => setDiscardSelection({ selection: [path] }),
        }]
      : [];
  const directoryDiscard = (path: string) => (
    <>
      {" "}
      <button
        type="button"
        className="text-button"
        aria-label={`Discard — ${path}/`}
        disabled={discardDisabled}
        title={discardDisabled ? discardReason : `Discards ${path}/ and everything inside it`}
        onClick={() => setDiscardSelection({ selection: [path], folder: true })}
      >
        Discard
      </button>
    </>
  );
  const needsReview =
    reviewedSignature !== null && scan?.changesSignature !== reviewedSignature;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (identityConflict) return;
    if (operationBlockReason) {
      setError(operationBlockReason);
      return;
    }
    if (!scan || !summary.trim()) {
      setError("Say what changed in one line.");
      return;
    }
    if (staleNotes.length) {
      setError("Review notes for paths no longer changed before saving.");
      return;
    }
    if (needsReview) {
      setError(
        "The file set changed. Review the updated list and confirm below.",
      );
      return;
    }
    setReviewedSignature(scan.changesSignature);
    try {
      await onCapture({
        summary: summary.trim(),
        notes,
        fileNotes: Object.values(fileNotes).filter(
          (n) =>
            n.problem.trim() || n.modification.trim() || n.observations.trim(),
        ),
        reviewedChangesSignature: scan.changesSignature,
        identityReview,
        referenceReview: effectiveReferences,
        referenceAttachments: attachments,
        onReferenceAttachmentsStored: review => {
          setReferenceReview(review);
          setAttachments([]);
        },
      });
      setSummary("");
      setNotes(emptyNotes);
      setFileNotes({});
      setNotePath(null);
      setReviewedSignature(null);
      setIdentityReview(undefined);
      setReferenceReview(undefined);
      setAttachments([]);
      setShowAttachments(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="page changes-page">
      <div className="page-heading">
        <div>
          <h1>
            Changes<span className="heading-dot">.</span>
          </h1>
          <p>What changed, and why it matters.</p>
        </div>
        {workingFolderName && resolveFolderPath ? (
          <CopyPathButton
            resolve={resolveFolderPath}
            target="folder"
            label="Copy working folder path"
            className="button secondary"
            disabled={busy}
          />
        ) : null}
      </div>
      <div className="scan-strip">
        <span>
          <strong>{workingFolderName ? caseLabel(vaultState, activeBranchId) : "No working folder connected"}</strong>
          {head
            ? " · Since " + formatRevisionNumber(head.manifest.displayNumber)
            : " · First version"}
        </span>
        <span data-scanned-at={scan?.scannedAt}>
          {scan
            ? "Checked " +
              formatTimestamp(scan.scannedAt) +
              (checkFailed
                ? " · Not up to date"
                : isChecking
                  ? ""
                  : scan.errors.length
                    ? " · Some files could not be read"
                    : " · Up to date")
            : checkFailed || isChecking
              ? null
              : "Not checked yet"}
          {isChecking ? <span className="muted small" data-testid="auto-check"> · Checking files…</span> : null}
          {/* With no folder connected there are no files to check, so a failure is in reading the project. */}
          {checkFailed && !isChecking ? (
            <span className="muted small" data-testid="check-failed">
              {scan ? " · " : ""}{workingFolderName ? "Couldn't check files" : "Couldn't read the project"} ·{" "}
              <button className="text-button" disabled={busy} onClick={onScan}>
                Retry
              </button>
            </span>
          ) : null}
        </span>
      </div>
      {showBlockNotice ? <Notice>{operationBlockReason}</Notice> : null}
      {!workingFolderName ? (
        <Notice>
          Connect a working folder to check for changes and save versions.{" "}
          <button className="text-button" onClick={onReattachWorkingFolder}>
            Connect folder
          </button>
        </Notice>
      ) : null}
      {damaged ? (
        <Notice type="error">
          Saving is blocked because the case history needs attention. Open
          Settings → Troubleshooting.
        </Notice>
      ) : null}
      {scan?.errors.length ? (
        <Notice type="error">
          <strong>Some files could not be read. Saving is blocked.</strong>
          {scan.errors.map((e) => (
            <p key={e.path} className="file-path">
              {e.path === "." ? "Working folder" : e.path}: {e.error}
            </p>
          ))}
          <p>If a file is open in another app, close it there, then try again.</p>
          <button className="text-button" onClick={onScan}>
            Retry scan
          </button>
          {scan.errors.some((e) => e.detail) ? (
            <details className="disclosure technical-details">
              <summary>Technical details</summary>
              {scan.errors.filter((e) => e.detail).map((e) => (
                <p key={e.path} className="file-path">
                  {e.path}: {e.detail}
                </p>
              ))}
            </details>
          ) : null}
        </Notice>
      ) : null}
      {scan?.skippedSystemFiles?.length ? (
        <p className="muted small" data-testid="skipped-system-files">
          Skipped {scan.skippedSystemFiles.length} system or temporary{" "}
          {scan.skippedSystemFiles.length === 1 ? "file" : "files"}:{" "}
          {scan.skippedSystemFiles.slice(0, 3).join(", ")}
          {scan.skippedSystemFiles.length > 3
            ? ` +${scan.skippedSystemFiles.length - 3} more`
            : ""}
        </p>
      ) : null}
      {busy ? (
        <OperationProgress progress={progress} onCancel={onCancelOperation} />
      ) : null}
      {error ? <Notice type="error">{error}</Notice> : null}
      <ComponentIdentityControls state={vaultState} scan={scan} value={identityReview} onChange={setIdentityReview} busy={busy} />
      {!vaultState.components || vaultState.components.status === 'legacy' ? <p className="muted small" data-testid="renames-untracked">Renames aren't tracked for this project.</p> : null}
      {identityConflict ? <Notice type="error">{identityConflict}{vaultState.components?.status === 'unavailable' && vaultState.components.enrollmentIncomplete && onEnableComponentTracking ? <> <button className="button secondary" type="button" disabled={busy} onClick={() => { setError(''); onEnableComponentTracking().catch(e => setError(e instanceof Error ? e.message : String(e))); }}>Retry turning on rename tracking</button></> : null}</Notice> : null}
      {scan && !scan.hasChanges && referenceChanged ? <Notice>This version saves updated references with the current project files.</Notice> : null}
      {referenceConflict ? <Notice type="error">{referenceConflict} <button className="text-button" type="button" disabled={busy} onClick={() => { if (scan && effectiveReferences) setReferenceReview(createReferenceReview(vaultState, scan, effectiveReferences.explicit)); setShowAttachments(true); }}>Review current references</button></Notice> : null}
      {needsReview ? (
        <Notice type="error">
          Your files changed since you reviewed them. Review the
          updated changes, then{" "}
          <button
            className="text-button"
            onClick={() => {
              setReviewedSignature(scan?.changesSignature ?? null);
              setError("");
            }}
          >
            confirm this file set
          </button>
          .
        </Notice>
      ) : null}
      {scan && !scan.hasChanges && !scan.errors.length && !referenceChanged ? (
        <div className="calm-state">
          <span className="calm-check">✓</span>
          <div>
            <h2>
              {head
                ? `No changes since ${formatRevisionNumber(head.manifest.displayNumber)}`
                : "Ready for your first version"}
            </h2>
            <p>
              {head
                ? "Your working folder matches the saved project state."
                : `Put your design files in ${workingFolderName ? `${caseLabel(vaultState, activeBranchId)}'s working folder` : "your working folder"}. cAdtree checks it when you come back to this tab or window, so you can save V1 here.`}
              {hasDraft ? " Your draft is kept below." : ""}
            </p>
          </div>
        </div>
      ) : null}
      <div className={scan || hasDraft ? "changes-layout" : ""}>
        <section className="changes-files panel">
          <div className="panel-heading">
            <h2>
              {scan
                ? `${changes.length} changed file${changes.length === 1 ? "" : "s"}${
                    hasSpellingOnly
                      ? ` · ${plural(
                          (classified?.spellingOnlyFiles.length ?? 0) +
                            matchingSpellingDirs.length,
                          "spelling difference",
                          "spelling differences",
                        )}`
                      : ""
                  }`
                : "Ready when you are"}
            </h2>
            {hasRealChanges && discard ? (
              <button
                type="button"
                className="button secondary discard-all"
                disabled={discardDisabled}
                title={discardDisabled ? discardReason : undefined}
                onClick={() => setDiscardSelection({ selection: "all" })}
              >
                Discard all…
              </button>
            ) : null}
            {scan ? (
              <div className="change-counts">
                <StatusBadge status={`Added ${addedCount}`} />
                <StatusBadge status={`Modified ${modifiedCount}`} />
                <StatusBadge status={`Deleted ${deletedCount}`} />
                {renames.length ? <StatusBadge status={`Renamed ${renames.length}`} /> : null}
              </div>
            ) : null}
          </div>
          {!scan ? (
            <div className="empty-state compact">
              <RefreshCw size={25} />
              <p>
                Save and close your files in the app you use. cAdtree checks
                your working folder when you come back to this tab or window.
              </p>
            </div>
          ) : (
            <>
              {hasSpellingOnly && classified ? (
                <Notice>
                  <div className="spelling-only-changes" data-testid="spelling-only-changes">
                    <strong>Only capital letters differ (contents match {headLabel})</strong>
                    <p className="small">
                      cAdtree keeps the name on disk. To match {headLabel}, rename it in your file
                      manager. To keep this spelling, save a version.
                    </p>
                    <ul className="application-actions">
                      {matchingSpellingDirs.map((dir) => (
                        <li key={`dir:${dir.to}`} className="small">
                          <span className="file-path">{dir.to}/</span>{" "}
                          <span className="muted">
                            (saved as <span className="file-path">{dir.from}/</span>)
                          </span>
                        </li>
                      ))}
                      {classified.spellingOnlyFiles.map((item) => (
                        <li key={`file:${item.to}`} className="small">
                          <span className="file-path">{item.to}</span>{" "}
                          <span className="muted">
                            (saved as <span className="file-path">{item.from}</span>)
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Notice>
              ) : null}
              {hasChangedSpellingDirs ? (
                <Notice>
                  <div className="spelling-only-changes" data-testid="changed-spelling-folders">
                    <strong>Folder spelling differs</strong>
                    <p className="small">
                      {(() => {
                        const anyFiles = changedSpellingDirs.some((d) => d.hasFileChanges);
                        const anyFolders = changedSpellingDirs.some((d) => d.hasFolderChanges);
                        const anyUnread = changedSpellingDirs.some((d) => d.hasUnreadable);
                        if (anyFiles && !anyFolders && !anyUnread)
                          return "cAdtree keeps the folder name on disk. Some files inside these folders also changed.";
                        if (!anyFiles && anyFolders && !anyUnread)
                          return "cAdtree keeps the folder name on disk. Subfolders were added or removed inside these folders.";
                        if (!anyFiles && !anyFolders && anyUnread)
                          return "cAdtree keeps the folder name on disk. Something inside these folders could not be read.";
                        return "cAdtree keeps the folder name on disk. Files, subfolders, or unreadable entries sit inside these folders.";
                      })()}
                    </p>
                    <ul className="application-actions">
                      {changedSpellingDirs.map((dir) => {
                        const reasons: string[] = [];
                        if (dir.hasFileChanges) reasons.push("files changed inside");
                        if (dir.hasFolderChanges) reasons.push("subfolders added or removed inside");
                        if (dir.hasUnreadable) reasons.push("could not be read inside");
                        return (
                          <li key={`cdir:${dir.to}`} className="small">
                            <span className="file-path">{dir.to}/</span>{" "}
                            <span className="muted">
                              (saved as <span className="file-path">{dir.from}/</span>
                              {reasons.length ? ` · ${reasons.join(", ")}` : ""})
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </Notice>
              ) : null}
              <div className="change-table">
                {rows.map(({ file, status, from, spellingOnly }) => (
                  <div className="change-row" key={file.path}>
                    <File size={18} />
                    <div className="change-path">
                      <strong className="file-path">{file.path}</strong>
                      {from ? (
                        <span className="file-path">
                          {spellingOnly
                            ? `Saved as ${from} (only capital letters differ)`
                            : `Previously ${from}`}
                        </span>
                      ) : null}
                      <span>
                        <StatusBadge status={status} /> {formatBytes(file.size)}
                      </span>
                    </div>
                    <div className="change-file-actions">
                      <FilePathActions
                        filePath={file.path}
                        resolve={resolveFilePath ? () => resolveFilePath(file.path) : undefined}
                        extraItems={[
                          ...(status === "Added" || status === "Modified" || status === "Deleted"
                            ? discardItem(file.path)
                            : status === "Renamed"
                              ? discardItem(file.path, true)
                              : []),
                          ...((status === "Modified" || status === "Unchanged") && canTreatAsNew(vaultState, scan) && !identityReview?.replacements.includes(file.path)
                            ? [{
                                label: "Treat as a new file",
                                ariaLabel: `Treat as a new file — ${file.path}`,
                                disabled: busy || identityReviewStale(vaultState, scan, identityReview),
                                onSelect: () => setTreatAsNewPath(file.path),
                              }]
                            : []),
                          ...(status === "Deleted" && canMatchRename(vaultState, scan, identityReview, file.path)
                            ? [{
                                label: "Match to a new file…",
                                ariaLabel: `Match to a new file — ${file.path}`,
                                disabled: busy,
                                onSelect: () => setMatchPath(file.path),
                              }]
                            : []),
                        ]}
                      />
                      {status !== "Unchanged" ? (
                        <button
                          className="text-button note-action"
                          aria-label={`Add note for ${file.path}`}
                          disabled={formDisabled}
                          onClick={() => {
                            setNotePath(file.path);
                            setFileNotes((prev) => ({
                              ...prev,
                              [file.path]: prev[file.path] ?? {
                                ...emptyNotes,
                                path: file.path,
                              },
                            }));
                          }}
                        >
                          <StickyNote size={15} />
                          {fileNotes[file.path] &&
                          [
                            fileNotes[file.path].problem,
                            fileNotes[file.path].modification,
                            fileNotes[file.path].observations,
                          ].some((v) => v.trim())
                            ? "Edit note"
                            : "Add note"}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              {scan.unchanged.length ? (
                <button
                  className="text-button unchanged-toggle"
                  aria-expanded={showUnchanged}
                  onClick={() => setShowUnchanged((v) => !v)}
                >
                  {showUnchanged ? "Hide" : "Show"}{" "}
                  {plural(scan.unchanged.length, "unchanged file")}
                </button>
              ) : null}
              {(classified?.addedDirectories.length ?? 0) + (classified?.deletedDirectories.length ?? 0) >
              0 ? (
                <details className="disclosure">
                  <summary>
                    Folder changes (
                    {(classified?.addedDirectories.length ?? 0) +
                      (classified?.deletedDirectories.length ?? 0)}
                    )
                  </summary>
                  {(classified?.addedDirectories ?? []).map((p) => (
                    <p key={"a" + p}>
                      Added · {p}/{discard ? directoryDiscard(p) : null}
                    </p>
                  ))}
                  {(classified?.deletedDirectories ?? []).map((p) => (
                    <p key={"d" + p}>
                      Deleted · {p}/{discard ? directoryDiscard(p) : null}
                    </p>
                  ))}
                </details>
              ) : null}
            </>
          )}
        </section>
        {scan || hasDraft ? (
          <form className="capture-form panel" onSubmit={submit}>
            <div className="panel-heading">
              <h2>Save version</h2>
              <Save size={17} />
            </div>
            <div className="form-body">
              <p className="muted small">
                Saves the complete project state, with your notes and reference files.
              </p>
              <label className="field">
                <span>
                  What changed <span className="required">*</span>
                </span>
                <input
                  required
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  disabled={formDisabled}
                  placeholder="e.g. Refine housing clearance"
                />
              </label>
              <NoteEditor
                label={null}
                value={notes}
                onChange={setNotes}
                disabled={formDisabled}
                scope="Overall"
              />
              <button className="text-button" type="button" disabled={formDisabled} aria-expanded={showAttachments} onClick={() => { setShowAttachments(value => !value); if (!referenceReview && effectiveReferences) setReferenceReview(effectiveReferences); }}>
                {showAttachments ? '− Hide reference files' : '+ Attach reference files'}{attachments.length ? ` (${attachments.length})` : ''}
              </button>
              {showAttachments && scan && effectiveReferences ? <RevisionAttachments state={vaultState} scan={scan} identityReview={identityReview} review={effectiveReferences} onReview={setReferenceReview} attachments={attachments} onAttachments={setAttachments} busy={busy} needsAttention={Boolean(referenceConflict)} /> : null}
              {Object.keys(fileNotes).length ? (
                <div className="draft-file-notes">
                  <h3>File notes</h3>
                  {Object.keys(fileNotes).map((path) => (
                    <button
                      type="button"
                      className={
                        notePath === path ? "draft-note active" : "draft-note"
                      }
                      key={path}
                      onClick={() => setNotePath(path)}
                    >
                      <StickyNote size={14} />
                      <span className="file-path">{path}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {notePath && fileNotes[notePath] ? (
                <div className="file-note-editor">
                  <div className="section-heading">
                    <h3>Note applies to</h3>
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => setNotePath(null)}
                    >
                      Close
                    </button>
                  </div>
                  <strong className="file-path">{notePath}</strong>
                  <NoteEditor
                    key={notePath}
                    label="Note"
                    value={fileNotes[notePath]}
                    onChange={(n) =>
                      setFileNotes((prev) => ({
                        ...prev,
                        [notePath]: { ...n, path: notePath },
                      }))
                    }
                    scope={notePath}
                    disabled={formDisabled}
                  />
                  <button
                    className="text-button danger"
                    type="button"
                    onClick={() => {
                      setFileNotes((prev) => {
                        const next = { ...prev };
                        delete next[notePath];
                        return next;
                      });
                      setNotePath(null);
                    }}
                  >
                    Remove this draft note
                  </button>
                </div>
              ) : null}
              {staleNotes.length ? (
                <Notice type="error">
                  Draft notes refer to paths no longer in the changed file set.
                  Remove or revise these notes before saving.{" "}
                  {staleNotes.map((n) => (
                    <p className="file-path" key={n.path}>
                      {n.path}
                    </p>
                  ))}
                </Notice>
              ) : null}
              {tooLong.length ? (
                <Notice>
                  {tooLong.length === 1
                    ? `1 ${longNoun} has a path`
                    : `${tooLong.length} ${longNoun ? `${longNoun}s` : "files and folders"} have paths`}{" "}
                  too long for cAdtree to write back on this computer.
                  {tooLong.slice(0, 3).map((f) => (
                    <p className="file-path" key={f.path}>
                      {f.path} ({f.length} characters, at most {f.max})
                    </p>
                  ))}
                  <p>
                    You can still save. Bring back, Copy files, Discard and Get
                    this version will refuse to write{" "}
                    {tooLong.length === 1 ? "it" : "them"} here. Moving your
                    cAdtree home closer to the drive shortens every path.
                  </p>
                </Notice>
              ) : null}
              <p className="save-reminder">
                Save and close your files in the app you use before saving a
                version. cAdtree checks them once more as it saves.
              </p>
              <button
                className="button primary save-button"
                disabled={
                  busy ||
                  !scan || Boolean(scan.errors.length) ||
                  (!scan.hasChanges && !identityReview?.replacements.length && !referenceChanged) ||
                  Boolean(damaged) ||
                  Boolean(operationBlockReason) ||
                  Boolean(identityConflict) ||
                  Boolean(referenceConflict) ||
                  needsReview ||
                  Boolean(staleNotes.length)
                }
              >
                <Save size={16} />
                {isCapturing ? "Saving version…" : "Save version"}
              </button>
            </div>
          </form>
        ) : null}
      </div>
      {discardSelection && discard ? (
        <DiscardDialog
          branchId={activeBranchId}
          selection={discardSelection.selection}
          folder={discardSelection.folder}
          caseName={caseLabel(vaultState, activeBranchId)}
          controller={discard}
          onClose={() => setDiscardSelection(null)}
        />
      ) : null}
      {matchPath && scan ? (
        <MatchRenameDialog
          from={matchPath}
          scan={scan}
          value={identityReview}
          busy={busy}
          onCancel={() => setMatchPath(null)}
          onConfirm={(to) => {
            try {
              setIdentityReview(createIdentityReview(vaultState, scan, [...(identityReview?.renames ?? []), { from: matchPath, to }], identityReview?.replacements ?? []));
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            }
            setMatchPath(null);
          }}
        />
      ) : null}
      {treatAsNewPath && scan ? (
        <TreatAsNewDialog
          path={treatAsNewPath}
          busy={busy}
          onCancel={() => setTreatAsNewPath(null)}
          onConfirm={() => {
            try {
              setIdentityReview(createIdentityReview(vaultState, scan, identityReview?.renames ?? [], [...(identityReview?.replacements ?? []), treatAsNewPath]));
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            }
            setTreatAsNewPath(null);
          }}
        />
      ) : null}
    </div>
  );
}
