import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  IntegrityNotice,
  Notice,
  MessageLines,
  OperationProgress,
} from "../components/ui";
import { CopyFolderPathButton } from "../components/FilePathShortcuts";
import type { ProgressUpdate, VaultState } from "../engine/types";
import { formatRevisionNumber } from "../engine/vault-service";
import { listNames } from "../utils/format";
import type { ActiveTab, BannerScope, StatusBanner } from "./types";

/** Names each version whose record is still on disk but unfinished; other leftovers are only counted. */
function unfinishedText({ incompleteAttempts, revisions }: VaultState) {
  const named = incompleteAttempts.flatMap((attempt) =>
    attempt.version ? [{ id: attempt.id, ...attempt.version }] : [],
  );
  // One unfinished save can also leave component and reference files under the same ID.
  const ids = new Set(named.map((version) => version.id));
  const others = incompleteAttempts.filter((attempt) => !ids.has(attempt.id)).length;
  if (!named.length)
    return `${others} unfinished operation(s) were kept. They are not saved versions.`;
  const names = named.slice(0, 3).map(({ displayNumber, summary }) => {
    const reused = revisions.some((r) => r.manifest.displayNumber === displayNumber);
    return `${reused ? "an earlier " : ""}${formatRevisionNumber(displayNumber)} “${summary}”`;
  });
  if (named.length > names.length) names.push(`${named.length - names.length} more`);
  const list = listNames(names);
  return `${list[0].toUpperCase()}${list.slice(1)} ${named.length === 1 ? "is" : "are"} incomplete and not in History.${
    others ? ` ${others} other unfinished operation(s) were kept.` : ""
  }`;
}

export interface AppNoticesProps {
  progress: ProgressUpdate | null;
  isVerifyingAll: boolean;
  isScanning: boolean;
  activeTab: ActiveTab;
  statusBanner: StatusBanner | null;
  setStatusBanner: Dispatch<SetStateAction<StatusBanner | null>>;
  bannerScope: BannerScope;
  projectView: boolean;
  busy: boolean;
  vaultState: VaultState | null;
  managedBlockReason: string | undefined;
  missingConnections: string[];
  navigate: (tab: ActiveTab) => void;
  onCancelOperation: () => void;
  onReattachWorkingFolder: () => void;
}

