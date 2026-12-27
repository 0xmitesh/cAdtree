import { useState } from "react";
import type { VaultState, ProgressUpdate } from "../engine/types";
import { getBranchBaseline } from "../engine/branch-state";
import {
  branchApplications,
  changedActions,
  type ApplicationOperation,
} from "../engine/application-records";
import { formatRevisionNumber } from "../engine/vault-service";
import { applySaveSummary, stagedPath } from "../engine/application-service";
import { caseLabel } from "../engine/case-lifecycle";
import { Modal, Notice, OperationProgress } from "./ui";

export function ApplicationStatus({
  state,
  branchId,
  busy,
  progress,
  notSavedReasons = {},
  onCancel,
  onRecover,
  onSaveNow,
  onDontSave,
  onCreateCase,
}: {
  state: VaultState;
  branchId: string;
  busy: boolean;
  progress: ProgressUpdate | null;
  /** Why the automatic save failed, per operation, when known in this session. */
  notSavedReasons?: Record<string, string>;
  onCancel: () => void;
  onRecover: (id: string) => Promise<void>;
  /** Opens the normal Save with the summary and Why prefilled. */
  onSaveNow: (op: ApplicationOperation) => void;
  /** Stops waiting to save a written Bring back or Copy (engine `abandonApplication`);
   * the working files stay as they are. */
  onDontSave: (id: string) => Promise<void>;
  /** Opens Create design case from that version: a way to keep working while this
   * case is blocked. Absent when a case can't be created here. */
  onCreateCase?: (revisionId: string) => void;
}) {
  const [confirmation, setConfirmation] = useState<{
    op: ApplicationOperation;
    kind: "undo" | "dont-save";
  } | null>(null);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);
  const pending = branchApplications(state, branchId).filter((op) =>
    ["applied", "unresolved", "unavailable"].includes(op.status),
  );
  const what = (op: ApplicationOperation) =>
    op.record?.plan.mode === "revert"
      ? "Bring back"
      : op.record?.plan.mode === "discard"
        ? "Discard"
        : op.record?.plan.mode === "restore-file"
          ? "Get this version"
          : "Copy";
  // The version a new case can start from; none when this case's history is damaged.
  let lastSaved: { revisionId: string; displayNumber: number } | null = null;
  try {
    lastSaved = getBranchBaseline(state, branchId);
  } catch {
    lastSaved = null;
  }
  const confirm = async () => {
    if (!confirmation || busy) return;
    setError("");
    try {
      await (confirmation.kind === "undo"
        ? onRecover(confirmation.op.operationId)
        : onDontSave(confirmation.op.operationId));
      setConfirmation(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <>
      {pending.map((op) => {
        const reason = notSavedReasons[op.operationId];
        // "*" blocks every case, a new one included, so it offers nothing.
        const wayOut =
          op.status !== "applied" && op.destinationBranchId !== "*" && onCreateCase
            ? lastSaved
            : null;
        return (
          <section
            className="application-status"
            key={op.operationId}
            aria-label="Unfinished change to your files"
          >
            <Notice type={op.status === "applied" ? "info" : "error"}>
              <strong>
                {op.status === "applied"
                  ? `${op.record ? applySaveSummary(state, op.record) : "Files were copied"}, but it wasn't saved${reason ? `: ${reason}` : ""}. Your working files are fine.`
                  : op.status === "unresolved"
                    ? `${op.emptyEvents ? `cAdtree can't tell whether a ${what(op)} finished` : `A ${what(op)} was interrupted`}. Saving and any other change to your files are blocked until you put the files back as they were.`
                    : "cAdtree can't read the saved details of a change to your files. Saving and any other change to your files are blocked."}
              </strong>
              {op.status === "applied" ? null : (
                <p>
                  {op.status === "unresolved"
                    ? "Putting the files back as they were restores them from the copies cAdtree kept. Files you edited since then are left as they are for you to check. Don't delete its saved details file."
                    : "Look at the details below; the saved details file is kept on disk. Don't delete it."}
                </p>
              )}
              {op.error ? <p>{op.error}</p> : null}
              {wayOut ? (
                <p>
                  To keep working now, create a design case from{" "}
                  {formatRevisionNumber(wayOut.displayNumber)}, the last saved
                  version. It gets its own folder. This case and its files stay
                  as they are.
                </p>
              ) : null}
              {op.status === "applied" ? null : (
                <details className="disclosure">
                  <summary>Details</summary>
                  <p className="file-path">Saved details file: vault/{op.relativePath}</p>
                  {op.record ? (
                    <>
                      {op.record.plan.reason ? <p>{op.record.plan.reason}</p> : null}
                      <p>Operation: {op.operationId}</p>
                      <ul className="application-actions">
                        {changedActions(op.record).map((a, index) => (
                          <li key={a.path}>
                            <strong className="file-path">{a.path}</strong> ·{" "}
                            {a.operation}
                            <p className="small file-path">
                              Before: {a.before?.sha256 ?? "absent"} · Applied:{" "}
                              {a.after?.sha256 ?? "absent"}
                            </p>
                            {a.before ? (
                              <p className="small file-path">
                                {op.record?.beforeObjects?.[index] ? "Saved earlier file" : "Earlier copy (once staged)"}: vault/{stagedPath(op, "before", index, a.before).join("/")}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      <p className="small">
                        Copies of files that are left as they are, when
                        readable, and of empty files that are removed, are kept
                        under this saved details file's unexpected/&lt;recovery
                        ID&gt;/ folder with the same number. If cAdtree lists
                        files it cannot put back, move them out of the case's
                        folder and try again.
                      </p>
                    </>
                  ) : null}
                </details>
              )}
              <div className="application-status-actions">
                {op.status === "applied" ? (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => onSaveNow(op)}
                  >
                    Save now
                  </button>
                ) : null}
                {op.status === "applied" ? (
                  <details className="disclosure">
                    <summary>Details</summary>
                    <p className="small">
                      If you don't want to save this {what(op)} (for example,
                      you already put the files back), choose Don't save it.
                    </p>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => {
                        setConfirmation({ op, kind: "dont-save" });
                        setError("");
                      }}
                    >
                      Don't save it
                    </button>
                  </details>
                ) : null}
                {op.status === "unresolved" ? (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => {
                      setConfirmation({ op, kind: "undo" });
                      setError("");
                      setClosed(false);
                    }}
                  >
                    Put files back as they were
                  </button>
                ) : null}
                {wayOut ? (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => onCreateCase!(wayOut.revisionId)}
                  >
                    Create design case
                  </button>
                ) : null}
              </div>
            </Notice>
          </section>
        );
      })}
      {confirmation?.kind === "dont-save" ? (
        <Modal
          title={`Don't save this ${what(confirmation.op)}`}
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          {error ? <Notice type="error">{error}</Notice> : null}
          <p>
            Your working files stay as they are; cAdtree just stops waiting to
            save this {what(confirmation.op)}. Any changes show as unsaved
            changes, and you can save them yourself.
          </p>
          <div className="modal-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void confirm()}
            >
              Don't save it
            </button>
          </div>
        </Modal>
      ) : confirmation ? (
        <Modal
          title="Put files back as they were"
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          {error ? <Notice type="error">{error}</Notice> : null}
          <p>
            {confirmation.op.emptyEvents
              ? `One of cAdtree's records about this ${what(confirmation.op)} is incomplete, so cAdtree cannot tell how far it got; it may have finished. Putting the files back returns them to how they were before it.`
              : `The ${what(confirmation.op)} was interrupted part way.`}{" "}
            Save and close these files in the app you use first.
          </p>
          <p>
            A file is put back when it is missing or still holds what the{" "}
            {what(confirmation.op)} wrote, so a file it added is removed.{" "}
            {confirmation.op.emptyEvents
              ? null
              : `An empty file where it was adding one is removed after a copy is kept, and an empty file left by an earlier try at putting back is filled again. `}
            Any other change is left as it is and, when readable, a copy is kept.
            Folders it added are removed only if empty. Other files and folders
            are not touched.
          </p>
          <OperationProgress progress={progress} onCancel={onCancel} />
          <label className="file-choice">
            <input
              type="checkbox"
              checked={closed}
              disabled={busy}
              onChange={(e) => setClosed(e.target.checked)}
            />
            I have saved and closed these files in the app I use.
          </label>
          <div className="modal-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={busy || !closed}
              onClick={() => void confirm()}
            >
              Put files back as they were
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
function capturedOperations(state: VaultState, revisionId: string) {
  return (state.applicationOperations ?? []).filter(
    (op) =>
      op.status === "captured" &&
      op.capturedRevisionId === revisionId &&
      op.record,
  );
}
function sourceNumber(state: VaultState, sourceRevisionId: string) {
  const source = state.revisions.find(
    (r) => r.manifest.revisionId === sourceRevisionId,
  );
  return source
    ? formatRevisionNumber(source.manifest.displayNumber)
    : sourceRevisionId;
}
const REASON_INLINE_MAX = 60;
/** One plain line saying where a revision's files were copied from. */
export function AppliedFrom({
  state,
  revisionId,
  title,
}: {
  state: VaultState;
  revisionId: string;
  /** The version's title shown just above; a line that only repeats it is left out. */
  title?: string;
}) {
  return (
    <>
      {capturedOperations(state, revisionId).map((op) => {
        const record = op.record!;
        const number = sourceNumber(state, record.plan.sourceRevisionId);
        const line =
          record.plan.mode === "revert"
            ? `Brought back ${number}`
            : `Copied from ${number} on ${caseLabel(state, record.sourceBranchId)}`;
        const repeatsTitle = line === title?.trim();
        if (repeatsTitle && !record.plan.reason) return null;
        return (
          <p className="applied-from" key={op.operationId}>
            {repeatsTitle ? null : line}
            {!record.plan.reason ? null : record.plan.reason.length <= REASON_INLINE_MAX ? (
              repeatsTitle ? record.plan.reason : <> — {record.plan.reason}</>
            ) : (
              <span className="applied-from-reason muted small">
                {record.plan.reason}
              </span>
            )}
          </p>
        );
      })}
    </>
  );
}
/** The reason, file decisions, bytes and record identities behind that line.
 * Shown inside the revision's Troubleshooting disclosure. */
export function AppliedFromDetails({
  state,
  revisionId,
}: {
  state: VaultState;
  revisionId: string;
}) {
  const operations = capturedOperations(state, revisionId);
  if (!operations.length) return null;
  return (
    <>
      <h3>
        {operations.every((op) => op.record!.plan.mode === "revert")
          ? "Brought back files"
          : operations.every((op) => op.record!.plan.mode !== "revert")
            ? "Copied files"
            : "Changed files"}
      </h3>
      {operations.map((op) => {
        const record = op.record!;
        const reverted = record.plan.mode === "revert";
        const capture = op.events.find(
          (e) => e.kind === "capture" && e.revisionId === revisionId,
        )!;
        return (
          <div className="applied-from-details" key={op.operationId}>
            <p>
              <strong>
                {reverted ? "Brought back" : "Copied from"}{" "}
                {sourceNumber(state, record.plan.sourceRevisionId)}
              </strong>
              {reverted ? null : <> · {caseLabel(state, record.sourceBranchId)}</>}
            </p>
            <p className="small">
              {reverted
                ? "Files were brought back from the earlier version before this normal version was saved."
                : "The selected files were copied in before this version was saved."} Check in the app you use that the files still open and rebuild
              as you expect.
            </p>
            <ul className="application-actions">
              {record.plan.actions.map((action) => {
                const final = capture.finalFiles!.find(
                  (f) => f.path === action.path,
                )!.file;
                const adjusted =
                  (action.after?.sha256 ?? null) !== (final?.sha256 ?? null);
                return (
                  <li key={action.path}>
                    <strong className="file-path">{action.path}</strong> ·{" "}
                    {
                      {
                        add: "Added Source file",
                        replace: "Replaced with Source file",
                        delete: "Deleted destination file",
                        keep: "Kept Destination",
                        unresolved: "Unresolved",
                      }[action.operation]
                    }
                    <p>
                      {adjusted
                        ? "Changed again after copying, before saving"
                        : "Saved files match what you chose"}
                    </p>
                    <details className="comparison-hash">
                      <summary>Before, copied and saved file contents</summary>
                      <p className="small file-path">
                        Before: {action.before?.sha256 ?? "absent"}
                        <br />
                        Originally applied: {action.after?.sha256 ?? "absent"}
                        <br />
                        Final saved: {final?.sha256 ?? "absent"}
                      </p>
                    </details>
                  </li>
                );
              })}
            </ul>
            <details className="comparison-hash">
              <summary>Technical details</summary>
              <p className="small file-path">
                Operation: {op.operationId}
                {reverted ? null : <> · Base: {record.plan.baseRevisionId}</>}{" "}
                · Version it was applied to: {record.plan.destinationRevisionId}
              </p>
              {reverted ? null : (
                <p className="small">
                  Copying selected files does not copy everything from the other case.
                </p>
              )}
            </details>
          </div>
        );
      })}
    </>
  );
}
