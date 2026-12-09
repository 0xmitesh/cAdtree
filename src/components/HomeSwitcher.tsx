import { useId, useState } from "react";
import { Cloud, FolderOpen, Plus, Star } from "lucide-react";
import { HOME_STATUS_WORDS, type HomeRow, type HomeStatus } from "../app/useHomes";
import type { KnownHome } from "../engine/idb-store";
import { folderAccessBlock } from "../utils/folder-access";
import { ChooseFolderPrompt } from "./ChooseFolderPrompt";
import { homeFolderPrompts } from "./HomeWorkspacesView";
import { Modal, Notice } from "./ui";

const action: Record<HomeStatus, string> = {
  ready: "Open",
  "needs-access": "Allow access and open",
  unavailable: "Try again",
  unreadable: "Try again",
  "different-home": "Try again",
};
const help: Partial<Record<HomeStatus, string>> = {
  "needs-access": "Your browser needs your permission again before cAdtree can use this folder.",
  unavailable:
    "cAdtree cannot find this home. Its folder may have been moved, renamed or deleted, or its drive is not connected. If you moved it, add it again from its new place.",
  unreadable:
    "cAdtree found this folder but cannot read its home record, which may be missing or damaged. Nothing was changed.",
  "different-home":
    "This folder now holds a different home. To use that one, choose Add existing home and select this folder. It replaces this entry.",
};

/** Every home this browser remembers. Forgetting one never touches its files. */
export function HomeSwitcher({
  rows,
  message,
  atHome,
  busy,
  onOpen,
  onToggleStar,
  onForget,
  onAdd,
  onRestoreFromDrive,
  onClose,
}: {
  rows: HomeRow[] | null;
  message: { type: "success" | "error"; text: string } | null;
  /** True on the connected home's own page, where opening it again means nothing. */
  atHome: boolean;
  busy: boolean;
  onOpen: (home: KnownHome) => void;
  onToggleStar?: (row: HomeRow) => void;
  onForget: (row: HomeRow) => void;
  onAdd: (create: boolean) => void;
  onRestoreFromDrive?: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [adding, setAdding] = useState<keyof typeof homeFolderPrompts | null>(null);
  // A browser that cannot open folders says so at once, without the instructions first.
  const add = (kind: keyof typeof homeFolderPrompts) => {
    if (folderAccessBlock()) onAdd(homeFolderPrompts[kind].create);
    else setAdding(kind);
  };
  return (
    <>
      <Modal title="Your Cadtree homes" busy={busy} onClose={onClose}>
        {message ? <Notice type={message.type}>{message.text}</Notice> : null}
        {rows === null ? (
          <p role="status">Looking for your homes...</p>
        ) : !rows.length ? (
          <p>No homes are remembered in this browser.</p>
        ) : (
          <ul className="home-list">
            {rows.map((row, index) => {
              const { entry, address, status, connected } = row;
              const open = connected && atHome;
              const isStarred = entry.starredAt !== undefined;
              const where = `${id}-${index}`;
              return (
                <li key={entry.key} aria-current={open ? "true" : undefined}>
                  <div className="home-list-copy">
                    <div className="home-list-title-row">
                      <h3>
                        <span>{entry.name}</span>
                        <span className={`home-state ${connected ? "open" : status}`}>
                          {connected ? "Open now" : HOME_STATUS_WORDS[status]}
                        </span>
                      </h3>
                      {onToggleStar ? (
                        <button
                          type="button"
                          className={`icon-button home-star-button${isStarred ? " is-starred" : ""}`}
                          disabled={busy}
                          aria-pressed={isStarred}
                          aria-label={`${isStarred ? "Unstar" : "Star"} ${entry.name}`}
                          aria-describedby={where}
                          title={isStarred ? "Unpin from Welcome page" : "Pin to Welcome page"}
                          onClick={() => onToggleStar(row)}
                        >
                          <Star size={15} fill={isStarred ? "currentColor" : "none"} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    <p className="home-list-address" id={where}>
                      {address || `Folder "${entry.rootHandle.name}" (address not saved yet)`}
                    </p>
                    {!connected && help[status] ? <p>{help[status]}</p> : null}
                  </div>
                  {!open ? (
                    <div className="home-list-actions">
                      <button
                        className="button secondary"
                        disabled={busy}
                        aria-label={`${connected ? "Open" : action[status]} ${entry.name}`}
                        aria-describedby={where}
                        onClick={() => onOpen(entry)}
                      >
                        <FolderOpen size={15} aria-hidden="true" />
                        {connected ? "Open" : action[status]}
                      </button>
                      {!connected ? (
                        <button
                          className="text-button"
                          disabled={busy}
                          aria-label={`Forget ${entry.name}`}
                          aria-describedby={where}
                          onClick={() => onForget(row)}
                        >
                          Forget
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <p className="home-list-note">
          Forget only removes a home from this list. Its folder and files stay on your computer.
        </p>
        <div className="modal-actions home-list-add">
          <button className="button secondary" disabled={busy} onClick={() => add("start")}>
            <Plus size={15} aria-hidden="true" />
            Start a new home
          </button>
          <button className="button primary" disabled={busy} onClick={() => add("open")}>
            <FolderOpen size={15} aria-hidden="true" />
            Add existing home
          </button>
          {onRestoreFromDrive ? (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={onRestoreFromDrive}
            >
              <Cloud size={15} aria-hidden="true" />
              Restore from Google Drive
            </button>
          ) : null}
        </div>
      </Modal>
      {/* Over the list, so Cancel returns to it and keeps the keyboard where it was. */}
      {adding ? (
        <ChooseFolderPrompt
          title={homeFolderPrompts[adding].title}
          onCancel={() => setAdding(null)}
          onChoose={() => onAdd(homeFolderPrompts[adding].create)}
        >
          <p>{homeFolderPrompts[adding].text}</p>
        </ChooseFolderPrompt>
      ) : null}
    </>
  );
}
