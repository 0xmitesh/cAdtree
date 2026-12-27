import { useRef, useState } from "react";
import { HardDrive, ShieldCheck } from "lucide-react";
import type { VaultState } from "../engine/types";
import { describeDamagedFile, formatRevisionNumber } from "../engine/vault-service";
import { formatTimestamp } from "../utils/format";
import { Modal, Notice } from "./ui";
import { plural } from "../utils/format";
import type { ResolveFilePath } from "../utils/folder-path";
import { CopyFolderPathButton } from "./FilePathShortcuts";
import { ProjectStorage, type CheckCopies } from "./ProjectStorage";

export interface DiagnosticsViewProps {
  onCopies?: CheckCopies;
  vaultState: VaultState;
  isVerifyingAll: boolean;
  onVerifyAllObjects: () => Promise<void>;
  onResetConnections: () => Promise<void>;
  workingFolderName?: string | null;
  vaultFolderName?: string;
  onReattachWorkingFolder?: () => Promise<void>;
  /** Names of cases whose working folder is not connected. */
  missingConnections?: string[];
  /** Resolves the active case's working folder for the full-address copy. */
  resolveFolderPath?: ResolveFilePath;
  /** Why the offline guide files could not be updated last time (plain words), or null. */
  guideProblem?: string | null;
}
export function DiagnosticsView({
  vaultState: state,
  onCopies,
  isVerifyingAll,
  onVerifyAllObjects,
  onResetConnections,
  workingFolderName,
  vaultFolderName,
  onReattachWorkingFolder,
  missingConnections = [],
  resolveFolderPath,
  guideProblem = null,
}: DiagnosticsViewProps) {
  const [troubleshootingOpen, setTroubleshootingOpen] = useState(false);
  const troubleshootingSummary = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [clear, setClear] = useState(false);
  const checked = state.revisions.filter(
    (r) => r.integrityStatus === "objects_verified",
  ).length;
  const run = async (fn: () => Promise<void>) => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const needsFolderRepair = missingConnections.length > 0 || !workingFolderName;
  const hasRecordIssues =
    state.incompleteAttempts.length > 0 ||
    state.corruptedRecords.length > 0 ||
    state.revisions.some((r) => r.integrityStatus === "corrupted" || r.damagedFiles) ||
    Object.keys(state.damagedBranchHeads).length > 0 ||
    Object.values(state.competingHeads).some((heads) => heads.length > 0) ||
    Boolean(state.references?.reason);
  const workingFolderRow = (reconnect: boolean) => (
    <div className="settings-row">
      <div>
        <strong>Working folder</strong>
        <p className="file-path">{workingFolderName ?? "Not connected"}</p>
        <p>
          Open this case’s folder in the app you use before editing or
          saving.
        </p>
      </div>
      <div className="settings-row-actions">
        {workingFolderName && resolveFolderPath ? (
          <CopyFolderPathButton resolve={resolveFolderPath} />
        ) : null}
        {reconnect ? reconnectButton : null}
      </div>
    </div>
  );
  const reconnectButton = (
    <button
      className="button secondary"
      disabled={isVerifyingAll}
      onClick={onReattachWorkingFolder}
    >
      Reconnect workspace
    </button>
  );
  const vaultRow = (
    <div className="settings-row">
      <div>
        <strong>Saved versions folder</strong>
        <p>{vaultFolderName ?? "Connected"}</p>
      </div>
      <span className="connection-dot">Connected</span>
    </div>
  );
  return (
    <div className="page settings-page">
      <div className="page-heading">
        <div>
          <h1>
            Settings<span className="heading-dot">.</span>
          </h1>
          <p>Connections and confidence in your saved work.</p>
        </div>
      </div>
      {error ? <Notice type="error">{error}</Notice> : null}
      {guideProblem ? (
        <Notice>
          The offline guide couldn’t be updated: {guideProblem}. It will try again after your next save.
        </Notice>
      ) : null}
      <section className="panel">
        <div className="panel-heading">
          <h2>Folder connections</h2>
          <HardDrive size={18} />
        </div>
        {needsFolderRepair ? (
          <>
            {workingFolderRow(true)}
            {vaultRow}
          </>
        ) : (
          <>
            <div className="settings-row">
              <p>All folders are connected.</p>
            </div>
            {workingFolderRow(false)}
          </>
        )}
      </section>
      {onCopies && <ProjectStorage check={onCopies} />}
      {hasRecordIssues ? (
        <p className="settings-attention" role="status">
          Something needs attention —{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setTroubleshootingOpen(true);
              troubleshootingSummary.current?.focus();
            }}
          >
            open Troubleshooting
          </button>
        </p>
      ) : null}
      <section className="panel">
        <details
          className="disclosure settings-troubleshooting"
          open={troubleshootingOpen}
          onToggle={(event) => setTroubleshootingOpen(event.currentTarget.open)}
        >
          <summary ref={troubleshootingSummary}>Troubleshooting</summary>
          {!needsFolderRepair ? (
            <>
              <div className="settings-row">
                <div>
                  <strong>Folder connections</strong>
                  <p>Reconnect the folders if they stop responding.</p>
                </div>
                {reconnectButton}
              </div>
              {vaultRow}
            </>
          ) : null}
          <div className="form-body">
            <p>
              Record checks look at the version records. File content checks
              read the stored files and compare their checksums.
            </p>
            <p className="muted">
              {checked} of {plural(state.revisions.length, "version")}{" "}
              {checked === 1 ? "has" : "have"} verified file contents in this
              session.
            </p>
            <button
              className="button primary"
              disabled={isVerifyingAll}
              onClick={() => run(onVerifyAllObjects)}
            >
              <ShieldCheck size={16} />
              {isVerifyingAll
                ? "Verifying file contents…"
                : "Verify all file contents"}
            </button>
            {state.references?.reason ? <Notice type="error">{state.references.reason} Opening references and saving new versions need valid reference records. Your files are checked separately.</Notice> : null}
            {Object.entries(state.damagedBranchHeads).map(([id, reason]) => (
              <Notice type="error" key={id}>
                <strong>Damaged starting version</strong>
                <p>{reason}</p>
              </Notice>
            ))}
            {Object.entries(state.competingHeads)
              .filter(([, heads]) => heads.length)
              .map(([id, heads]) => (
                <Notice type="error" key={id}>
                  <strong>
                    {state.branches.find((b) => b.branchId === id)?.name ?? id}:
                    two latest versions
                  </strong>
                  <p>
                    Saving is blocked. There are {heads.length} latest
                    versions on this case.
                  </p>
                  <details>
                    <summary>Version IDs</summary>
                    {heads.map((h) => (
                      <p className="file-path" key={h}>
                        {h}
                      </p>
                    ))}
                  </details>
                </Notice>
              ))}
            {state.corruptedRecords.length ||
            state.revisions.some((r) => r.integrityStatus === "corrupted") ? (
              <div className="damaged-records">
                <h3>Damaged records</h3>
                {state.corruptedRecords.map((r, i) => (
                  <Notice type="error" key={i}>
                    <strong className="file-path">{r.recordPath}</strong>
                    <p>{r.reason}</p>
                    {r.revisionId ? (
                      <p className="file-path">Version: {r.revisionId}</p>
                    ) : null}
                  </Notice>
                ))}
                {state.revisions
                  .filter((r) => r.integrityStatus === "corrupted")
                  .map((r) => (
                    <Notice type="error" key={r.manifest.revisionId}>
                      <strong>
                        {formatRevisionNumber(r.manifest.displayNumber)} ·{" "}
                        {r.manifest.summary}
                      </strong>
                      {r.integrityErrors.map((e) => (
                        <p key={e}>{e}</p>
                      ))}
                    </Notice>
                  ))}
              </div>
            ) : null}
            {state.revisions.some((r) => r.damagedFiles) ? (
              <div className="damaged-records">
                <h3>Damaged files</h3>
                {state.revisions
                  .filter((r) => r.damagedFiles)
                  .map((r) => (
                    <Notice type="error" key={r.manifest.revisionId}>
                      <strong>
                        {formatRevisionNumber(r.manifest.displayNumber)} ·{" "}
                        {r.manifest.summary}
                      </strong>
                      {r.damagedFiles!.map((file) => (
                        <p className="file-path" key={file.path}>
                          {describeDamagedFile(file)}
                        </p>
                      ))}
                      <p>Checked {formatTimestamp(r.checkedAt!)}.</p>
                    </Notice>
                  ))}
                <p>
                  These versions can’t be exported or used to start a design
                  case until this is fixed. cAdtree doesn’t repair saved files.
                  If you have an exact copy of a listed file, for example in a
                  backup, put it in the project folder at the path shown, under
                  that exact name, then choose Verify all file contents again.
                  cAdtree confirms it is the same file by its checksum.
                </p>
              </div>
            ) : null}
            <details className="disclosure">
              <summary>
                Unfinished attempts (
                {state.incompleteAttempts.length})
              </summary>
              <p>
                These attempts are not saved versions or references and are left out of
                History and the reference library.
              </p>
              {state.incompleteAttempts.map((r) => (
                <div key={r.path} className="record-row">
                  <strong className="file-path">{r.path}</strong>
                  <p>{r.detail}</p>
                </div>
              ))}
            </details>
            <details className="disclosure">
              <summary>Advanced record information</summary>
              <dl className="technical-data">
                <dt>Project ID</dt>
                <dd>{state.project.projectId}</dd>
                <dt>Schema</dt>
                <dd>{state.project.schemaVersion}</dd>
                <dt>Project checksum (SHA-256)</dt>
                <dd>{state.project.payloadSha256}</dd>
              </dl>
              <h3>Case records</h3>
              {state.branches.map((b) => (
                <dl className="technical-data" key={b.branchId}>
                  <dt>{b.name}</dt>
                  <dd>{b.branchId}</dd>
                  <dt>Latest version</dt>
                  <dd>{state.branchHeads[b.branchId] ?? "No version"}</dd>
                  <dt>Starting version</dt>
                  <dd>{b.startingRevisionId ?? "None"}</dd>
                  <dt>Reason</dt>
                  <dd>{b.reason || "—"}</dd>
                  <dt>Record SHA-256</dt>
                  <dd>{b.payloadSha256}</dd>
                </dl>
              ))}
            </details>
            <details className="disclosure">
              <summary>Reset folder connections</summary>
              <p>
                Reset remembered folder connections and saved folder addresses for
                all workspaces in this browser. Your files, saved
                versions, reference attachments and accounts are not deleted.
              </p>
              <button
                className="button secondary"
                disabled={isVerifyingAll}
                onClick={() => setClear(true)}
              >
                Reset all remembered folder connections in this browser
              </button>
            </details>
          </div>
        </details>
      </section>
      {clear ? (
        <Modal
          title="Reset all remembered folder connections?"
          onClose={() => setClear(false)}
        >
          <p>
            This affects saved folder connections and addresses across all
            workspaces in this browser, not just this project.
            It does not delete your files, saved versions, reference attachments
            or accounts.
          </p>
          <p>
            The current authorized workspace can still resolve its working folders during this session. Reconnect folders and re-enter their addresses when needed.
          </p>
          <div className="modal-actions">
            <button
              className="button secondary"
              onClick={() => setClear(false)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              onClick={() => {
                setClear(false);
                run(onResetConnections);
              }}
            >
              Reset all remembered folder connections
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
