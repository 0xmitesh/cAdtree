import { useEffect, useId, useRef, type ReactNode } from "react";
import { AlertCircle, Check, X } from "lucide-react";
import type {
  ProgressUpdate,
  RevisionNotes,
  VaultState,
} from "../engine/types";
import { formatBytes, listNames } from "../utils/format";
import { formatRevisionNumber } from "../engine/vault-service";

export function Modal({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef(document.activeElement as HTMLElement | null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener.current?.isConnected) opener.current.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="modal"
    >
      <div className="modal-heading">
        <h2 id={id}>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
/** Plain text that may contain line breaks (for example a measured path on its own line). */
export function MessageLines({ text }: { text: string }) {
  const lines = text.split("\n");
  if (lines.length === 1) return <>{text}</>;
  return (
    <>
      {lines.map((line, index) => (
        <span key={index} style={{ display: "block" }}>
          {line}
        </span>
      ))}
    </>
  );
}

export function Notice({
  type = "info",
  children,
  onDismiss,
}: {
  type?: "info" | "error" | "success";
  children: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      className={`notice ${type}`}
      role={type === "error" ? "alert" : "status"}
    >
      {type === "success" ? <Check size={17} /> : <AlertCircle size={17} />}
      <div>{children}</div>
      {onDismiss ? (
        <button
          type="button"
          className="icon-button"
          aria-label="Dismiss message"
          onClick={onDismiss}
        >
          <X size={16} />
        </button>
      ) : null}
    </div>
  );
}
export function OperationProgress({
  progress,
  onCancel,
}: {
  progress: ProgressUpdate | null;
  onCancel: () => void;
}) {
  if (!progress) return null;
  const counting = progress.totalFiles > 0 || progress.totalBytes > 0;
  return (
    <div className="operation" role="status">
      <div>
        <strong>{progress.message}</strong>
        {counting ? (
          <p>
            {progress.processedFiles} / {progress.totalFiles} files ·{" "}
            {formatBytes(progress.processedBytes)} /{" "}
            {formatBytes(progress.totalBytes)}
          </p>
        ) : null}
        {/* Nothing counted yet (for example, waiting for another task): an indeterminate bar, no "0 / 0". */}
        <progress
          max={Math.max(1, progress.totalFiles)}
          value={counting ? progress.processedFiles : undefined}
        />
      </div>
      <button className="button secondary" onClick={onCancel}>
        Cancel operation
      </button>
    </div>
  );
}
export function NotesText({ notes, file }: { notes: RevisionNotes; file?: boolean }) {
  return (
    <dl className="notes-text">
      {(["problem", "modification", "observations"] as const)
        .filter((k) => notes[k]?.trim())
        .map((k) => (
          <div key={k}>
            <dt>
              {
                {
                  problem: "Why",
                  modification: file ? "Note" : "Description",
                  observations: "What you noticed",
                }[k]
              }
            </dt>
            <dd>{notes[k]}</dd>
          </div>
        ))}
    </dl>
  );
}
export function IntegrityNotice({ state }: { state: VaultState }) {
  const damagedVersions = state.revisions.filter(
    (r) => r.integrityStatus === "corrupted",
  ).length;
  const damaged = damagedVersions + state.corruptedRecords.length;
  const badFiles = state.revisions
    .filter((r) => r.damagedFiles)
    .map((r) => formatRevisionNumber(r.manifest.displayNumber));
  const conflicts = Object.values(state.competingHeads).some(
    (h) => h.length > 0,
  );
  const blocked = Object.keys(state.damagedBranchHeads).length > 0;
  if (!damaged && !conflicts && !blocked && !badFiles.length) return null;
  const savingBlocked = damagedVersions > 0 || conflicts || blocked;
  return (
    <Notice type="error">
      <strong>History needs attention.</strong>{" "}
      {damaged > 0 ? `${damaged} damaged record(s). ` : ""}
      {badFiles.length
        ? `Saved files in ${listNames(badFiles)} are damaged or missing. `
        : ""}
      {conflicts ? "A case has two latest versions. " : ""}
      {blocked ? "A case's starting version is damaged. " : ""}Check Settings →
      Troubleshooting.{" "}
      {savingBlocked
        ? "Saving stays blocked on the affected case until this is fixed."
        : badFiles.length
          ? "You can keep saving. A save that needs a damaged stored file stops with an error."
          : ""}
    </Notice>
  );
}
export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`status-badge ${status.toLowerCase().split(" ")[0]}`}>
      {status}
    </span>
  );
}