/** Operation progress, the status banner and the project integrity notices at the top of main. */
export function AppNotices({
  progress,
  isVerifyingAll,
  isScanning,
  activeTab,
  statusBanner,
  setStatusBanner,
  bannerScope,
  projectView,
  busy,
  vaultState,
  managedBlockReason,
  missingConnections,
  navigate,
  onCancelOperation,
  onReattachWorkingFolder,
}: AppNoticesProps) {
  return (
    <>
      {progress &&
      (isVerifyingAll || (isScanning && activeTab !== "changes")) ? (
        <div className="global-feedback">
          <OperationProgress
            progress={progress}
            onCancel={onCancelOperation}
          />
        </div>
      ) : null}
      {statusBanner && (projectView || bannerScope === "workspace") ? (
        <StatusDock
          banner={statusBanner}
          setStatusBanner={setStatusBanner}
          projectView={projectView}
          busy={busy}
          onReattachWorkingFolder={onReattachWorkingFolder}
        />
      ) : null}
      {projectView && vaultState ? (
        <div className="global-integrity">
          <IntegrityNotice state={vaultState} />
          {vaultState.incompleteAttempts.length ? (
            <Notice>
              {unfinishedText(vaultState)}{" "}
              <button
                className="text-button"
                disabled={busy}
                onClick={() => navigate("diagnostics")}
              >
                Review in Settings
              </button>
            </Notice>
          ) : null}
          {managedBlockReason ? (
            <Notice type="error">{managedBlockReason}</Notice>
          ) : null}
          {missingConnections.length ? (
            <Notice>
              Reconnect the workspace to find these case folders:{" "}
              {missingConnections.join(", ")} before saving or creating
              cases.{" "}
              Missing or moved folders stay disconnected until they are back where cAdtree expects them.
              <button
                className="text-button"
                disabled={busy}
                onClick={onReattachWorkingFolder}
              >
                Reconnect workspace
              </button>
            </Notice>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

const AUTO_DISMISS_MIN_MS = 6000;
const AUTO_DISMISS_MAX_MS = 20000;
/** Reading time per character, so a longer notice stays up longer. */
const AUTO_DISMISS_PER_CHAR_MS = 60;
/** Matches the collapse transition on `.app-status-feedback.leaving`. */
export const STATUS_FADE_MS = 300;

/**
 * How long a status notice stays before it fades out on its own, or null when it
 * stays until closed: errors, and any notice that shows a button to act on.
 */
export function statusBannerAutoDismissMs(
  banner: StatusBanner,
  projectView: boolean,
): number | null {
  if (banner.type === "error") return null;
  if (projectView && (banner.action || banner.copyFolder)) return null;
  return Math.min(
    AUTO_DISMISS_MAX_MS,
    Math.max(AUTO_DISMISS_MIN_MS, banner.message.length * AUTO_DISMISS_PER_CHAR_MS),
  );
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The status notice, docked in the page flow at the top of the content so it never
 * covers a form. Success and info notices fade out after a reading time (paused
 * while pointed at, focused or while the tab is hidden); errors and notices with
 * a button stay until closed and are scrolled into view if they appear off screen.
 */
function StatusDock({
  banner,
  setStatusBanner,
  projectView,
  busy,
  onReattachWorkingFolder,
}: {
  banner: StatusBanner;
  setStatusBanner: Dispatch<SetStateAction<StatusBanner | null>>;
  projectView: boolean;
  busy: boolean;
  onReattachWorkingFolder: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pageHidden, setPageHidden] = useState(
    () => typeof document !== "undefined" && document.hidden,
  );
  const [leaving, setLeaving] = useState<StatusBanner | null>(null);
  const autoDismissMs = statusBannerAutoDismissMs(banner, projectView);
  const paused = hovered || focused || pageHidden;

  useEffect(() => {
    const update = () => setPageHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  // A notice that waits for the user is brought into view when it appears off screen.
  useEffect(() => {
    if (autoDismissMs !== null) return;
    const element = ref.current;
    if (!element || element.getBoundingClientRect().top >= 0) return;
    element.scrollIntoView?.({
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [banner, autoDismissMs]);

  useEffect(() => {
    if (autoDismissMs === null || paused || leaving === banner) return;
    const timer = setTimeout(() => setLeaving(banner), autoDismissMs);
    return () => clearTimeout(timer);
  }, [banner, autoDismissMs, paused, leaving]);

  useEffect(() => {
    if (leaving !== banner) return;
    const timer = setTimeout(
      () => setStatusBanner((current) => (current === banner ? null : current)),
      prefersReducedMotion() ? 0 : STATUS_FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [leaving, banner, setStatusBanner]);

  return (
    <div
      ref={ref}
      className={`global-feedback app-status-feedback${leaving === banner ? " leaving" : ""}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setFocused(false);
      }}
    >
      <div className="app-status-feedback-inner">
        <Notice type={banner.type} onDismiss={() => setStatusBanner(null)}>
          <MessageLines text={banner.message} />
          {banner.action && projectView ? (
            <>{" "}<button
              className="text-button"
              disabled={busy}
              onClick={() => {
                const { run } = banner.action!;
                setStatusBanner(null);
                run();
              }}
            >
              {banner.action.label}
            </button></>
          ) : null}
          {banner.copyFolder && projectView ? (
            <>{" "}<CopyFolderPathButton
              label={banner.copyFolder.label}
              resolve={banner.copyFolder.resolve}
              className="text-button"
            /></>
          ) : null}
          {banner.type === "error" && banner.reconnect && projectView ? (
            <button
              className="text-button"
              disabled={busy}
              onClick={onReattachWorkingFolder}
            >
              Reconnect workspace
            </button>
          ) : null}
          {banner.detail ? (
            <details className="disclosure technical-details">
              <summary>Technical details</summary>
              <p className="file-path">{banner.detail}</p>
            </details>
          ) : null}
        </Notice>
      </div>
    </div>
  );
}
