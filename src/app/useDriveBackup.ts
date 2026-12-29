import { useEffect, useRef, useState } from "react";
import type { AccountUser } from "../auth/firebase-auth";
import {
  type DriveAdapter,
  resolveDriveAdapter,
} from "../backup/drive-adapter";
import {
  type BackupProgress,
  type DriveBackupSummary,
  type HomeBackupPlan,
  type HomeBackupResult,
  NoProjectToBackUpError,
  UnsavedChangesBackupError,
  backupHomeToDrive,
  inspectHomeForBackup,
  leftOutSentence,
  listDriveHomeBackups,
  restoreHomeFromDrive,
} from "../backup/drive-backup-service";
import {
  type DriveAuthAdapter,
  type DriveAuthState,
  DriveOfflineError,
  DriveTokenExpiredError,
  isDriveAuthCancelled,
  resolveDriveAuthAdapter,
} from "../backup/google-drive-auth";
import { throwIfCancelled } from "../engine/copy-service";
import { RealFileSystemAdapter } from "../engine/fs-adapter";
import type { HomeState } from "../engine/home-service";
import { rememberHome, type RememberedHome } from "../engine/idb-store";
import { whileWriting } from "../engine/locks";
import { isEffectivelyEmpty } from "../engine/scanner";
import { pickDirectory } from "../utils/folder-access";
import { normalizeFolderPath } from "../utils/folder-path";
import { presentPathBudgetError } from "../utils/path-budget-message";
import { rememberFolderAddress } from "../components/FolderAddressDialog";

export type DriveBackupTab = "backup" | "restore";

