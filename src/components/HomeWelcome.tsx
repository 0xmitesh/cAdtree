import {
  AlertCircle,
  ArrowRight,
  Cloud,
  FolderOpen,
  FolderTree,
  GitBranch,
  History,
  House,
  LayoutGrid,
  Plus,
  Star,
} from "lucide-react";
import { HOME_STATUS_WORDS, type HomeRow } from "../app/useHomes";
import type { KnownHome, RememberedHome } from "../engine/idb-store";
import { LearnCadtree } from "./LearnCadtree";
import { WelcomeGraphPreview } from "./WelcomeGraphPreview";
import { BROWSER_SUPPORT, folderAccessBlock } from "../utils/folder-access";

const MAX_STARRED_HOMES = 4;

/** Introduction only. The illustration is not a project or a saved revision. */
export function HomeWelcome({
  remembered,
  homeRows = [],
  busy,
  onStart,
  onOpen,
  onReturn,
  onOpenHome,
  onToggleStar,
  onShowHomes,
  driveBackupAvailable,
  signedIn,
  onRestoreFromDrive,
  onSignIn,
}: {
  remembered: RememberedHome | null;
  homeRows?: HomeRow[];
  busy: boolean;
  onStart: () => void;
  onOpen: () => void;
  onReturn: () => void;
  onOpenHome?: (home: KnownHome) => void;
  onToggleStar?: (row: HomeRow) => void;
  onShowHomes?: () => void;
  driveBackupAvailable?: boolean;
  signedIn?: boolean;
  onRestoreFromDrive?: () => void;
  onSignIn?: () => void;
}) {
  const blocked = folderAccessBlock();
  const starredRows = homeRows
    .filter((row) => row.entry.starredAt !== undefined)
    .sort((a, b) => (b.entry.starredAt ?? 0) - (a.entry.starredAt ?? 0));
  const visibleStarred = starredRows.slice(0, MAX_STARRED_HOMES);
  const starCandidate = remembered
    ? (homeRows.find((row) => row.entry.homeId === remembered.homeId) ?? homeRows[0])
    : homeRows[0];

  return (
    <>
      <h1 id="welcome-title" className="sr-only">Welcome to cAdtree</h1>
      {blocked ? (
        <div className="notice error" role="note" aria-label="Browser support">
          <AlertCircle size={17} aria-hidden="true" />
          <div>
            <strong>Folders can't be opened here</strong>
            <p>{blocked}</p>
          </div>
        </div>
      ) : null}
      <section className="welcome-paths" aria-label="Choose your beginning">
        <article key="return" className="welcome-path welcome-return">
          <div className="welcome-path-heading">
            <span className="welcome-path-icon">
              <House size={21} aria-hidden="true" />
            </span>
            <p className="eyebrow">
              {remembered
                ? "RIGHT WHERE YOU LEFT OFF"
                : "ALREADY PART OF YOUR PROCESS?"}
            </p>
          </div>
          <h2>Welcome home.</h2>
          <p>
            Your projects. Your decisions. The versions that got you here.
            Pick up where you left off.
          </p>
          {remembered ? (
            <>
              <button
                className="button primary welcome-action welcome-return-action"
                disabled={busy}
                onClick={onReturn}
                title={remembered.name}
              >
                Return to {remembered.name}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              <div className="welcome-return-actions">
                <button
                  type="button"
                  className="button secondary welcome-secondary-action"
                  disabled={busy}
                  onClick={onOpen}
                  title="Choose a Cadtree home folder"
                >
                  <FolderOpen size={15} aria-hidden="true" />
                  Add existing home
                </button>
                {onShowHomes ? (
                  <button
                    type="button"
                    className="button secondary welcome-secondary-action"
                    disabled={busy}
                    onClick={onShowHomes}
                  >
                    <LayoutGrid size={15} aria-hidden="true" />
                    All homes
                    {homeRows.length > 0 ? (
                      <span className="welcome-count-pill" aria-hidden="true">
                        {homeRows.length}
                      </span>
                    ) : null}
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <button
                className="button primary welcome-action welcome-return-action"
                disabled={busy}
                onClick={onOpen}
              >
                Open my Cadtree home{" "}
                <FolderOpen size={16} aria-hidden="true" />
              </button>
              {onShowHomes ? (
                <div className="welcome-return-actions">
                  <button
                    type="button"
                    className="button secondary welcome-secondary-action"
                    disabled={busy}
                    onClick={onShowHomes}
                  >
                    <LayoutGrid size={15} aria-hidden="true" />
                    All homes
                  </button>
                </div>
              ) : null}
            </>
          )}

          <section className="welcome-starred-section" aria-label="Starred homes">
            <div className="welcome-starred-header">
              <span className="welcome-starred-title">
                <Star size={14} aria-hidden="true" />
                Starred homes
              </span>
              {visibleStarred.length > 0 ? (
                <span className="welcome-starred-meta">
                  {starredRows.length > MAX_STARRED_HOMES
                    ? `${MAX_STARRED_HOMES} of ${starredRows.length} pinned`
                    : `${starredRows.length} pinned`}
                </span>
              ) : null}
            </div>
            {visibleStarred.length > 0 ? (
              <>
                <ul className="welcome-starred-list">
                  {visibleStarred.map((row) => (
                    <li
                      key={row.entry.key}
                      className={`welcome-starred-card${row.connected ? " is-open" : ""}`}
                    >
                      <button
                        type="button"
                        className="welcome-starred-open"
                        disabled={busy}
                        aria-label={`Open ${row.entry.name}`}
                        onClick={() => (onOpenHome ?? (() => onReturn()))(row.entry)}
                        title={row.address || row.entry.rootHandle.name}
                      >
                        <div className="welcome-starred-row-top">
                          <span className="welcome-starred-name">{row.entry.name}</span>
                          <span className={`home-state ${row.connected ? "open" : row.status}`}>
                            {row.connected ? "Open now" : HOME_STATUS_WORDS[row.status]}
                          </span>
                        </div>
                        <span className="welcome-starred-path">
                          {row.address || `Folder "${row.entry.rootHandle.name}"`}
                        </span>
                      </button>
                      {onToggleStar ? (
                        <button
                          type="button"
                          className="icon-button home-star-button is-starred"
                          disabled={busy}
                          aria-pressed={true}
                          aria-label={`Unstar ${row.entry.name}`}
                          title="Unpin from Welcome page"
                          onClick={() => onToggleStar(row)}
                        >
                          <Star size={15} fill="currentColor" aria-hidden="true" />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {starredRows.length > MAX_STARRED_HOMES && onShowHomes ? (
                  <button
                    type="button"
                    className="button secondary welcome-starred-more"
                    disabled={busy}
                    onClick={onShowHomes}
                  >
                    View all {starredRows.length} starred homes
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </>
            ) : (
              <div className="welcome-starred-empty">
                <div className="welcome-starred-empty-copy">
                  <Star size={16} className="welcome-starred-empty-icon" aria-hidden="true" />
                  <div>
                    <strong>
                      {remembered ? "No starred homes yet" : "Pin homes you return to"}
                    </strong>
                    <p>
                      {remembered
                        ? "Star a home to keep a one-click card right here. Stars stay local to this browser."
                        : "After you create or open a Cadtree home, star it in All homes to pin a shortcut card here."}
                    </p>
                  </div>
                </div>
                {remembered && (starCandidate || onShowHomes) ? (
                  <div className="welcome-starred-empty-actions">
                    {starCandidate && onToggleStar ? (
                      <button
                        type="button"
                        className="button secondary welcome-secondary-action"
                        disabled={busy}
                        onClick={() => onToggleStar(starCandidate)}
                      >
                        <Star size={14} aria-hidden="true" />
                        Star {starCandidate.entry.name}
                      </button>
                    ) : null}
                    {onShowHomes ? (
                      <button
                        type="button"
                        className="button secondary welcome-secondary-action"
                        disabled={busy}
                        onClick={onShowHomes}
                      >
                        Browse all homes
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </article>

        <article key="new" className="welcome-path welcome-new">
          <div className="welcome-path-heading">
            <span className="welcome-path-icon">
              <Plus size={21} aria-hidden="true" />
            </span>
            <p className="eyebrow">
              {remembered ? "A NEW CHAPTER" : "YOUR FIRST CHAPTER"}
            </p>
          </div>
          <h2>Start something worth keeping.</h2>
          <p>
            {remembered
              ? "Create another Cadtree home: a separate place for its own workspaces, projects and saved design history."
              : "Create your Cadtree home: one place for your workspaces, projects and saved design history."}
          </p>
          <button
            className="button primary welcome-action"
            disabled={busy}
            onClick={onStart}
          >
            {remembered ? "Start another home" : "Start my Cadtree home"}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          <p className="welcome-path-hint">
            {remembered
              ? "Choose a dedicated empty folder. Your other homes stay listed."
              : "Choose a dedicated empty folder. Your first workspace comes next."}
          </p>
        </article>

        <div className="welcome-showcase">
          <WelcomeGraphPreview />
        </div>
      </section>
      {blocked ? null : <p className="welcome-browser-note">{BROWSER_SUPPORT}</p>}
      {driveBackupAvailable ? (
        signedIn && onRestoreFromDrive ? (
          <div className="welcome-drive-action">
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={onRestoreFromDrive}
            >
              <Cloud size={14} aria-hidden="true" />
              Restore a home from Google Drive
            </button>
          </div>
        ) : !signedIn && onSignIn ? (
          <div
            className="panel drive-backup-callout welcome-drive-callout"
            role="region"
            aria-label="Google Drive backup"
          >
            <div>
              <strong>Back up saved versions to your Google Drive</strong>
              <p className="small muted">
                Sign in with a free cAdtree account to back up or restore a
                Cadtree home. Your computer remains the primary copy.
              </p>
            </div>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={onSignIn}
            >
              Sign in
            </button>
          </div>
        ) : null
      ) : null}

      <LearnCadtree busy={busy} />
      <footer className="welcome-footer">
        <section
          className="welcome-benefits"
          aria-label="Make space for better work"
        >
          <div>
            <FolderTree size={20} aria-hidden="true" />
            <h3>A place for every project</h3>
            <p>Organize workspaces around your tools, clients or ideas.</p>
          </div>
          <div>
            <GitBranch size={20} aria-hidden="true" />
            <h3>Freedom to try “what if”</h3>
            <p>Explore a separate design case from a saved version.</p>
          </div>
          <div>
            <History size={20} aria-hidden="true" />
            <h3>A way back, whenever you need it</h3>
            <p>Compare saved versions and recover a copy of the one you need.</p>
          </div>
        </section>
      </footer>
    </>
  );
}
