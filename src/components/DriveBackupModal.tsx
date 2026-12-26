import { useId } from "react";
import { Cloud, FolderOpen, RefreshCw } from "lucide-react";
import type { DriveBackupTab } from "../app/useDriveBackup";
import {
  type BackupProgress,
  type DriveBackupSummary,
  type HomeBackupPlan,
  type HomeBackupResult,
  type LeftOutEntry,
  type NoProjectToBackUpError,
  leftOutLabel,
  leftOutSentence,
  projectsReadyToBackUp,
} from "../backup/drive-backup-service";
import type { DriveAuthState } from "../backup/google-drive-auth";
import type { RealFileSystemAdapter } from "../engine/fs-adapter";
import type { HomeState } from "../engine/home-service";
import { BLOCK_PATH_CHARS, homeSetupWorstCase } from "../engine/path-budget";
import { formatBytes, plural } from "../utils/format";
import { normalizeFolderPath } from "../utils/folder-path";
import { shortHomeExample } from "../utils/path-budget-message";
import { MessageLines, Modal, Notice } from "./ui";
import { useFolderNameCheck } from "./folder-name-check";

export interface DriveBackupModalProps {
  home: HomeState | null;
  driveAuthState: DriveAuthState;
  activeTab: DriveBackupTab;
  connecting: boolean;
  busy: boolean;
  progress: BackupProgress | null;
  error: string | null;
  tokenExpired: boolean;
  plan: HomeBackupPlan | null;
  backupResult: HomeBackupResult | null;
  noProjects: NoProjectToBackUpError | null;
  onBackUpWithoutProjects: () => void;
  onCancelWithoutProjects: () => void;
  backups: DriveBackupSummary[] | null;
  selectedBackupId: string | null;
  onSelectBackup: (folderId: string) => void;
  restoreFolder: RealFileSystemAdapter | null;
  restoreAddress: string;
  onRestoreAddressChange: (value: string) => void;
  onSwitchTab: (tab: DriveBackupTab) => void;
  onConnectDrive: () => void;
  onDisconnectDrive: () => void;
  onRefreshPlan: () => void;
  onStartBackup: () => void;
  onRefreshBackups: () => void;
  onPickRestoreFolder: () => void;
  onStartRestore: () => void;
  onCancelOperation: () => void;
  onClose: () => void;
}

function backupListNote(b: DriveBackupSummary): string {
  const notes: string[] = [];
  if (b.unfinished) notes.push("last backup did not finish");
  if (b.nothingToRestore) notes.push("nothing to restore yet");
  else if (b.leftOut?.length) {
    const kind = b.projectCount === 0 ? "no project in it" : "partial backup";
    notes.push(`${kind}, ${b.leftOut.length} left out`);
  }
  else if (b.statusUnreadable) notes.push("may be partial");
  return notes.map((note) => ` · ${note}`).join("");
}

function SelectedBackupNotice({ backup }: { backup: DriveBackupSummary }) {
  const leftOut = backup.leftOut ?? [];
  if (backup.nothingToRestore) {
    return (
      <Notice type="info">
        {backup.unfinished ? (
          <>
            The last backup did not finish, and nothing can be restored from it yet.
            Run Back up again on the computer that has the home.
          </>
        ) : (
          <>
            Nothing can be restored from this backup, because no workspace is in it.
            The last backup left these out:
            <LeftOutList entries={leftOut} />
          </>
        )}
      </Notice>
    );
  }
  if (!backup.unfinished && leftOut.length === 0 && !backup.statusUnreadable) return null;
  return (
    <Notice type="info">
      <div className="drive-notice-blocks">
        {backup.unfinished ? (
          <div>The last backup did not finish. Projects or versions may be missing.</div>
        ) : null}
        {leftOut.length > 0 ? (
          <div>
            <strong>
              {backup.projectCount === 0 ? "This backup has no projects." : "This backup is partial."}
            </strong>{" "}
            The last backup left these out:
            <LeftOutList entries={leftOut} />
          </div>
        ) : null}
        {backup.statusUnreadable ? (
          <div>
            cAdtree could not read the record of what the last backup left out, so
            this backup may be partial.
          </div>
        ) : null}
      </div>
    </Notice>
  );
}