export interface UseDriveBackupArgs {
  authUser: AccountUser | null;
  signInAvailable: boolean;
  home: HomeState | null;
  driveAuth?: DriveAuthAdapter;
  driveAdapter?: DriveAdapter;
  onHomeRestored: (
    homeState: HomeState,
    root: RealFileSystemAdapter,
    address: string,
    message: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
}

export function useDriveBackup({
  authUser,
  signInAvailable,
  home,
  driveAuth: explicitDriveAuth,
  driveAdapter: explicitDriveAdapter,
  onHomeRestored,
}: UseDriveBackupArgs) {
  const driveAuthRef = useRef<DriveAuthAdapter | null>(null);
  if (!driveAuthRef.current || explicitDriveAuth) {
    driveAuthRef.current = resolveDriveAuthAdapter(explicitDriveAuth);
  }
  const driveAuth = driveAuthRef.current;

  const driveClientRef = useRef<DriveAdapter | null>(null);
  if (!driveClientRef.current || explicitDriveAdapter) {
    driveClientRef.current = resolveDriveAdapter(
      () => driveAuth.getAccessToken(),
      () => driveAuth.invalidateToken(),
      explicitDriveAdapter,
    );
  }
  const driveClient = driveClientRef.current;

  const [driveAuthState, setDriveAuthState] = useState<DriveAuthState>(() =>
    driveAuth.getState(),
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DriveBackupTab>("backup");
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [plan, setPlan] = useState<HomeBackupPlan | null>(null);
  const [backupResult, setBackupResult] = useState<HomeBackupResult | null>(null);
  // Damage leaves no project to back up: waits for the user to confirm or cancel.
  const [noProjects, setNoProjects] = useState<NoProjectToBackUpError | null>(null);
  const [backups, setBackups] = useState<DriveBackupSummary[] | null>(null);
  const [selectedBackupId, setSelectedBackupId] = useState<string | null>(null);
  const [restoreFolder, setRestoreFolder] = useState<RealFileSystemAdapter | null>(null);
  const [restoreAddress, setRestoreAddress] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const prevUidRef = useRef<string | null>(authUser?.uid ?? null);
  const prevHomeIdRef = useRef<string | null>(home?.identity.homeId ?? null);
  const shownPhaseRef = useRef<BackupProgress["phase"] | null>(null);
  const pendingProgressRef = useRef<BackupProgress | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearProgressThrottle = () => {
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = null;
    pendingProgressRef.current = null;
    shownPhaseRef.current = null;
  };

  const reportProgress = (p: BackupProgress) => {
    if (!mountedRef.current) return;
    if (p.phase !== shownPhaseRef.current) {
      clearProgressThrottle();
      shownPhaseRef.current = p.phase;
      setProgress(p);
      return;
    }
    pendingProgressRef.current = p;
    progressTimerRef.current ??= setTimeout(() => {
      progressTimerRef.current = null;
      const latest = pendingProgressRef.current;
      pendingProgressRef.current = null;
      if (latest && mountedRef.current) setProgress(latest);
    }, 100);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearProgressThrottle();
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => driveAuth.subscribe(setDriveAuthState), [driveAuth]);

  // Sign-out or account change: abort uploads, clear in-memory token, clear resumable sessions,
  // and leave both Google Drive and local files untouched.
  useEffect(() => {
    const nextUid = authUser?.uid ?? null;
    if (nextUid === prevUidRef.current) return;
    prevUidRef.current = nextUid;
    abortRef.current?.abort();
    abortRef.current = null;
    driveClient.clearResumableSessions?.();
    void driveAuth.disconnect();
    setConnecting(false);
    setBusy(false);
    setProgress(null);
    setError(null);
    setTokenExpired(false);
    setPlan(null);
    setBackupResult(null);
    setNoProjects(null);
    setBackups(null);
    setSelectedBackupId(null);
    setRestoreFolder(null);
    setRestoreAddress("");
    if (!nextUid) {
      setModalOpen(false);
    }
  }, [authUser, driveAuth, driveClient]);

  // Abort active home backup/inspection and clear plan/result when switching homes (M8).
  useEffect(() => {
    const nextHomeId = home?.identity.homeId ?? null;
    if (nextHomeId === prevHomeIdRef.current) return;
    prevHomeIdRef.current = nextHomeId;
    if (activeTab === "restore") {
      setModalOpen(false);
      setRestoreFolder(null);
      setRestoreAddress("");
    }
    abortRef.current?.abort();
    abortRef.current = null;
    driveClient.clearResumableSessions?.();
    clearProgressThrottle();
    setBusy(false);
    setProgress(null);
    setPlan(null);
    setBackupResult(null);
    setNoProjects(null);
    setError(null);
  }, [home, driveClient, activeTab]);

  const driveBackupAvailable = !driveAuth.unavailable && signInAvailable;

  const beginAbortable = () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return controller;
  };

  const applyError = (err: unknown) => {
    if (!mountedRef.current) return;
    if (err instanceof DOMException && err.name === "AbortError") {
      setError("Cancelled. Your local files and existing Drive backups were left untouched.");
      return;
    }
    if (err instanceof DriveTokenExpiredError) {
      setTokenExpired(true);
      setError(err.message);
      return;
    }
    if (err instanceof DriveOfflineError) {
      setError(err.message);
      return;
    }
    const presented = presentPathBudgetError(err);
    setError(presented instanceof Error ? presented.message : String(presented));
  };

  const refreshPlan = async () => {
    if (!home) {
      setPlan(null);
      return;
    }
    const targetHomeId = home.identity.homeId;
    const controller = beginAbortable();
    setBusy(true);
    setError(null);
    // A re-check describes the home as it is now, not the last run.
    setBackupResult(null);
    setNoProjects(null);
    try {
      const next = await inspectHomeForBackup(home.root, {
        signal: controller.signal,
        onProgress: reportProgress,
      });
      if (mountedRef.current && prevHomeIdRef.current === targetHomeId) {
        setPlan(next);
      }
    } catch (err) {
      if (prevHomeIdRef.current === targetHomeId) {
        applyError(err);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      clearProgressThrottle();
      if (mountedRef.current && prevHomeIdRef.current === targetHomeId) {
        setBusy(false);
        setProgress(null);
      }
    }
  };

  const loadBackups = async () => {
    const controller = beginAbortable();
    setBusy(true);
    setError(null);
    try {
      const list = await listDriveHomeBackups(driveClient, { signal: controller.signal });
      if (!mountedRef.current) return;
      setBackups(list);
      const restorable = list.filter((b) => !b.nothingToRestore);
      if (!restorable.some((b) => b.folderId === selectedBackupId)) {
        setSelectedBackupId(restorable[0]?.folderId ?? null);
      }
    } catch (err) {
      applyError(err);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  };

  const openBackupModal = (tab: DriveBackupTab = home ? "backup" : "restore") => {
    if (!authUser || !driveBackupAvailable) return;
    driveAuth.preload?.();
    setError(null);
    setTokenExpired(false);
    setBackupResult(null);
    setNoProjects(null);
    setActiveTab(tab);
    setModalOpen(true);
    if (driveAuth.getState().connected) {
      if (tab === "backup" && home) void refreshPlan();
      else if (tab === "restore") void loadBackups();
    }
  };

  const closeBackupModal = () => {
    if (busy || connecting) return;
    setModalOpen(false);
    setError(null);
  };

  const switchTab = (tab: DriveBackupTab) => {
    if (busy || connecting) return;
    setActiveTab(tab);
    setError(null);
    setBackupResult(null);
    setNoProjects(null);
    if (!driveAuth.getState().connected) return;
    if (tab === "backup" && home) void refreshPlan();
    if (tab === "restore") void loadBackups();
  };

  const connectDrive = async () => {
    if (!authUser || connecting || busy) return;
    setConnecting(true);
    setError(null);
    try {
      await driveAuth.connect({
        loginHint: authUser.email ?? undefined,
      });
      if (!mountedRef.current) return;
      setTokenExpired(false);
      if (activeTab === "backup" && home) {
        void refreshPlan();
      } else if (activeTab === "restore") {
        void loadBackups();
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (isDriveAuthCancelled(err)) {
        setError("Google Drive connection was cancelled.");
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) setConnecting(false);
    }
  };

  const disconnectDrive = async () => {
    if (busy || connecting) return;
    abortRef.current?.abort();
    abortRef.current = null;
    driveClient.clearResumableSessions?.();
    await driveAuth.disconnect();
    if (!mountedRef.current) return;
    setTokenExpired(false);
    setError(null);
    setBackups(null);
    setBackupResult(null);
    setNoProjects(null);
  };

  const startBackup = async ({ withoutProjects = false } = {}) => {
    if (!home || busy || connecting) return;
    if (!driveAuth.getState().connected) {
      setTokenExpired(true);
      setError("Connect Google Drive first to start backing up.");
      return;
    }
    const targetHomeId = home.identity.homeId;
    const controller = beginAbortable();
    setBusy(true);
    setError(null);
    setBackupResult(null);
    setNoProjects(null);
    try {
      const freshPlan = await inspectHomeForBackup(home.root, {
        signal: controller.signal,
        onProgress: reportProgress,
      });
      if (mountedRef.current && prevHomeIdRef.current === targetHomeId) {
        setPlan(freshPlan);
      }
      // Home-level records upload outside the per-project locks, so the whole backup counts as a write.
      const result = await whileWriting(() =>
        backupHomeToDrive({
          homeRoot: home.root,
          drive: driveClient,
          plan: freshPlan,
          signal: controller.signal,
          onProgress: reportProgress,
          withoutProjects,
        }),
      );
      if (mountedRef.current && prevHomeIdRef.current === targetHomeId) {
        setBackupResult(result);
      }
    } catch (err) {
      if (prevHomeIdRef.current === targetHomeId) {
        if (err instanceof NoProjectToBackUpError) {
          if (mountedRef.current) setNoProjects(err);
        } else {
          // Nothing else can go up either, so the screen must not offer to back up the rest.
          if (err instanceof UnsavedChangesBackupError && err.unavailable.length > 0) {
            if (mountedRef.current) setPlan((p) => p && { ...p, nothingElseToBackUp: true });
          }
          applyError(err);
        }
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      clearProgressThrottle();
      if (mountedRef.current && prevHomeIdRef.current === targetHomeId) {
        setBusy(false);
        setProgress(null);
      }
    }
  };

  const cancelWithoutProjects = () => setNoProjects(null);

  const pickRestoreFolder = async () => {
    if (busy || connecting) return;
    setError(null);
    try {
      const handle = await pickDirectory("readwrite");
      const adapter = new RealFileSystemAdapter(handle);
      if ((await adapter.requestPermission("readwrite")) !== "granted") {
        throw new Error(
          "Read/write folder access was denied. Allow local folder access and choose an empty folder again.",
        );
      }
      if (!isEffectivelyEmpty(await adapter.listEntries())) {
        throw new Error(
          `Folder "${adapter.name}" is not empty. Choose a new empty folder for the restored cAdtree home.`,
        );
      }
      setRestoreFolder(adapter);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setError("Folder selection was cancelled.");
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const startRestore = async () => {
    if (busy || connecting || !restoreFolder || !selectedBackupId) return;
    const chosen = backups?.find((b) => b.folderId === selectedBackupId);
    if (!chosen) {
      setError("Select a backed-up home to restore.");
      return;
    }
    if (!driveAuth.getState().connected) {
      setTokenExpired(true);
      setError("Connect Google Drive first to restore.");
      return;
    }
    let normalizedAddress = "";
    try {
      normalizedAddress = normalizeFolderPath(restoreAddress);
      if (!normalizedAddress) {
        throw new Error(
          "Enter the empty destination folder's full absolute address so cAdtree can check Windows' 240-character path limit before restoring.",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }

    const controller = beginAbortable();
    setBusy(true);
    setError(null);
    const current = () => mountedRef.current && abortRef.current === controller;
    try {
      restoreFolder.setAddress?.(normalizedAddress);
      const result = await restoreHomeFromDrive({
        drive: driveClient,
        backup: chosen,
        destinationRoot: restoreFolder,
        destinationAddress: normalizedAddress,
        existingOpenHomeRoot: home?.root ?? null,
        signal: controller.signal,
        onProgress: reportProgress,
      });
      throwIfCancelled(controller.signal);

      const whole = !result.unfinished && !result.statusUnreadable && result.leftOut.length === 0;
      const notes: string[] = [
        `Restored "${result.homeState.identity.name}" from Google Drive and verified ${
          whole ? "all saved versions" : "the saved versions it restored"
        }.`,
      ];
      if (result.unfinished) {
        notes.push("The last backup did not finish, so projects or versions may be missing.");
      }
      if (result.leftOut.length > 0) {
        notes.push(
          `It came from a partial backup. ${result.leftOut.map(leftOutSentence).join(" ")}`,
        );
      }
      if (result.notRestored.length > 0) {
        notes.push(
          `Only part of these is on Google Drive, so they were not restored: ${result.notRestored.join(", ")}.`,
        );
      }
      if (result.statusUnreadable) {
        notes.push(
          "cAdtree could not read the record of what the last backup left out, so something may be missing.",
        );
      }
      try {
        await rememberFolderAddress(
          result.homeState.identity.homeId,
          normalizedAddress,
          restoreFolder.handle,
        );
        const binding: RememberedHome = {
          homeId: result.homeState.identity.homeId,
          name: result.homeState.identity.name,
          rootHandle: restoreFolder.handle,
        };
        if (!controller.signal.aborted) await rememberHome(binding);
      } catch {
        notes.push(
          "This browser could not save the restored home in your remembered list. Use \"Open my cAdtree home\" if needed later.",
        );
      }

      throwIfCancelled(controller.signal);
      // The files are restored. A skipped or failed open must not suggest restoring again.
      const opened = await onHomeRestored(
        result.homeState,
        restoreFolder,
        normalizedAddress,
        notes.join(" "),
        controller.signal,
      ).catch(() => false);
      if (!current()) return;
      setRestoreFolder(null);
      setRestoreAddress("");
      if (opened) setModalOpen(false);
      else {
        const action = home ? "choose Switch home, then Add existing home" : "use Add existing home or Open my cAdtree home";
        setError(`Restore finished in "${restoreFolder.name}", but the home did not open. Close this dialog, ${action} and select that folder.\n${notes.join(" ")}`);
      }
    } catch (err) {
      if (current()) {
        let nonEmpty = false;
        try {
          nonEmpty = !isEffectivelyEmpty(await restoreFolder.listEntries());
        } catch {
          nonEmpty = true;
        }
        if (!current()) return;
        applyError(err);
        if (nonEmpty) {
          const baseMessage =
            controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")
              ? "Restore cancelled."
              : err instanceof DriveTokenExpiredError || err instanceof DriveOfflineError
                ? err.message
                : (presentPathBudgetError(err) instanceof Error
                    ? (presentPathBudgetError(err) as Error).message
                    : String(err));
          setError(
            `${baseMessage} Some files may already be in "${restoreFolder.name}". Choose a new empty folder to try again.`,
          );
          setRestoreFolder(null);
          setRestoreAddress("");
        }
      }
    } finally {
      if (current()) {
        abortRef.current = null;
        clearProgressThrottle();
        setBusy(false);
        setProgress(null);
      }
    }
  };

  const cancelOperation = () => {
    abortRef.current?.abort();
  };

  return {
    driveBackupAvailable,
    driveAuthState,
    modalOpen,
    activeTab,
    connecting,
    busy,
    progress,
    error,
    tokenExpired,
    plan,
    backupResult,
    noProjects,
    cancelWithoutProjects,
    backups,
    selectedBackupId,
    setSelectedBackupId,
    restoreFolder,
    restoreAddress,
    setRestoreAddress,
    openBackupModal,
    closeBackupModal,
    switchTab,
    connectDrive,
    disconnectDrive,
    refreshPlan,
    loadBackups,
    startBackup,
    pickRestoreFolder,
    startRestore,
    cancelOperation,
  };
}
