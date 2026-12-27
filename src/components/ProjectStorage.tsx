import { useState } from "react";
import type { CopyReport } from "../engine/application-copies";
import { formatBytes } from "../utils/format";
import { Modal, Notice } from "./ui";

export type CheckCopies = (confirmed?: CopyReport) => Promise<CopyReport | undefined>;

export function ProjectStorage({ check }: { check: CheckCopies }) {
  const [report, setReport] = useState<CopyReport>();
  const [finished, setFinished] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (review?: CopyReport) => {
    setBusy(true);
    setError("");
    try {
      setReport(await check(review));
      setFinished(!!review);
    } catch (e) {
      setReport(undefined);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const close = () => setReport(undefined);
  const count = report?.copies.length ?? 0;
  const total = formatBytes(report?.copies.reduce((sum, file) => sum + file.size, 0) ?? 0);
  return (
    <section className="panel">
      <div className="panel-heading"><h2>Project storage</h2></div>
      <div className="settings-row">
        <p>Check for extra copies of files already in saved versions.</p>
        <button className="button secondary" disabled={busy} onClick={() => run()}>
          {busy ? "Checking files..." : "Review copies"}
        </button>
      </div>
      {error && <Notice type="error">{error}</Notice>}
      {report && (
        <Modal title={finished ? "Storage cleanup" : "Review extra copies"} busy={busy} onClose={close}>
          <p role="status"><strong>
            {finished ? "Removed " : ""}{count} {count === 1 ? "copy" : "copies"}{finished ? "" : " to remove"} ({total})
          </strong></p>
          {!!count && (
            <ul className="storage-copies">
              {report.copies.map(file => (
                <li key={file.path}>
                  <strong className="file-path">{file.name}</strong> ({formatBytes(file.size)})
                  <div className="file-path small">vault/{file.path}</div>
                </li>
              ))}
            </ul>
          )}
          {!!report.kept.length && (
            <details className="disclosure">
              <summary>Kept and why ({report.kept.length})</summary>
              <ul className="storage-copies">
                {report.kept.map((message, i) => <li className="file-path" key={i}>{message}</li>)}
              </ul>
            </details>
          )}
          <p>Saved versions, working files and the Discarded folder stay where they are.</p>
          {!finished && !!count && (
            <p><strong>Removal is permanent.</strong> These copies will not go to the Recycle Bin.</p>
          )}
          <div className="modal-actions">
            <button className="button secondary" disabled={busy} onClick={close}>
              {finished || !count ? "Close" : "Cancel"}
            </button>
            {!finished && !!count && (
              <button className="button primary" disabled={busy} onClick={() => run(report)}>
                {busy ? "Checking and removing..." : "Remove permanently"}
              </button>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