function NoProjectsConfirmation({ found }: { found: NoProjectToBackUpError }) {
  const names = found.workspaceNames;
  return (
    <Notice type="error">
      <strong>No project will be backed up</strong>
      <p>cAdtree cannot back up any project in this home:</p>
      <ul className="drive-backup-list">
        {found.projects.map((item, idx) => (
          <li key={`${item.kind}-${item.name}-${idx}`}>
            {leftOutLabel(item)}: {item.reason}
            {item.detail ? (
              <details className="disclosure technical-details">
                <summary>Technical details</summary>
                <p className="file-path">{item.detail}</p>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
      <p>
        If you continue, cAdtree uploads only the home&apos;s own record and guide
        files{names.length ? `, the records of the ${names.length === 1 ? "workspace" : "workspaces"} ${names.join(", ")}` : ""},
        and a list of what was left out.
      </p>
      <p>
        This is not a usable backup of your projects. Project copies already on
        Google Drive stay as they are.
      </p>
    </Notice>
  );
}

function LeftOutList({ entries }: { entries: LeftOutEntry[] }) {
  return (
    <ul className="drive-backup-list">
      {entries.map((entry, idx) => (
        <li key={`${entry.path ?? entry.name}-${idx}`}>{leftOutSentence(entry)}</li>
      ))}
    </ul>
  );
}

export function DriveBackupModal({
  home,
  driveAuthState,
  activeTab,
  connecting,
  busy,
  progress,
  error,
  tokenExpired,
  plan,
  backupResult,
  noProjects,
  onBackUpWithoutProjects,
  onCancelWithoutProjects,
  backups,
  selectedBackupId,
  onSelectBackup,
  restoreFolder,
  restoreAddress,
  onRestoreAddressChange,
  onSwitchTab,
  onConnectDrive,
  onDisconnectDrive,
  onRefreshPlan,
  onStartBackup,
  onRefreshBackups,
  onPickRestoreFolder,
  onStartRestore,
  onCancelOperation,
  onClose,
}: DriveBackupModalProps) {
  const addressInputId = useId();
  const addressHelpId = useId();
  const isConnected = driveAuthState.connected && !tokenExpired;
  const unsavedCount = new Set(plan?.unsavedProjects.map((u) => u.path)).size;
  // Unsaved changes block the backup only when they leave no project to back up.
  const blocked =
    !!plan?.unsavedProjects.length &&
    (!!plan.nothingElseToBackUp || projectsReadyToBackUp(plan).length === 0);
  const partial = !!backupResult?.leftOut.length;
  const noProjectBackedUp = partial && backupResult.projectsBackedUp === 0;
  // Another run stopped part way, so Drive does not count as a whole backup.
  const recordLost = !!backupResult?.recordTurnedUnreadable;
  const unfinished = !!backupResult?.otherRunUnfinished || recordLost;
  const selectedBackup = backups?.find((b) => b.folderId === selectedBackupId);
  // With nothing to choose, still say why.
  const noticeBackup =
    selectedBackup ?? (backups?.every((b) => b.nothingToRestore) ? backups[0] : undefined);
  const nameCheck = useFolderNameCheck(
    restoreFolder?.name ?? "",
    restoreAddress,
    "Restore with this address",
    restoreFolder,
  );

  const longRestoreAddress = (() => {
    if (!restoreFolder) return null;
    let typed = "";
    try {
      typed = normalizeFolderPath(restoreAddress);
    } catch {
      return null;
    }
    if (!typed) return null;
    const worst = homeSetupWorstCase(typed);
    return worst.requiredLength > BLOCK_PATH_CHARS
      ? { length: worst.requiredLength, example: shortHomeExample(typed) }
      : null;
  })();

  return (
    <Modal
      title="Google Drive backup"
      busy={busy || connecting}
      onClose={onClose}
    >
      <div className="drive-backup-modal">
        <div className="drive-backup-intro">
          <p>
            <strong>Back up saved versions to your Google Drive.</strong>{" "}
            Creates a <code>cAdtree Backups</code> folder in your own Google
            Drive; cAdtree cannot read or change your other Drive files.
          </p>
          <p className="muted">Your computer remains the primary copy.</p>
        </div>

        {!isConnected ? (
          <div className="drive-connect-panel">
            {error ? (
              <Notice type="error">
                <MessageLines text={error} />
              </Notice>
            ) : null}
            <p>
              {tokenExpired
                ? "Your Google Drive authorization expired. Reconnect Google Drive to continue where you left off."
                : "Connect your Google Drive to back up this cAdtree home or restore a backup into a new empty folder."}
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="button secondary"
                disabled={connecting}
                onClick={onClose}
              >
                Close
              </button>
              <button
                type="button"
                className="button primary"
                disabled={connecting}
                onClick={onConnectDrive}
              >
                <Cloud size={16} aria-hidden="true" />
                {connecting
                  ? "Connecting…"
                  : tokenExpired
                    ? "Reconnect Google Drive"
                    : "Connect Google Drive"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div
              className="auth-mode-tabs"
              role="tablist"
              aria-label="Google Drive backup mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "backup"}
                className={`auth-mode-tab${activeTab === "backup" ? " active" : ""}`}
                disabled={busy || !home}
                onClick={() => onSwitchTab("backup")}
              >
                Back up home
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "restore"}
                className={`auth-mode-tab${activeTab === "restore" ? " active" : ""}`}
                disabled={busy}
                onClick={() => onSwitchTab("restore")}
              >
                Restore home
              </button>
            </div>

            {progress ? (
              <div className="operation" role="status">
                <div>
                  <strong>{progress.message}</strong>
                  {progress.totalFiles > 0 && (
                    <p>
                      {progress.processedFiles} / {plural(progress.totalFiles, "file")} ·{" "}
                      {formatBytes(progress.processedBytes)} /{" "}
                      {formatBytes(progress.totalBytes)}
                    </p>
                  )}
                  <p className="small muted">
                    Keep this page open while transferring. Reloading the page restarts the file in progress.
                  </p>
                  <progress
                    max={Math.max(1, progress.totalFiles)}
                    value={progress.processedFiles}
                  />
                </div>
                <button
                  type="button"
                  className="button secondary"
                  onClick={onCancelOperation}
                >
                  Cancel
                </button>
              </div>
            ) : null}

            {error ? (
              <Notice type="error">
                <MessageLines text={error} />
              </Notice>
            ) : null}

            {activeTab === "backup" ? (
              <div className="drive-backup-pane">
                {!home ? (
                  <p className="muted">
                    Open a cAdtree home first to back it up, or switch to
                    Restore home.
                  </p>
                ) : (
                  <>
                    <div className="drive-summary-card">
                      <p>
                        <strong>Home:</strong> {home.identity.name}
                      </p>
                      <p className="small muted">
                        Destination:{" "}
                        <code>
                          My Drive / cAdtree Backups /{" "}
                          {plan?.driveFolderName ?? home.identity.name}
                        </code>
                      </p>
                      {plan && !noProjects && !noProjectBackedUp ? (
                        <p className="small">
                          {plan.workspacesToBackup.length} workspace
                          {plan.workspacesToBackup.length === 1 ? "" : "s"} ·{" "}
                          {plural(projectsReadyToBackUp(plan).length, "ready project")}
                        </p>
                      ) : null}
                    </div>

                    {!backupResult && !noProjects && plan?.skippedEntries.length ? (
                      <Notice type="info">
                        <strong>
                          Not ready, so left out of the backup:
                        </strong>
                        <ul className="drive-backup-list">
                          {plan.skippedEntries.map((item, idx) => (
                            <li key={`${item.kind}-${item.name}-${idx}`}>
                              {item.workspaceName
                                ? `${item.workspaceName} / ${item.name}`
                                : item.name}
                              : {item.reason}
                            </li>
                          ))}
                        </ul>
                      </Notice>
                    ) : null}

                    {!backupResult && !noProjects && plan?.unsavedProjects.length ? (
                      <Notice type={blocked ? "error" : "info"}>
                        <strong>
                          {blocked
                            ? "Save a version first"
                            : `${plural(unsavedCount, "project")} will be left out`}
                        </strong>
                        <p>
                          Backups include saved versions only; unsaved working
                          files are not backed up.{" "}
                          {blocked
                            ? "Save a version in these projects, then re-check:"
                            : "To include these projects, save a version and re-check. Or back up the rest now:"}
                        </p>
                        <ul className="drive-backup-list">
                          {plan.unsavedProjects.map((u, idx) => (
                            <li key={`${u.projectName}-${u.branchName}-${idx}`}>
                              {u.workspaceName} / {u.projectName} ({u.branchName}):{" "}
                              {u.reason}
                              {u.detail ? (
                                <details className="disclosure technical-details">
                                  <summary>Technical details</summary>
                                  <p className="file-path">{u.detail}</p>
                                </details>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </Notice>
                    ) : null}

                    {backupResult ? (
                      <Notice type={partial || unfinished ? "info" : "success"}>
                        <strong>
                          {noProjectBackedUp
                            ? `No project was backed up. ${backupResult.leftOut.length} left out.`
                            : partial
                            ? `Partial backup: ${plural(backupResult.projectsBackedUp, "project")} backed up, ${backupResult.leftOut.length} left out.`
                            : unfinished
                              ? "This run finished, but the backup is not complete."
                              : backupResult.uploadedFiles === 0
                              ? "Google Drive backup is already up to date."
                              : `Backup complete: ${backupResult.uploadedFiles} file${backupResult.uploadedFiles === 1 ? "" : "s"} uploaded (${formatBytes(backupResult.uploadedBytes)}).`}
                        </strong>{" "}
                        {partial
                          ? `${plural(backupResult.uploadedFiles, "file")} uploaded (${formatBytes(backupResult.uploadedBytes)}).`
                          : ""}{" "}
                        {backupResult.skippedFiles > 0
                          ? `${backupResult.skippedFiles} unchanged file${backupResult.skippedFiles === 1 ? "" : "s"} already on Drive were skipped.`
                          : ""}
                        {noProjectBackedUp ? (
                          <p>This is not a usable backup of your projects.</p>
                        ) : null}
                        {recordLost ? (
                          <p>
                            The record of this backup on Google Drive changed while
                            this one ran and cAdtree cannot read it, so the backup
                            does not count as complete. Back up again.
                          </p>
                        ) : unfinished ? (
                          <p>
                            Another backup of this home stopped part way while this
                            one ran, so Google Drive is still marked as not
                            finished. Back up again.
                          </p>
                        ) : null}
                        {backupResult.recordReplaced ? (
                          <p>
                            cAdtree could not read the record of the backup before
                            this one. This run copied every project on Google Drive
                            again and wrote a new record.
                          </p>
                        ) : null}
                        {partial ? <LeftOutList entries={backupResult.leftOut} /> : null}
                      </Notice>
                    ) : null}

                    {noProjects ? (
                      <>
                        <NoProjectsConfirmation found={noProjects} />
                        <div className="modal-actions drive-backup-actions">
                          <button
                            type="button"
                            className="button secondary"
                            onClick={onCancelWithoutProjects}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="button primary"
                            onClick={onBackUpWithoutProjects}
                          >
                            <Cloud size={16} aria-hidden="true" />
                            Back up without projects
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="modal-actions drive-backup-actions">
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          onClick={onDisconnectDrive}
                        >
                          Disconnect Google Drive
                        </button>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={busy}
                          onClick={onRefreshPlan}
                        >
                          <RefreshCw size={15} aria-hidden="true" />
                          Re-check files
                        </button>
                        <button
                          type="button"
                          className="button primary"
                          disabled={busy || !plan || blocked}
                          onClick={onStartBackup}
                        >
                          <Cloud size={16} aria-hidden="true" />
                          {error ? "Retry backup" : "Back up now"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="drive-backup-pane">
                <div className="drive-restore-header">
                  <strong>Backed-up cAdtree homes</strong>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={onRefreshBackups}
                  >
                    Refresh list
                  </button>
                </div>

                {backups === null ? (
                  // The error above already says why there is no list.
                  error ? null : (
                    <p className="muted" role="status">
                      Looking for backups in cAdtree Backups…
                    </p>
                  )
                ) : backups.length === 0 ? (
                  <p className="muted">
                    No cAdtree home backups found in{" "}
                    <code>cAdtree Backups</code> yet.
                  </p>
                ) : (
                  <ul
                    className="drive-restore-list"
                    aria-label="Available Google Drive backups"
                  >
                    {backups.map((b) => {
                      const selected = b.folderId === selectedBackupId;
                      return (
                        <li
                          key={b.folderId}
                          className={`drive-restore-item${selected ? " selected" : ""}`}
                        >
                          <label>
                            <input
                              type="radio"
                              name="drive-backup-home"
                              checked={selected}
                              disabled={busy || b.nothingToRestore}
                              onChange={() => onSelectBackup(b.folderId)}
                            />
                            <span>
                              <strong>{b.homeName}</strong>
                              <small>
                                {b.folderName} · {b.workspaceCount} workspace
                                {b.workspaceCount === 1 ? "" : "s"} ·{" "}
                                {b.projectCount} project
                                {b.projectCount === 1 ? "" : "s"}
                                {backupListNote(b)}
                              </small>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {noticeBackup ? <SelectedBackupNotice backup={noticeBackup} /> : null}

                {backups?.some((b) => !b.nothingToRestore) ? (
                  <div className="drive-restore-destination">
                    <div className="drive-restore-folder-row">
                      <div>
                        <strong>Destination folder</strong>
                        <p className="small muted">
                          {restoreFolder
                            ? `Selected empty folder: ${restoreFolder.name}`
                            : "Choose a new empty local folder to restore into."}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy}
                        onClick={onPickRestoreFolder}
                      >
                        <FolderOpen size={15} aria-hidden="true" />
                        {restoreFolder
                          ? "Change folder"
                          : "Choose empty folder…"}
                      </button>
                    </div>

                    {restoreFolder ? (
                      <div className="field folder-path-field">
                        <label htmlFor={addressInputId}>
                          Destination folder address
                        </label>
                        <input
                          id={addressInputId}
                          value={restoreAddress}
                          disabled={busy}
                          onChange={(e) =>
                            onRestoreAddressChange(e.target.value)
                          }
                          placeholder={
                            "C:\\Users\\you\\Documents\\Cadtree Restored or /Users/you/Cadtree Restored"
                          }
                          aria-describedby={addressHelpId}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <span className="field-help" id={addressHelpId}>
                          Paste the full absolute address of the selected empty
                          folder so cAdtree can verify Windows&apos; 240-character
                          path limit before restoring.
                        </span>
                        {longRestoreAddress ? (
                          <Notice type="info">
                            This address is long: projects here could need{" "}
                            {longRestoreAddress.length} characters (limit{" "}
                            {BLOCK_PATH_CHARS}). A shorter path such as{" "}
                            {longRestoreAddress.example} leaves more room.
                          </Notice>
                        ) : null}
                        {nameCheck.notice}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="modal-actions drive-backup-actions">
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={onDisconnectDrive}
                  >
                    Disconnect Google Drive
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={onClose}
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={
                      busy ||
                      !selectedBackupId ||
                      selectedBackup?.nothingToRestore ||
                      !restoreFolder ||
                      !restoreAddress.trim()
                    }
                    onClick={() => {
                      if (!nameCheck.holdBack()) onStartRestore();
                    }}
                  >
                    <Cloud size={16} aria-hidden="true" />
                    {nameCheck.asking ? nameCheck.confirmLabel : "Restore into this folder"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
