import { useEffect, useRef, type ReactNode } from "react";
import { Modal, Notice } from "./ui";

/**
 * Shown before the system folder window opens, so the folder's path can be copied there
 * instead of being looked up again afterwards. The browser cannot read that path itself.
 * `onChoose` must open the picker directly: the browser only allows it during the click.
 */
export function ChooseFolderPrompt({
  title,
  children,
  chooseLabel = "Choose folder",
  asksForPath = true,
  busy = false,
  notice,
  error,
  onChoose,
  onCancel,
}: {
  title: string;
  /** Which folder to choose. */
  children: ReactNode;
  chooseLabel?: string;
  /** False when cAdtree will not ask for this folder's path afterwards. */
  asksForPath?: boolean;
  busy?: boolean;
  /** Something to know that is not a failure, such as a cancelled folder window. */
  notice?: ReactNode;
  error?: ReactNode;
  onChoose: () => void;
  onCancel: () => void;
}) {
  // After the dialog has opened: autoFocus runs before that, so focus would stay on Close.
  // Again when `busy` ends, because the disabled button loses focus.
  const choose = useRef<HTMLButtonElement>(null);
  useEffect(() => choose.current?.focus(), [busy]);
  const windows = (
    <>
      On Windows, right-click the folder and choose <strong>Copy as path</strong>, or press <strong>Ctrl+Shift+C</strong>.
    </>
  );
  return (
    <Modal title={title} busy={busy} onClose={onCancel}>
      {children}
      {asksForPath ? (
        <>
          <p className="choose-folder-lead">In the window that opens:</p>
          <ol className="choose-folder-steps">
            <li>Create or find the folder.</li>
            <li>Copy the folder's path. {windows}</li>
            <li>Select the folder. Paste the path if cAdtree asks for it.</li>
          </ol>
        </>
      ) : (
        <p>
          In the window that opens, select the folder. cAdtree will not ask for its path. To keep it anyway, copy it there. {windows}
        </p>
      )}
      <div className="modal-actions choose-folder-actions">
        {/* Messages sit with the pinned buttons, so a short window cannot hide them. */}
        {notice ? <Notice>{notice}</Notice> : null}
        {error ? <Notice type="error">{error}</Notice> : null}
        <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" ref={choose} className="button primary" disabled={busy} onClick={onChoose}>
          {chooseLabel}
        </button>
      </div>
    </Modal>
  );
}
