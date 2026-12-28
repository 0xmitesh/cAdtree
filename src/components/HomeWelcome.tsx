import { useId, useRef, type CSSProperties } from "react";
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
  onContinue,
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
  onContinue?: () => void;
  onOpenHome?: (home: KnownHome) => void;
  onToggleStar?: (row: HomeRow) => void | Promise<void>;
  onShowHomes?: () => void;
  driveBackupAvailable?: boolean;
  signedIn?: boolean;
  onRestoreFromDrive?: () => void;
  onSignIn?: () => void;
}) {
  const blocked = folderAccessBlock();
  const project = onContinue && remembered?.workspaceId && remembered.projectId && remembered.projectName;
  const primary = project ? `Continue with ${project}` : `Return to ${remembered?.name}`;
  const starredRows = homeRows
    .filter((row) => row.entry.starredAt !== undefined)
    .sort((a, b) => (b.entry.starredAt ?? 0) - (a.entry.starredAt ?? 0));
  const visibleStarred = starredRows.slice(0, MAX_STARRED_HOMES);
  /** The last-used folder itself. Copies of a home share its ID and name, so only the folder identifies it. */
  const starCandidate = homeRows.find((row) => row.lastUsed && row.entry.starredAt === undefined);
  const hasHomes = homeRows.length > 0;
  /** Access can expire between visits. Only a click may ask for it again. */
  const returnNeedsAccess = homeRows.some((row) => row.lastUsed && row.status === "needs-access");
  const ids = useId();
  const anchorRef = useRef<HTMLButtonElement>(null);
  /** A star change removes the button that was focused, so focus goes to a control that stays. */
  const toggleStar = async (row: HomeRow) => {
    await onToggleStar?.(row);
    anchorRef.current?.focus();
  };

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
      <section
        className="welcome-paths"
        aria-label="Choose your beginning"
      >
        <article key="return" className="welcome-path welcome-return">
          <div className="welcome-path-heading">
            <span className="welcome-path-icon">
              <House size={21} aria-hidden="true" />
            </span>
            <p className="eyebrow">
              {remembered
                ? "RIGHT WHERE YOU LEFT OFF"
                : "ALREADY HAVE A HOME?"}
            </p>
          </div>
          <h2>Welcome home.</h2>
          <p>
            {remembered || hasHomes
              ? "Your projects. Your decisions. The versions that got you here. Pick up where you left off."
              : "Already use cAdtree? Open your home folder to carry on. New here? Choose Start my cAdtree home."}
          </p>
          {remembered ? (
            <>
              {returnNeedsAccess ? (
                <p id={`${ids}-permission`} className="welcome-path-hint welcome-permission-hint">
                  Your browser may ask before cAdtree can view and edit files in
                  this folder. Allow it to carry on.
                </p>
              ) : null}
              <button
                className="button primary welcome-action welcome-return-action"
                aria-describedby={returnNeedsAccess ? `${ids}-permission` : undefined}
                disabled={busy}
                onClick={project ? onContinue : onReturn}
                aria-label={primary}
                title={project || remembered.name}
              >
                <span className="welcome-action-label">
                  {primary}
                </span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              {project ? (
                <button type="button" className="button secondary welcome-action welcome-path-foot"
                  disabled={busy} onClick={onReturn} title={remembered.name}>
                  <FolderTree size={15} aria-hidden="true" />
                  <span className="welcome-action-label">Return to {remembered.name}</span>
                </button>
              ) : null}
              <div className="welcome-path-foot welcome-return-actions">
                <button
                  type="button"
                  className="button secondary welcome-secondary-action"
                  disabled={busy}
                  onClick={onOpen}
                  title="Choose a cAdtree home folder"
                >
                  <FolderOpen size={15} aria-hidden="true" />
                  Add existing home
                </button>
                {onShowHomes ? (
                  <button
                    ref={anchorRef}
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
                Open my cAdtree home{" "}
                <FolderOpen size={16} aria-hidden="true" />
              </button>
              <div className="welcome-path-foot welcome-return-actions">
              {onShowHomes && hasHomes ? (
                <>
                  <button
                    ref={anchorRef}
                    type="button"
                    className="button secondary welcome-secondary-action"
                    disabled={busy}
                    onClick={onShowHomes}
                  >
                    <LayoutGrid size={15} aria-hidden="true" />
                    All homes
                  </button>
                </>
              ) : null}
              </div>
            </>
          )}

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
              ? "Create another cAdtree home: a separate place for its own workspaces, projects and saved design history."
              : "Create your cAdtree home: one place for your workspaces, projects and saved design history."}
          </p>
          <button
            className="button primary welcome-action"
            disabled={busy}
            onClick={onStart}
          >
            {remembered ? "Start another home" : "Start my cAdtree home"}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          <div className="welcome-path-foot">
            <p className="welcome-path-hint">
              {remembered
                ? "Choose a dedicated empty folder. Your other homes stay listed."
                : "Choose a dedicated empty folder. Your first workspace comes next."}
            </p>
          </div>
        </article>
        {hasHomes ? (
          <section className="welcome-starred-section" aria-label="Starred homes">
            <div className="welcome-starred-header">
              <span className="welcome-starred-title">
                <Star size={14} aria-hidden="true" />
                Starred homes
              </span>
              {visibleStarred.length > 0 ? (
                <span className="welcome-starred-meta">
                  {starredRows.length > MAX_STARRED_HOMES
                    ? `${MAX_STARRED_HOMES} of ${starredRows.length} starred`
                    : `${starredRows.length} starred`}
                </span>
              ) : null}
            </div>
            {visibleStarred.length > 0 ? (
              <>
                <ul className="welcome-starred-list">
                  {visibleStarred.map((row, index) => {
                    const where = `${ids}-${index}`;
                    return (
                      <li
                        key={row.entry.key}
                        className={`welcome-starred-card${row.connected ? " is-open" : ""}`}
                      >
                        <button
                          type="button"
                          className="welcome-starred-open"
                          disabled={busy}
                          aria-label={`Open ${row.entry.name}`}
                          aria-describedby={`${where}-path ${where}-state`}
                          onClick={() => (onOpenHome ?? (() => onReturn()))(row.entry)}
                          title={row.address || row.entry.rootHandle.name}
                        >
                          <div className="welcome-starred-row-top">
                            <span className="welcome-starred-name">{row.entry.name}</span>
                            <span
                              id={`${where}-state`}
                              className={`home-state ${row.connected ? "open" : row.status}`}
                            >
                              {row.connected ? "Open now" : HOME_STATUS_WORDS[row.status]}
                            </span>
                          </div>
                          <span id={`${where}-path`} className="welcome-starred-path">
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
                            aria-describedby={`${where}-path`}
                            title="Remove from Welcome page"
                            onClick={() => void toggleStar(row)}
                          >
                            <Star size={15} fill="currentColor" aria-hidden="true" />
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                  {visibleStarred.length < MAX_STARRED_HOMES ? (
                    <li
                      className="welcome-starred-hint"
                      style={
                        {
                          "--hint-span": MAX_STARRED_HOMES - visibleStarred.length,
                          "--hint-span-2": visibleStarred.length % 2 === 0 ? 2 : 1,
                        } as CSSProperties
                      }
                    >
                      <p>
                        Star the homes you use most to pin them here. Every home is in <strong>All homes</strong>.
                      </p>
                    </li>
                  ) : null}
                </ul>
                {starredRows.length > MAX_STARRED_HOMES && onShowHomes ? (
                  <button
                    type="button"
                    className="button secondary welcome-starred-more"
                    disabled={busy}
                    onClick={onShowHomes}
                  >
                    See all {starredRows.length} starred in All homes
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </>
            ) : (
              <div className="welcome-starred-empty">
                <p>
                  <strong>No starred homes yet.</strong>{" "}
                  {starCandidate && onToggleStar
                    ? "Star the home you use most to keep a one-click card here."
                    : "Star a home in All homes to keep a one-click card here."}{" "}
                  Stars stay in this browser.
                </p>
                {starCandidate && onToggleStar ? (
                  <>
                    <button
                      type="button"
                      className="button secondary welcome-secondary-action welcome-quick-star"
                      disabled={busy}
                      aria-label={`Star ${starCandidate.entry.name}`}
                      aria-describedby={`${ids}-candidate`}
                      title={starCandidate.entry.name}
                      onClick={() => void toggleStar(starCandidate)}
                    >
                      <Star size={14} aria-hidden="true" />
                      <span className="welcome-action-label">
                        Star {starCandidate.entry.name}
                      </span>
                    </button>
                    <span id={`${ids}-candidate`} className="sr-only">
                      {starCandidate.address || `Folder "${starCandidate.entry.rootHandle.name}"`}
                    </span>
                  </>
                ) : null}
              </div>
            )}
          </section>
        ) : null}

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
                cAdtree home. Your computer remains the primary copy.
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
