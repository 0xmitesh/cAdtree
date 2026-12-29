import { isEffectivelyEmpty } from "./engine/scanner";
import { useEffect, useRef, useState } from "react";
import {
  type FileSystemDirectoryAdapter,
  RealFileSystemAdapter,
} from "./engine/fs-adapter";
import {
  rememberWorkspace,
  getRememberedWorkspace,
  type RememberedWorkspace,
  rememberHome,
  getRememberedHome,
  findRememberedHome,
  listRememberedHomes,
  getWorkspacePath,
  type RememberedHome,
  bindWorkspacePathToRoot,
} from "./engine/idb-store";
import type { AuthAdapter } from "./auth/firebase-auth";
import type { DriveAdapter } from "./backup/drive-adapter";
import type { DriveAuthAdapter } from "./backup/google-drive-auth";
import { accountLabel } from "./components/AccountControls";
import { DriveBackupModal } from "./components/DriveBackupModal";
import {
  resolveWorkingFilePath,
  resolveWorkingFolderPath,
} from "./engine/path-shortcuts";
import { pathBudgetWarnSentence } from "./utils/path-budget-message";
import {
  rememberFolderAddress,
  type HomeAddress,
} from "./components/FolderAddressDialog";
import { FilePathShortcutsProvider } from "./components/FilePathShortcuts";
import { joinAddress } from "./engine/path-budget";
import { enableComponentTracking } from './engine/component-identity';
import { requestApplicationWriteAccess } from "./engine/application-service";
import { caseOpenBlock } from "./engine/case-lifecycle";
import { type WorkingFolderBindings } from "./engine/branch-state";
import { applyKnownDamage } from "./engine/content-check";
import {
  MAIN_BRANCH_ID,
  type ScanResult,
  type VaultState,
} from "./engine/types";
import { useViewHistory, type AppView, type ProjectView } from "./utils/view-history";
import { useSidebarWidth } from "./components/SidebarResize";
import { assertFolderAccess, pickDirectory, FolderAccessError } from "./utils/folder-access";
import { WorkspaceProjectsView } from "./components/WorkspaceProjectsView";
import { HomeWorkspacesView } from "./components/HomeWorkspacesView";
import type { WorkspaceTreeProps } from "./components/WorkspaceTree";
import {
  createHome,
  openHome,
  checkHomeFolder,
  createHomeWorkspace,
  bringWorkspaceIntoHome,
  type HomeState,
  type HomeWorkspaceEntry,
} from "./engine/home-service";
import { resolveHomeFilePath } from "./engine/path-shortcuts";
import type { CaptureDraft } from "./components/ChangesCaptureView";
import {
  openWorkspace,
  createProject,
  importProject,
  resolveManagedProject,
  type WorkspaceState,
  type ManagedProject,
  type WorkspaceProjectEntry,
} from "./engine/workspace-service";
import { AppDialogs } from "./app/AppDialogs";
import { AppNotices } from "./app/AppNotices";
import { refreshGuidesAfter, workspaceGuideTargets } from "./app/offline-guide-refresh";
import { NavigationRail } from "./app/NavigationRail";
import { ProjectViews } from "./app/ProjectViews";
import { useAuthSession } from "./app/useAuthSession";
import { useAutoRefresh } from "./app/useAutoRefresh";
import { useLeaveWarning } from "./app/useLeaveWarning";
import { useApplicationActions } from "./app/useApplicationActions";
import { useDiscardActions } from "./app/useDiscardActions";
import { useGetVersionActions } from "./app/useGetVersionActions";
import { useBranchActions } from "./app/useBranchActions";
import { useCaptureActions } from "./app/useCaptureActions";
import { useDiagnosticsActions } from "./app/useDiagnosticsActions";
import { useOperation } from "./app/useOperation";
import { useReferenceActions } from "./app/useReferenceActions";
import { useReviewActions } from "./app/useReviewActions";
import { useHomes } from "./app/useHomes";
import { reloadPlace, rememberPlace } from "./app/tab-session";
import { useDriveBackup } from "./app/useDriveBackup";
import { HomeSwitcher } from "./components/HomeSwitcher";
import type {
  ActiveTab,
  Context,
  PendingHome,
  StatusBanner,
} from "./app/types";
import {
  PROJECT_NEEDS_ATTENTION,
  ProjectRenamedNotice,
  type OpenProjectLookup,
  isProjectBlocked,
  locateProjectById,
  renamedNotice,
} from "./app/project-lookup";

export default function App({
  auth,
  driveAuth,
  driveAdapter,
}: {
  auth?: AuthAdapter;
  driveAuth?: DriveAuthAdapter;
  driveAdapter?: DriveAdapter;
} = {}) {
  const sidebar = useSidebarWidth();
  useLeaveWarning();
  const [home, setHome] = useState<HomeState | null>(null);
  const [homeKey, setHomeKey] = useState<string>();
  const [reload] = useState(reloadPlace);
  const [reopening, setReopening] = useState(Boolean(reload));
  const [pendingResume, setPendingResume] = useState<RememberedHome>();
  const [rememberedHome, setRememberedHome] = useState<RememberedHome | null>(
    null,
  );
  const [homeView, setHomeView] = useState(true);
  const [introView, setIntroView] = useState(false);
  const [pendingHome, setPendingHome] = useState<PendingHome | null>(null);
  const [homeAddress, setHomeAddress] = useState<HomeAddress | null>(null);
  const homeAddressCache = useRef<HomeAddress[]>([]);
  const cacheHomeAddress = (address: HomeAddress) => {
    // Lets the adapter (and its workspace/project children) explain a path-too-long failure with the real path.
    address.root.setAddress?.(address.path);
    homeAddressCache.current = [
      ...homeAddressCache.current.filter((item) => item.root !== address.root),
      address,
    ];
    setHomeAddress(address);
  };
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [learningOpen, setLearningOpen] = useState(false);
  const [managedWorkspaceKey, setManagedWorkspaceKey] = useState<string | null>(
    null,
  );
  const draftCache = useRef(new Map<string, CaptureDraft>());
  const branchContexts = useRef(new Map<string, string>());
  // Typed notes and open cases of the homes left in this tab. Copies of a home share every ID, so they are kept by folder.
  const parkedHomes = useRef<
    {
      root: FileSystemDirectoryAdapter;
      drafts: Map<string, CaptureDraft>;
      branches: Map<string, string>;
    }[]
  >([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>("connect");
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  useEffect(() => {
    if (workspace && managedWorkspaceKey)
      setHome((previous) =>
        previous
          ? {
              ...previous,
              workspaces: previous.workspaces.map((e) =>
                e.key === managedWorkspaceKey ? { ...e, workspace } : e,
              ),
            }
          : null,
      );
  }, [workspace, managedWorkspaceKey]);
  const [managedProject, setManagedProject] = useState<ManagedProject | null>(
    null,
  );
  const [rememberedWorkspace, setRememberedWorkspace] =
    useState<RememberedWorkspace | null>(null);
  const [convenienceEpoch, setConvenienceEpoch] = useState(0);
  const [projectSession, setProjectSession] = useState(0);
  // Set when the open project can't be re-found by its ID (gone, or copied so the ID is shared): read-only.
  const [projectUnavailable, setProjectUnavailable] = useState<string | null>(null);
  const [vaultDir, setVaultDir] = useState<FileSystemDirectoryAdapter | null>(
    null,
  );
  const [workingFolders, setWorkingFolders] = useState<WorkingFolderBindings>(
    {},
  );
  const [workingDir, setWorkingDir] =
    useState<FileSystemDirectoryAdapter | null>(null);
  const [vaultState, setVaultState] = useState<VaultState | null>(null);
  const [activeBranchId, setActiveBranchId] = useState(MAIN_BRANCH_ID);
  // The one "Show hidden cases" switch for History and every Explorer. Session only, off by default;
  // WorkspaceTree turns it off when no hidden case is left.
  const [showHiddenCases, setShowHiddenCases] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  // The last check of the files failed (quiet "Couldn't check files" line); cleared by the next successful scan.
  const [checkFailed, setCheckFailed] = useState(false);

  // Called here so its auth subscription effect keeps its place among App's effects.
  const {
    authState,
    authStateRef,
    accountDialog,
    setAccountDialog,
    signOutPending,
    handleRequestSignOut,
    openAccount,
    handleContinueWithGoogle,
    handleSubmitEmailAuth,
    handleForgotPassword,
    signInAvailable,
  } = useAuthSession({
    auth,
    // Declared below by useOperation; read only after this render.
    setBannerScope: (scope) => setBannerScope(scope),
    setStatusBanner: (banner) => setStatusBanner(banner),
  });

  // The browser remembers the last home and workspace, signed in or not.
  useEffect(() => {
    let cancelled = false;
    void getRememberedWorkspace().then((value) => {
      if (!cancelled) setRememberedWorkspace(value);
    });
    void getRememberedHome()
      .then(async (value) => {
        if (cancelled) return;
        if (!reload) {
          setRememberedHome(value);
          return;
        }
        const entries = await listRememberedHomes();
        if (cancelled || operationRef.current) return;
        const entry = entries.find(e => e.key === reload.homeKey && e.homeId === reload.homeId);
        if (!entry) {
          setStatusBanner({ type: "error", message: "This browser no longer remembers that home. Choose its folder again." });
          return;
        }
        const saved = { ...reload, homeId: entry.homeId, name: entry.name, rootHandle: entry.rootHandle };
        setRememberedHome(saved);
        setPendingResume(saved);
        await connectHome(false, saved, "reload");
      })
      .catch(() => {
        if (!cancelled && reload)
          setStatusBanner({ type: "error", message: "This browser could not read its list of homes. Choose the folder again." });
      })
      .finally(() => { if (!cancelled) setReopening(false); });
    return () => {
      cancelled = true;
    };
  }, []);

  // Declared here so its unmount effect keeps its place among App's effects.
  const {
    bannerScope,
    setBannerScope,
    operation,
    progress,
    statusBanner,
    setStatusBanner,
    operationRef,
    backgroundRef,
    contextVersion,
    perform,
    handleCancelOperation,
  } = useOperation({
    activeTab,
  });

  const pickFolder = async (mode: "read" | "readwrite") => new RealFileSystemAdapter(await pickDirectory(mode));
  const applyVaultState = (next: VaultState) => {
    setVaultState((previous) => {
      if (previous?.project.projectId !== next.project.projectId) return next;
      // Keeps a content check's result across a re-read. A damaged record is always taken from disk.
      return {
        ...next,
        revisions: next.revisions.map((revision) => {
          const checked = previous.revisions.find(
            (old) => old.manifest.revisionId === revision.manifest.revisionId,
          );
          return revision.integrityStatus === "manifest_verified" &&
            checked &&
            (checked.integrityStatus === "objects_verified" || checked.damagedFiles) &&
            checked.manifest.manifestPayloadSha256 ===
              revision.manifest.manifestPayloadSha256 &&
            checked.completion.manifestSha256 ===
              revision.completion.manifestSha256
            ? checked
            : revision;
        }),
      };
    });
  };
  const persistWorkspace = async (
    current: WorkspaceState,
    project?: { path: string; id: string },
    branchId?: string,
    currentHome = home,
  ) => {
    if (!(current.root instanceof RealFileSystemAdapter)) return "";
    const value = {
      workspaceId: current.identity.workspaceId,
      name: current.identity.name,
      rootHandle: current.root.handle,
      // The path is informational; the project is recognised by its ID.
      projectPath: project?.path,
      projectId: project?.id,
      activeBranchId: branchId,
    };
    setRememberedWorkspace(value);
    if (project && branchId)
      branchContexts.current.set(
        `${current.identity.workspaceId}:${project.id}`,
        branchId,
      );
    try {
      await rememberWorkspace(value);
      const registered = currentHome?.workspaces.find(
        (e) => e.workspaceId === current.identity.workspaceId && e.workspace,
      );
      if (
        currentHome &&
        registered?.workspace &&
        (await registered.workspace.root.isSameEntry(current.root)) &&
        currentHome.root instanceof RealFileSystemAdapter
      ) {
        const binding = {
          homeId: currentHome.identity.homeId,
          name: currentHome.identity.name,
          rootHandle: currentHome.root.handle,
          workspaceId: current.identity.workspaceId,
          projectPath: project?.path,
          projectId: project?.id,
          projectName: project && current.projects.find(entry => entry.projectId === project.id)?.name,
          activeBranchId: branchId,
        };
        setHomeKey(await rememberHome(binding));
        setRememberedHome(binding);
      }
      return "";
    } catch (error) {
      return `Browser convenience data could not be saved (${error instanceof Error ? error.message : String(error)}). Your project is on disk; select the workspace once after reopening.`;
    }
  };
  const leaveProject = () => {
    contextVersion.current++;
    setCheckFailed(false);
    setLearningOpen(false);
    setManagedProject(null);
    setProjectUnavailable(null);
    setVaultState(null);
    setVaultDir(null);
    setWorkingFolders({});
    setWorkingDir(null);
    setScanResult(null);
    setActiveBranchId(MAIN_BRANCH_ID);
    setActiveTab("connect");
    setStatusBanner(null);
  };
  const allWorkspaces = () => {
    if (operationRef.current) return;
    setStatusBanner(null);
    setHomeView(true);
    setIntroView(false);
    setLearningOpen(false);
    setExplorerOpen(false);
  };
  const switchHomeMemory = async (root: FileSystemDirectoryAdapter) => {
    if (!home || (await home.root.isSameEntry(root))) return;
    let next: (typeof parkedHomes.current)[number] | undefined;
    for (const parked of parkedHomes.current)
      if (await parked.root.isSameEntry(root)) next = parked;
    // Finish all lookups before the caller commits the switch with the rest of the view.
    return () => {
      parkedHomes.current = [
        ...parkedHomes.current.filter((parked) => parked !== next),
        { root: home.root, drafts: draftCache.current, branches: branchContexts.current },
      ];
      draftCache.current = next?.drafts ?? new Map();
      branchContexts.current = next?.branches ?? new Map();
    };
  };
  const installHome = async (
    next: HomeState,
    root: RealFileSystemAdapter,
    path: string,
    context: Pick<Context, "current" | "signal">,
    saved?: RememberedHome,
    warning = "",
  ) => {
    const switchMemory = await switchHomeMemory(root);
    if (!context.current() || context.signal.aborted) return false;
    const binding = {
      homeId: next.identity.homeId,
      name: next.identity.name,
      rootHandle: root.handle,
      workspaceId: saved?.workspaceId,
      projectPath: saved?.projectPath,
      projectId: saved?.projectId,
      projectName: saved?.projectName,
      activeBranchId: saved?.activeBranchId,
    };
    let key: string | undefined;
    try {
      key = await rememberHome(binding);
    } catch {
      warning +=
        " Home access could not be remembered. Select the folder again after reopening.";
    }
    if (!context.current() || context.signal.aborted) return false;
    refreshGuidesAfter({ homeRoot: root });
    switchMemory?.();
    leaveProject();
    setWorkspace(null);
    setManagedWorkspaceKey(null);
    cacheHomeAddress({ homeId: next.identity.homeId, root, path });
    setHome(next);
    setHomeView(true);
    setIntroView(false);
    setPendingHome(null);
    setPendingResume(undefined);
    setHomeKey(key);
    setRememberedHome(binding);
    setBannerScope("workspace");
    setStatusBanner(warning ? { type: "info", message: warning } : null);
    return true;
  };
  const connectHome = async (create: boolean, saved?: RememberedHome, resume?: "reload" | "continue") => {
    await perform(
      "connect",
      async (context) => {
        const fromReload = !!(resume && saved && reload && "homeKey" in saved && saved.homeKey === reload.homeKey);
        const returning = fromReload && (resume === "reload" || pendingResume === saved);
        const unavailable = (message: string) => {
          if (returning && context.current() && !context.signal.aborted) setPendingResume(undefined);
          return new Error(message);
        };
        assertFolderAccess();
        // Start the picker in the user action; perform owns connection errors.
        let root: RealFileSystemAdapter;
        if (saved) {
          root = new RealFileSystemAdapter(saved.rootHandle);
        } else {
          try {
            root = await pickFolder("readwrite");
          } catch (error: unknown) {
            if (error instanceof DOMException && error.name === "AbortError")
              throw new Error(
                create
                  ? "Folder selection was cancelled. Choose an empty dedicated folder, suggested name Cadtree, to create your cAdtree home."
                  : "Folder selection was cancelled. Choose your existing cAdtree home folder to continue.",
              );
            throw error;
          }
        }
        const permission = resume === "reload"
          ? await root.queryPermission("readwrite")
          : await root.requestPermission("readwrite");
        if (resume === "reload" && permission === "prompt") return;
        if (permission !== "granted")
          throw new FolderAccessError("Read/write folder access was denied. Allow local folder access in your browser site settings, then reconnect your cAdtree home.");
        if (create) {
          if (!isEffectivelyEmpty(await root.listEntries()))
            throw new Error(
              "Choose an empty dedicated folder, suggested name Cadtree. Use Open cAdtree home for a recognized existing home.",
            );
          if (context.current())
            setPendingHome({
              root,
              create,
              saved,
              requestId: crypto.randomUUID(),
            });
          return;
        }
        let next: HomeState;
        try {
          next = await openHome(root);
        } catch (error: unknown) {
          if (!saved) throw error;
          const state = await checkHomeFolder(root, saved.homeId);
          if (state === "unavailable")
            throw unavailable(
              `cAdtree cannot find the home "${saved.name}". Its folder may have been moved, renamed or deleted, or its drive is not connected. Nothing was changed.`,
            );
          if (state === "unreadable")
            throw unavailable(
              `cAdtree cannot read the home record of "${saved.name}", which may be missing or damaged. Nothing was changed.`,
            );
          throw error;
        }
        if (saved && next.identity.homeId !== saved.homeId)
          throw unavailable(
            `This folder now holds a different home, not "${saved.name}". To use it, add this folder as an existing home. Nothing was changed.`,
          );
        // A chosen folder that is already listed is the same home: keep its place in the list and where the user was.
        let known = saved;
        let notice = "";
        if (!saved) {
          const listed = await findRememberedHome(root.handle).catch(() => undefined);
          if (listed?.homeId === next.identity.homeId) {
            known = listed;
            notice = `"${listed.name}" is already in your list of homes, so it was not added twice.`;
          }
        }
        let path = "";
        for (const address of [...homeAddressCache.current].reverse()) {
          if (
            address.homeId === next.identity.homeId &&
            (await root.isSameEntry(address.root))
          ) {
            path = address.path;
            break;
          }
        }
        if (!path) {
          try {
            path = await getWorkspacePath(
              next.identity.homeId,
              root.handle,
            );
          } catch {
            /* Required entry also works with session-only preferences. */
          }
        }
        if (!context.current()) return;
        if (resume && saved?.workspaceId && saved.projectId) {
          const listed = await findRememberedHome(root.handle);
          if (!listed || listed.homeId !== saved.homeId || (fromReload && listed.key !== reload?.homeKey))
            throw unavailable("This browser no longer remembers that home. Choose its folder again.");
          const chosen = next.workspaces.find(e => e.workspaceId === saved.workspaceId && e.workspace);
          if (!chosen?.workspace)
            throw unavailable(next.workspaces.find(e => e.workspaceId === saved.workspaceId)?.issues.join(" ") ||
              "Workspace is unavailable. No folder was recreated.");
          const current = chosen.workspace;
          const found = locateProjectById(current, saved.projectId, saved.projectPath ?? "");
          if (found.kind === "unavailable") throw unavailable(found.reason);
          const project = await resolveManagedProject(current.root, found.project.record.containerPath);
          if (project.record.projectId !== saved.projectId || project.record.workspaceId !== saved.workspaceId)
            throw unavailable(PROJECT_NEEDS_ATTENTION);
          if (!context.current()) return;
          const message = saved.projectPath && found.renamed ? renamedNotice(project) : "";
          await activateManaged(current, project, context, message, saved.activeBranchId, undefined, {
            home: next, tab: returning ? reload?.tab : undefined, returning,
            unavailable,
            install: () => {
              setPendingResume(undefined);
              if (path) cacheHomeAddress({ homeId: saved.homeId, root, path });
              setHomeKey(listed.key);
              setHome(next);
              setWorkspace(current);
              setManagedWorkspaceKey(chosen.key);
            },
          });
        } else if (path) await installHome(next, root, path, context, known, notice);
        else
          setPendingHome({
            root,
            next,
            create,
            saved: known,
            requestId: crypto.randomUUID(),
          });
      },
    );
  };
  const completeHomeSetup = async (path: string) => {
    if (!pendingHome) return;
    const selected = pendingHome;
    await perform(
      "connect",
      async (context) => {
        if ((await selected.root.requestPermission("readwrite")) !== "granted")
          throw new Error("Grant access to complete home setup.");
        const next = selected.next
          ? await openHome(selected.root)
          : await createHome(selected.root);
        if (
          selected.next &&
          next.identity.homeId !== selected.next.identity.homeId
        )
          throw new Error(
            "The cAdtree home changed during setup. Select the intended home again.",
          );
        // Retain the published identity for retries; no user files are removed on cancellation.
        if (context.current()) setPendingHome({ ...selected, next });
        const warning = await rememberFolderAddress(
          next.identity.homeId,
          path,
          selected.root.handle,
        );
        if (context.current())
          await installHome(next, selected.root, path, context, selected.saved, warning);
      },
      true,
    );
  };
  const openHomeEntry = async (entry: HomeWorkspaceEntry) => {
    if (!home) return;
    await perform(
      "connect",
      async (context) => {
        if ((await home.root.requestPermission("readwrite")) !== "granted")
          throw new FolderAccessError("Reconnect the cAdtree home to renew access.");
        const next = await openHome(home.root);
        if (next.identity.homeId !== home.identity.homeId)
          throw new Error(
            "The cAdtree home changed. Open the intended home again.",
          );
        const chosen = next.workspaces.find((e) => e.key === entry.key);
        if (context.current()) setHome(next);
        if (!chosen?.workspace)
          throw new Error(
            chosen?.issues.join(" ") ||
              "Workspace is unavailable. No folder was recreated.",
          );
        if (!context.current()) return;
        leaveProject();
        setHomeView(false);
        setWorkspace(chosen.workspace);
        setManagedWorkspaceKey(chosen.key);
        await persistWorkspace(chosen.workspace);
      },
      true,
    );
  };
  const addHomeWorkspace = async (name?: string) => {
    if (!home) throw new Error("Choose a cAdtree home first.");
    // Only await when the prompt is needed: the folder picker below must still start inside the click.
    if (!budgetHomeAddress()) await ensureHomeAddress("home");
    return await perform(
      "connect",
      async (context) => {
        try {
          // The picker is part of this operation: keep account changes deferred
          // until the import has finished using the initiating account's scope.
          const source =
            name === undefined
              ? await pickFolder("read").catch((error) => {
                  if (error instanceof DOMException && error.name === "AbortError")
                    return null;
                  throw error;
                })
              : undefined;
          // Closing the folder window is not a failure: the caller keeps its instructions open.
          if (source === null) return false;
          if (source && (await source.requestPermission("read")) !== "granted")
            throw new Error(
              "Grant access to inspect and copy the existing workspace.",
            );
          const result = source
            ? await bringWorkspaceIntoHome(home.root, source, {
                expectedHomeId: home.identity.homeId,
                signal: context.signal,
                onProgress: context.progress,
                budget: { homeAddress: budgetHomeAddress() },
              })
            : await createHomeWorkspace(home.root, name!, {
                expectedHomeId: home.identity.homeId,
                signal: context.signal,
                onProgress: context.progress,
                budget: { homeAddress: budgetHomeAddress() },
              });
          // The workspace is published: update the home's Index. A copied workspace carries its old Maps, so
          // rewrite those too (the engine skips projects that are not writable).
          refreshGuidesAfter({
            homeRoot: home.root,
            projects: source ? workspaceGuideTargets(result.workspace) : undefined,
          });
          const next = await openHome(home.root);
          if (!context.current()) return;
          if (source instanceof RealFileSystemAdapter) {
            // Keep the retained original's optional absolute path tied to that root,
            // including if its copied descendant is later opened through compatibility mode.
            try {
              await bindWorkspacePathToRoot(
                result.workspace.identity.workspaceId,
                source.handle,
              );
            } catch {
              /* Convenience storage does not control publication. */
            }
          }
          // My workspaces keeps the last project in memory; a new workspace must not open it.
          leaveProject();
          setHome(next);
          setWorkspace(result.workspace);
          setHomeView(false);
          setManagedWorkspaceKey(
            next.workspaces.find((e) => e.directory === result.directory)!.key,
          );
          setStatusBanner({
            type: "success",
            message: `${source ? "Copy ready and checked. Continue working in" : "Created workspace at"} ${home.root.name}/${result.directory}/. ${source ? "The original workspace was left unchanged; keep working only in this copy." : ""} ${pathBudgetWarnSentence(result.pathBudget)}`.trim(),
          });
          await persistWorkspace(result.workspace, undefined, undefined, next);
        } catch (error) {
          const next = await openHome(home.root);
          if (
            context.current() &&
            next.identity.homeId === home.identity.homeId
          )
            setHome(next);
          throw error;
        }
      },
      true,
    );
  };
  // Shows the open project as it was just read from disk. The read-only reason and the records it is about
  // change together, so no screen shows older history under a newer warning. It never writes and unblocks nothing.
  // Returns the case now shown (undefined if the operation was replaced first): callers go on with that one.
  const showProjectRead = async (
    context: Context,
    project: ManagedProject,
    branchId = activeBranchId,
  ) => {
    // Damage an earlier content check found is read again, as when the project is opened.
    const state = await applyKnownDamage(project.vaultDir, project.vaultState, context.signal);
    if (!context.current()) return;
    // A damaged case record takes its case out of the list: show Main, as opening the project again does.
    const shown = state.branches.some((branch) => branch.branchId === branchId)
      ? branchId
      : MAIN_BRANCH_ID;
    setManagedProject(project);
    applyVaultState(state);
    setWorkingFolders(project.workingFolders);
    if (shown !== branchId) setActiveBranchId(shown);
    setWorkingDir(project.workingFolders[shown] ?? null);
    // A project that must stay read-only shows no earlier check of the files, the same as when it is opened.
    if (isProjectBlocked(project)) setScanResult(null);
    return shown;
  };
  // Re-find the open project by its ID (a rename in Explorer or Finder changes only its location).
  // A rename is rebound in memory; none, several or duplicate copies make the project read-only. Never writes.
  const refindOpenProject = async (
    context: Context,
    prescanned?: WorkspaceState,
    // open: the project as the caller last read it. reshow: show the read even when nothing is wrong
    // (Reconnect, Reset). remember: store where a renamed project was found.
    {
      open = managedProject,
      reshow = false,
      remember = true,
    }: { open?: ManagedProject | null; reshow?: boolean; remember?: boolean } = {},
  ): Promise<OpenProjectLookup | null> => {
    if (!open || !workspace) return null;
    const current = prescanned ?? (await openWorkspace(workspace.root));
    const found = locateProjectById(
      current,
      open.record.projectId,
      open.record.containerPath,
    );
    if (!context.current()) return found;
    setWorkspace(current);
    if (found.kind === "unavailable") {
      setProjectUnavailable(found.reason);
      return found;
    }
    setProjectUnavailable(null);
    const { project, renamed } = found;
    // Damage that appeared, or was put right, is shown at once, not at the next open.
    if (!reshow && !renamed && !isProjectBlocked(project) && !isProjectBlocked(open)) return found;
    const shown = await showProjectRead(context, project);
    if (shown === undefined || (!reshow && !renamed)) return found;
    setVaultDir(project.vaultDir);
    setScanResult(null);
    if (reshow) setCheckFailed(false);
    if (renamed && remember)
      void persistWorkspace(
        current,
        { path: project.record.containerPath, id: project.record.projectId },
        shown,
      );
    return found;
  };
  // Run before every write: a project that was renamed, removed or duplicated while open must not be written to.
  // A rename is rebound, then the operation stops so nothing lands in a location the user didn't see.
  // This is a check before the write, not a lock: it can't stop a rename or copy made in Finder or Explorer
  // during the write itself. The stale browser handle failing is the backstop for that.
  const assertProjectWritable = async (
    context: Context,
    readOnlyOperation = false,
    open?: ManagedProject,
  ): Promise<ManagedProject | null> => {
    const found = await refindOpenProject(context, undefined, { open });
    if (!found) return null;
    if (found.kind === "unavailable") throw new Error(found.reason);
    if (found.renamed)
      throw new ProjectRenamedNotice(
        readOnlyOperation
          ? renamedNotice(found.project)
          : `${renamedNotice(found.project)} Nothing was written. Try again to continue at the new location.`,
      );
    return found.project;
  };
  const refreshWorkspace = async () => {
    if (!workspace) return;
    await perform("connect", async (context) => {
      if ((await workspace.root.requestPermission("readwrite")) !== "granted")
        throw new FolderAccessError("Reconnect the workspace to renew its permission.");
      const current = await openWorkspace(workspace.root);
      if (context.current()) setWorkspace(current);
      if (managedProject) {
        const found = await refindOpenProject(context, current, { reshow: true });
        if (found?.kind === "ok" && found.renamed && context.current())
          setStatusBanner({ type: "info", message: renamedNotice(found.project) });
      }
    });
  };
  const activateManaged = async (
    current: WorkspaceState,
    project: ManagedProject,
    context: Context,
    message = "",
    requestedBranchId?: string,
    copyFolder?: StatusBanner["copyFolder"],
    resume?: { home: HomeState; tab?: ProjectView; returning: boolean; install: () => void; unavailable: (message: string) => Error },
    tree?: { home: HomeState; workspaceKey: string },
  ) => {
    if (!context.current()) return;
    if (requestedBranchId) {
      // A hidden case opens read-only; only unreadable lifecycle records stop it.
      const openBlock = caseOpenBlock(project.vaultState, requestedBranchId);
      if (openBlock) throw resume ? resume.unavailable(openBlock) : new Error(openBlock);
    }
    if (
      requestedBranchId &&
      !project.vaultState.branches.some(
        (branch) => branch.branchId === requestedBranchId,
      )
    )
      throw resume ? resume.unavailable("This case is no longer available. Open the home and choose another case.")
        : new Error("This case is no longer available. Return to the workspace and try again.");
    const preferred =
      requestedBranchId ??
      branchContexts.current.get(
        `${current.identity.workspaceId}:${project.record.projectId}`,
      ) ??
      (rememberedWorkspace?.workspaceId === current.identity.workspaceId &&
      rememberedWorkspace.projectId === project.record.projectId
        ? rememberedWorkspace.activeBranchId
        : rememberedHome?.workspaceId === current.identity.workspaceId &&
            rememberedHome.projectId === project.record.projectId
          ? rememberedHome.activeBranchId
          : MAIN_BRANCH_ID);
    const branchId = project.vaultState.branches.some(
      (branch) => branch.branchId === preferred,
    )
      ? preferred!
      : MAIN_BRANCH_ID;
    // Switching case inside the open project keeps the page the user is on; opening a project starts at its default.
    const keepTab =
      projectView &&
      managedProject?.record.projectId === project.record.projectId &&
      workspace?.identity.workspaceId === current.identity.workspaceId;
    const checked = await applyKnownDamage(project.vaultDir, project.vaultState);
    const switchMemory = resume && await switchHomeMemory(resume.home.root);
    if (!context.current() || context.signal.aborted) return;
    switchMemory?.();
    resume?.install();
    if (tree) {
      setHome(tree.home);
      setWorkspace(current);
      setManagedWorkspaceKey(tree.workspaceKey);
      setHomeView(false);
    }
    installProject(
      checked,
      project.vaultDir,
      project.workingFolders,
      branchId,
      keepTab,
    );
    setManagedProject(project);
    setProjectUnavailable(null);
    setBannerScope("project");
    if (resume) {
      branchContexts.current.set(`${current.identity.workspaceId}:${project.record.projectId}`, branchId);
      setHomeView(false);
      setIntroView(false);
      if (resume.tab) setActiveTab(resume.tab);
    }
    // A reload must not replace the last project another tab chose in IndexedDB.
    const warning = resume?.returning ? "" : await persistWorkspace(
      current,
      { path: project.record.containerPath, id: project.record.projectId },
      branchId,
      resume?.home,
    );
    if (project.ready && !project.issues.length) {
      try {
        await scan(
          project.vaultDir,
          project.workingFolders,
          branchId,
          context,
          { root: current.root, path: project.record.containerPath, projectId: project.record.projectId },
        );
      } catch (error) {
        message += ` Checking your files failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    if (context.current())
      setStatusBanner(
        message.trim() || warning.trim() || copyFolder
          ? {
              type: "info",
              message: `${message} ${warning}`.trim(),
              ...(copyFolder ? { copyFolder } : {}),
            }
          : null,
      );
  };
  const openManaged = async (entry: WorkspaceProjectEntry) => {
    if (!workspace) return;
    await perform(
      "connect",
      async (context) => {
        const current = await openWorkspace(workspace.root);
        if (context.current()) setWorkspace(current);
        // Copies that share a project identity are read-only and never opened (same rule as the tree).
        const fresh = current.projects.find(
          (project) => project.containerPath === entry.containerPath,
        );
        if (
          !fresh?.project ||
          fresh.status === "duplicate" ||
          fresh.projectId !== entry.projectId
        )
          throw new Error(PROJECT_NEEDS_ATTENTION);
        await activateManaged(
          current,
          await resolveManagedProject(workspace.root, fresh.containerPath),
          context,
        );
      },
      true,
    );
  };
  const openTreeProject: WorkspaceTreeProps["onProject"] = async (
    homeWorkspace,
    entry,
    branchId,
  ) => {
    await perform(
      "connect",
      async (context) => {
        if (!home) throw new Error("Open a cAdtree home first.");
        if ((await home.root.requestPermission("readwrite")) !== "granted")
          throw new FolderAccessError("Reconnect the cAdtree home to renew access.");
        const discovered = await openHome(home.root);
        if (discovered.identity.homeId !== home.identity.homeId)
          throw new Error("The cAdtree home changed. Reopen it.");
        const chosen = discovered.workspaces.find(
          (item) => item.key === homeWorkspace.key,
        );
        if (
          !chosen?.workspace ||
          chosen.workspaceId !== homeWorkspace.workspaceId
        )
          throw new Error(
            "This workspace is unavailable. Return to the home page to see its connections.",
          );
        const current = chosen.workspace;
        const fresh = current.projects.find(
          (project) => project.containerPath === entry.containerPath,
        );
        if (
          !fresh?.project ||
          fresh.status === "duplicate" ||
          fresh.projectId !== entry.projectId
        )
          throw new Error(PROJECT_NEEDS_ATTENTION);
        const project = await resolveManagedProject(
          current.root,
          fresh.containerPath,
        );
        if (
          branchId &&
          !project.vaultState.branches.some(
            (branch) => branch.branchId === branchId,
          )
        )
          throw new Error(
            "This case is no longer available. Return to the workspace and try again.",
          );
        await activateManaged(current, project, context, "", branchId, undefined, undefined,
          { home: discovered, workspaceKey: homeWorkspace.key });
      },
      true,
    );
  };
  // Absolute addresses for the engine's path budget check. Unknown (undefined) means "unchecked".
  // Read the cache ref (not render state) so an address saved a moment ago by the prompt below is seen.
  const cachedHomeAddress = (): HomeAddress | undefined =>
    home
      ? [...homeAddressCache.current].reverse().find((a) => a.homeId === home.identity.homeId)
      : undefined;
  const budgetHomeAddress = (): string | undefined => cachedHomeAddress()?.path || undefined;
  const budgetWorkspaceAddress = async (): Promise<string | undefined> => {
    const base = budgetHomeAddress();
    const address = cachedHomeAddress();
    if (!base || !home || !workspace || !address) return undefined;
    const relative = await address.root.resolveRelativePath(workspace.root);
    return relative && relative.length === 1 ? joinAddress(base, relative[0]) : undefined;
  };
  // Live addresses for the name hints in the create dialogs (nothing is written; undefined = unknown).
  const [workspaceBudgetAddress, setWorkspaceBudgetAddress] = useState<string | undefined>();
  useEffect(() => {
    let cancelled = false;
    budgetWorkspaceAddress().then(
      (address) => { if (!cancelled) setWorkspaceBudgetAddress(address); },
      () => { if (!cancelled) setWorkspaceBudgetAddress(undefined); },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home, homeAddress, workspace]);
  // Required prompt: a home with no saved address is asked once before the next create/import.
  const [addressPrompt, setAddressPrompt] = useState<{ resolve: (saved: boolean) => void } | null>(null);
  const addressPromptRef = useRef<{ resolve: (saved: boolean) => void } | null>(null);
  const settleAddressPrompt = (saved: boolean) => {
    const pending = addressPromptRef.current;
    addressPromptRef.current = null;
    setAddressPrompt(null);
    pending?.resolve(saved);
  };
  // Home changed, signed out or unmounted: a pending prompt is cancelled and nothing is written.
  const settlePromptRef = useRef(settleAddressPrompt);
  settlePromptRef.current = settleAddressPrompt;
  useEffect(() => {
    settlePromptRef.current(false);
  }, [home?.identity.homeId]);
  useEffect(() => () => settlePromptRef.current(false), []);
  const ensureHomeAddress = async (scope: "home" | "workspace") => {
    if (!home || budgetHomeAddress()) return;
    // A workspace that is not directly under the home cannot be measured, so it never prompts.
    if (scope === "workspace") {
      if (!workspace) return;
      const relative = await home.root.resolveRelativePath(workspace.root);
      if (!relative || relative.length !== 1) return;
    }
    // A newer prompt replaces an older one: settle the old one as cancelled so nothing hangs.
    settleAddressPrompt(false);
    const saved = await new Promise<boolean>((resolve) => {
      const entry = { resolve };
      addressPromptRef.current = entry;
      setAddressPrompt(entry);
    });
    if (!saved)
      throw new Error("Nothing was created. cAdtree needs your cAdtree home address to keep paths within Windows' limit.");
  };
  const saveHomeAddressFromPrompt = async (path: string) => {
    if (!home || !addressPrompt) return;
    const warning = await rememberFolderAddress(
      home.identity.homeId,
      path,
      home.root instanceof RealFileSystemAdapter ? home.root.handle : undefined,
    );
    cacheHomeAddress({ homeId: home.identity.homeId, root: home.root, path });
    if (warning) {
      setBannerScope("workspace");
      setStatusBanner({ type: "info", message: warning });
    }
    settleAddressPrompt(true);
  };
  const addManagedProject = async (
    name: string,
    source?: FileSystemDirectoryAdapter,
  ) => {
    if (!workspace) throw new Error("Choose a workspace first.");
    await ensureHomeAddress("workspace");
    await perform(
      "connect",
      async (context) => {
        const options = {
          signal: context.signal,
          onProgress: context.progress,
          budget: { workspaceAddress: await budgetWorkspaceAddress() },
        };
        const project = source
          ? await importProject(workspace.root, source, name, options)
          : await createProject(workspace.root, name, options);
        // Created, imported or adopted: write the project's Map and update the home's Index.
        refreshGuidesAfter({
          project: { workspaceRoot: workspace.root, containerPath: project.record.containerPath },
          homeRoot: home?.root,
        });
        if (!context.current()) return;
        const current = {
          ...workspace,
          projects: [
            ...workspace.projects,
            {
              containerPath: project.record.containerPath,
              projectId: project.record.projectId,
              name: project.record.name,
              status: "ready" as const,
              issues: [],
              project,
            },
          ],
        };
        setWorkspace(current);
        await activateManaged(
          current,
          project,
          context,
          (source
            ? `Continue working in this copy: ${current.root.name}/${project.workingPaths[MAIN_BRANCH_ID]}. The original "${source.name}" was left unchanged and is not tracked by this project. Open the new copy in the app you use and check its references. Save the first version yourself.`
            : `Created project "${project.record.name}". Put your files in ${current.root.name}/${project.workingPaths[MAIN_BRANCH_ID]}/. cAdtree checks that folder when you come back to this tab or window; save your first version when you are ready.`) + (pathBudgetWarnSentence(project.pathBudget) ? ` ${pathBudgetWarnSentence(project.pathBudget)}` : ""),
          undefined,
          {
            label: "Copy Main folder path",
            resolve: () =>
              resolveProjectWorkingFolder(current, project, MAIN_BRANCH_ID),
          },
        );
      },
      true,
    );
  };
  const { scan, autoScanCurrent, handleScanCurrent, handleCaptureRevision } = useCaptureActions({
    vaultDir,
    workingDir,
    workingFolders,
    activeBranchId,
    managedProject,
    workspace,
    homeRoot: home?.root ?? null,
    authStateRef,
    scanResult,
    perform,
    assertProjectWritable,
    refindOpenProject,
    projectUnavailable,
    showProjectRead,
    applyVaultState,
    setScanResult,
    setCheckFailed,
    setStatusBanner,
  });
  const homes = useHomes({ home, rememberedHome, setRememberedHome });
  const driveBackup = useDriveBackup({
    authUser: authState.user,
    signInAvailable,
    home,
    driveAuth,
    driveAdapter,
    onHomeRestored: async (restoredHome, root, address, message, signal) => {
      return installHome(restoredHome, root, address, { signal, current: () => !operationRef.current }, undefined, message);
    },
  });
  // Quiet refresh of the page on screen: on focus, and after Apply or Bring back (see useAutoRefresh).
  const { checking: isChecking, request: requestAutoRefresh } = useAutoRefresh({
    backgroundRef,
    operationRef,
    contextVersion,
    dialogOpen: Boolean(pendingHome || addressPrompt || learningOpen || explorerOpen || accountDialog || homes.homesOpen || driveBackup.modalOpen),
    run: async (context) => {
      // Reads only: access that is gone is left to the Reconnect path, never asked for here.
      if (homeView) {
        if (introView || !home) return;
        if ((await home.root.queryPermission("read")) !== "granted") return;
        const next = await openHome(home.root);
        if (next.identity.homeId === home.identity.homeId && context.current()) setHome(next);
        return;
      }
      if (projectView) return autoScanCurrent(context);
      if (!workspace) return;
      if ((await workspace.root.queryPermission("read")) !== "granted") return;
      const current = await openWorkspace(workspace.root);
      if (!context.current()) return;
      setWorkspace(current);
      if (managedProject) {
        const found = await refindOpenProject(context, current);
        // A rename made in Explorer or Finder is worth saying once; everything else stays quiet.
        if (found?.kind === "ok" && found.renamed && context.current()) {
          setBannerScope("workspace");
          setStatusBanner({ type: "info", message: renamedNotice(found.project) });
        }
      }
    },
  });
  // Install a project only after all explicit connections have passed identity checks.
  const installProject = (
    state: VaultState,
    vault: FileSystemDirectoryAdapter,
    folders: WorkingFolderBindings,
    branchId: string,
    keepTab = false,
  ) => {
    setProjectSession((previous) => previous + 1);
    setCheckFailed(false);
    setVaultDir(vault);
    setVaultState(state);
    setWorkingFolders(folders);
    setActiveBranchId(branchId);
    setWorkingDir(folders[branchId] ?? null);
    setScanResult(null);
    if (!keepTab) setActiveTab(state.revisions.length ? "history" : "changes");
  };
  const {
    applicationOptions,
    handleApplyAndSave,
    handleRecoverApplication,
    handleSaveNow,
    handleDontSave,
    notSavedReasons,
    bringBackRequest,
    capturePrefill,
  } = useApplicationActions({
    vaultDir,
    vaultState,
    workingDir,
    workingFolders,
    activeBranchId,
    managedProject,
    workspace,
    homeRoot: home?.root ?? null,
    perform,
    assertProjectWritable,
    applyVaultState,
    requestAutoRefresh,
    setStatusBanner,
  });
  const { reviewDiscard, handleDiscard, discardBlock } = useDiscardActions({
    vaultDir,
    vaultState,
    workingDir,
    workingFolders,
    activeBranchId,
    managedProject,
    workspace,
    perform,
    assertProjectWritable,
    applyVaultState,
    requestAutoRefresh,
    setStatusBanner,
    // Called only after a discard, when the resolver below exists.
    projectFolderResolver: (relative) => projectFolderResolver(relative),
  });
  const getVersionActions = useGetVersionActions({
    vaultDir,
    workingDir,
    workingFolders,
    activeBranchId,
    managedProject,
    workspace,
    perform,
    assertProjectWritable,
    applicationOptions,
    applyVaultState,
    requestAutoRefresh,
    setStatusBanner,
  });
  const {
    handleSelectBranch,
    handleCaseLifecycle,
    handleReattachWorkingFolder,
    handleCreateBranch,
  } = useBranchActions({
    vaultDir,
    vaultState,
    workingFolders,
    activeBranchId,
    managedProject,
    workspace,
    homeRoot: home?.root ?? null,
    operationRef,
    contextVersion,
    perform,
    assertProjectWritable,
    scan,
    applicationOptions,
    applyVaultState,
    persistWorkspace,
    refreshWorkspace,
    ensureHomeAddress,
    budgetWorkspaceAddress,
    setManagedProject,
    setWorkingFolders,
    setWorkingDir,
    setActiveBranchId,
    setScanResult,
    setStatusBanner,
  });
  const { handleAddReferences, handleStopApplyingReference } = useReferenceActions({
    vaultDir,
    vaultState,
    managedProject,
    workspace,
    authStateRef,
    perform,
    assertProjectWritable,
    applyVaultState,
    setStatusBanner,
  });
  const { handleExportForReview, handleRetrieveReference } = useReviewActions({
    vaultDir,
    vaultState,
    workingFolders,
    managedProject,
    workspace,
    perform,
    assertProjectWritable,
  });
  const {
    handleVerifySingleRevisionObjects,
    handleCopies,
    handleVerifyAllObjects,
    handleResetConnections,
  } = useDiagnosticsActions({
    vaultDir,
    vaultState,
    homeAddressCache,
    perform,
    assertProjectWritable,
    refindOpenProject,
    applyVaultState,
    setHomeAddress,
    setConvenienceEpoch,
    setRememberedWorkspace,
    setRememberedHome,
    setVaultState,
    setActiveTab,
    setStatusBanner,
  });
  const busy = operation !== null;
  const isScanning = operation === "scan";
  const isCapturing = operation === "capture";
  const isVerifyingAll = operation === "verify";
  const isCreatingBranch = operation === "branch";
  const navigate = (tab: ActiveTab) => {
    if (!operationRef.current) {
      // A status banner belongs to the page where it was raised: it does not follow the user to another one.
      if (tab !== activeTab) setStatusBanner(null);
      setActiveTab(tab);
    }
  };
  const missingConnections =
    vaultState?.branches
      .filter((b) => !workingFolders[b.branchId])
      .map((b) => b.name) ?? [];
  const managedBlockReason = managedProject && projectUnavailable
    ? `This project is read-only. ${projectUnavailable} What is shown here was read earlier and may be out of date.`
    : managedProject && (!managedProject.ready || managedProject.issues.length)
      ? `This project is read-only. ${managedProject.issues.join(" ")}`
      : undefined;
  const projectView =
    !homeView && activeTab !== "connect" && Boolean(vaultState && vaultDir);
  const mainRef = useRef<HTMLElement>(null);
  const focusAfterReload = useRef(Boolean(reload));
  useEffect(() => {
    if (reopening || !focusAfterReload.current) return;
    focusAfterReload.current = false;
    if (projectView && document.activeElement === document.body)
      mainRef.current?.focus({ preventScroll: true });
  }, [reopening, projectView]);
  useEffect(() => {
    // A second reload must still find this tab's place during discovery or a permission prompt.
    if (reopening || (pendingResume && rememberedHome === pendingResume && !home && !introView)) return;
    rememberPlace(projectView && homeKey && home && workspace && managedProject && rememberedHome ? {
      homeKey, homeId: home.identity.homeId, workspaceId: workspace.identity.workspaceId,
      projectId: managedProject.record.projectId, projectName: managedProject.record.name,
      projectPath: managedProject.record.containerPath, activeBranchId, tab: activeTab as ProjectView,
    } : null);
  }, [projectView, homeKey, home, workspace, managedProject, activeBranchId, activeTab, rememberedHome,
    reopening, pendingResume, introView]);
  const view: AppView = homeView
    ? introView || !home ? { view: "intro" } : { view: "workspaces", homeId: home.identity.homeId }
    : workspace ? {
        homeId: home?.identity.homeId,
        workspaceId: workspace.identity.workspaceId,
        workspaceKey: managedWorkspaceKey,
        ...(projectView && managedProject && vaultState
          ? { view: "project", projectId: vaultState.project.projectId, tab: activeTab as ProjectView }
          : { view: "workspace" }),
      } : { view: "intro" };
  useViewHistory({
    view,
    scope: "local",
    ready: !reopening,
    busy,
    onVisit: async (target) => {
      if (operationRef.current) return false;
      // Back/Forward leaves the page too: its banner stays behind. A visit that cannot move keeps it.
      setLearningOpen(false);
      setExplorerOpen(false);
      if (target.view === "intro") {
        setStatusBanner(null);
        setHomeView(true);
        setIntroView(true);
        return true;
      }
      if (target.homeId !== home?.identity.homeId) return false;
      if (target.view === "workspaces") { allWorkspaces(); return true; }
      const sameWorkspace = target.workspaceId === workspace?.identity.workspaceId && target.workspaceKey === managedWorkspaceKey;
      if (target.view === "workspace" && sameWorkspace) {
        setStatusBanner(null);
        setHomeView(false);
        setActiveTab("connect");
        return true;
      }
      if (target.view === "project" && sameWorkspace && target.projectId === managedProject?.record.projectId && vaultState) {
        setStatusBanner(null);
        setHomeView(false);
        setActiveTab(target.tab);
        return true;
      }
      const entry = home?.workspaces.find(e => e.key === target.workspaceKey && e.workspaceId === target.workspaceId);
      if (target.view === "workspace") {
        if (!entry?.workspace) return false;
        setStatusBanner(null);
        await openHomeEntry(entry);
      } else {
        // A workspace that is no longer in the home cannot be moved to: stay on the current page (and its banner).
        if (!entry?.workspace) return false;
        // Identity is the project ID alone. The folder may have been renamed since this entry was recorded.
        const matches = entry.workspace.projects.filter(
          (p) => p.projectId === target.projectId && p.status !== "incomplete",
        );
        const project = matches.length === 1 ? matches[0] : undefined;
        if (!project?.project || project.status === "duplicate") return false;
        setStatusBanner(null);
        // Reopen other project locations through existing permission and identity validation.
        await openTreeProject(entry, project);
        setActiveTab(target.tab);
      }
      return true;
    },
  });
  const homeEntry = home?.workspaces.find(
    (e) =>
      e.key === managedWorkspaceKey &&
      e.workspace &&
      e.workspaceId === workspace?.identity.workspaceId,
  );
  const shortcutHome = homeEntry ? home : null;
  const workingFileResolver = (branchId: string, path: string) => async () => {
    if (!workspace || !managedProject)
      throw new Error(
        "File path unavailable. Open the project first.",
      );
    const location = await resolveWorkingFilePath(
      workspace.root,
      workspace.identity.workspaceId,
      managedProject.record.containerPath,
      branchId,
      path,
    );
    return shortcutHome && homeEntry?.directory
      ? resolveHomeFilePath(shortcutHome, homeEntry, location)
      : location;
  };
  const resolveProjectWorkingFolder = async (
    targetWorkspace: WorkspaceState,
    targetProject: ManagedProject,
    branchId: string,
  ) => {
    const location = await resolveWorkingFolderPath(
      targetWorkspace.root,
      targetWorkspace.identity.workspaceId,
      targetProject.record.containerPath,
      branchId,
    );
    return shortcutHome && homeEntry?.directory
      ? resolveHomeFilePath(shortcutHome, homeEntry, location)
      : location;
  };
  const workingFolderResolver = (branchId: string) => async () => {
    if (!workspace || !managedProject)
      throw new Error(
        "Folder path unavailable. Open the project first.",
      );
    return resolveProjectWorkingFolder(workspace, managedProject, branchId);
  };
  /** A folder inside the open project (e.g. Discarded/<name>), for Copy path. Read-only. */
  const projectFolderResolver = (relative: string) => async () => {
    if (!workspace || !managedProject)
      throw new Error(
        "Folder path unavailable. Open the project first.",
      );
    const project = await resolveManagedProject(workspace.root, managedProject.record.containerPath);
    if (project.record.workspaceId !== workspace.identity.workspaceId || !project.ready || project.issues.length)
      throw new Error(
        "File path unavailable. Project locations need attention; reconnect the workspace and inspect its connection details.",
      );
    const relativeDirectory = `${project.record.containerPath}/${relative}`;
    try {
      await workspace.root.getDirectory(relativeDirectory.split("/"));
    } catch {
      throw new Error("Folder path unavailable. The folder is missing or cannot be read.");
    }
    const location = {
      workspaceId: workspace.identity.workspaceId,
      relativeDirectory,
      filePath: "folder",
    };
    return shortcutHome && homeEntry?.directory
      ? resolveHomeFilePath(shortcutHome, homeEntry, location)
      : location;
  };
  const treeProps: WorkspaceTreeProps = {
    home,
    workspace: homeView ? null : workspace,
    managedWorkspaceKey: homeView ? null : managedWorkspaceKey,
    projectId: managedProject?.record.projectId,
    activeVault: vaultState,
    activeBranchId,
    projectView,
    busy,
    showHiddenCases,
    onShowHiddenCasesChange: setShowHiddenCases,
    onWorkspace: async (entry) => {
      if (entry.key !== managedWorkspaceKey)
        await openHomeEntry(entry);
      else { setHomeView(false); navigate("connect"); }
      setExplorerOpen(false);
    },
    onProject: async (entry, project, branch) => {
      // A case of the project that is already open is switched in place, on the same page.
      if (
        branch &&
        projectView &&
        project.projectId !== undefined &&
        project.projectId === managedProject?.record.projectId &&
        entry.key === managedWorkspaceKey
      )
        await handleSelectBranch(branch);
      else await openTreeProject(entry, project, branch);
      setExplorerOpen(false);
    },
  };

  // Built here, not in ProjectViews, because they use App's operation and project setters.
  const handleEnableComponentTracking = async () => {
    if (!vaultDir || !workingDir) return;
    await perform('capture', async (context) => {
      await assertProjectWritable(context);
      await requestApplicationWriteAccess(vaultDir, workingDir);
      const updated = await enableComponentTracking(vaultDir);
      if (context.current()) {
        applyVaultState(updated);
        setScanResult(null);
      }
    }, true);
  };
  const handlePrepareWrite =
    managedProject && workspace
      ? async () => {
          await perform(
            "connect",
            async (context) => {
              await assertProjectWritable(context);
              const current = await resolveManagedProject(
                workspace.root,
                managedProject.record.containerPath,
              );
              await showProjectRead(context, current);
              if (isProjectBlocked(current))
                throw new Error(
                  `This project is read-only. ${current.issues.join(" ")}`,
                );
            },
            true,
          );
        }
      : undefined;

  return (
    <FilePathShortcutsProvider
      workspace={workspace}
      home={shortcutHome ?? (homeView ? home : null)}
      contextKey={`${homeView}:${workspace?.identity.workspaceId}:${managedWorkspaceKey}:${managedProject?.record.projectId}:${activeBranchId}`}
      convenienceEpoch={convenienceEpoch}
      homeAddress={homeAddress}
      onHomeAddressChange={cacheHomeAddress}
    >
      <div className="app-shell" style={sidebar.style}>
        <NavigationRail
          sidebar={sidebar}
          home={home}
          workspace={workspace}
          homeView={homeView}
          introView={introView}
          busy={busy}
          activeTab={activeTab}
          vaultState={vaultState}
          scanResult={scanResult}
          treeProps={treeProps}
          navigate={navigate}
          onWordmarkClick={() => {
            if (operationRef.current) return;
            setStatusBanner(null);
            setHomeView(true);
            setIntroView(true);
            setLearningOpen(false);
          }}
          onAllWorkspaces={allWorkspaces}
          accountLabel={accountLabel(authState.user)}
          onAccount={signInAvailable ? openAccount : undefined}
          onBrowseFolders={() => setExplorerOpen(true)}
          onLearn={() => setLearningOpen(true)}
        />
        <div className="workspace-shell">
          {workspace && !homeView ? (
            <div className="shell-top-bar">
              <span className="local-indicator compact-local-indicator">
                <i />
                Local workspace
              </span>
            </div>
          ) : null}
          <main ref={mainRef} tabIndex={-1} id="main-content" aria-busy={busy}>
            <AppNotices
              progress={progress}
              isVerifyingAll={isVerifyingAll}
              isScanning={isScanning}
              activeTab={activeTab}
              statusBanner={statusBanner}
              setStatusBanner={setStatusBanner}
              bannerScope={bannerScope}
              projectView={projectView}
              busy={busy}
              vaultState={vaultState}
              managedBlockReason={managedBlockReason}
              missingConnections={missingConnections}
              navigate={navigate}
              onCancelOperation={handleCancelOperation}
              onReattachWorkingFolder={handleReattachWorkingFolder}
            />
            {reopening && homeView ? (
              <p className="page" role="status">Opening project...</p>
            ) : homeView ? (
              <HomeWorkspacesView
                home={home}
                homeAddress={budgetHomeAddress()}
                intro={introView}
                remembered={rememberedHome}
                homeRows={homes.rows ?? []}
                busy={busy}
                progress={progress}
                onConnect={connectHome}
                onOpenHome={async (saved) => {
                  if (home && (await home.root.isSameEntry(new RealFileSystemAdapter(saved.rootHandle)))) {
                    allWorkspaces();
                    return;
                  }
                  await connectHome(false, saved);
                }}
                onToggleStar={homes.toggleStar}
                onShowHomes={homes.showHomes}
                onContinue={async () => {
                  if (rememberedHome) await connectHome(false, rememberedHome, "continue");
                }}
                onReconnect={async () => {
                  if (home) {
                    allWorkspaces();
                    return;
                  }
                  if (rememberedHome) await connectHome(false, rememberedHome);
                }}
                onCreate={async (name) => void (await addHomeWorkspace(name))}
                onBring={() => addHomeWorkspace()}
                onOpen={openHomeEntry}
                onCancel={handleCancelOperation}
                driveBackupAvailable={driveBackup.driveBackupAvailable}
                signedIn={authState.user !== null}
                onOpenDriveBackup={() => driveBackup.openBackupModal("backup")}
                onOpenRestoreFromDrive={() => driveBackup.openBackupModal("restore")}
                onOpenAccount={signInAvailable ? openAccount : undefined}
              />
            ) : workspace && (activeTab === "connect" || !vaultState || !vaultDir) ? (
              <WorkspaceProjectsView
                onAllWorkspaces={allWorkspaces}
                workspace={workspace}
                workspaceAddress={workspaceBudgetAddress}
                busy={busy}
                progress={progress}
                onCreate={(name) => addManagedProject(name)}
                onImport={(source) => addManagedProject(source.name, source)}
                onOpenProject={openManaged}
                onCancel={handleCancelOperation}
              />
            ) : null}
            {vaultState && vaultDir ? (
              <div hidden={!projectView} key={`${vaultState.project.projectId}:${projectSession}`}>
                <ProjectViews
                  vaultState={vaultState}
                  vaultDir={vaultDir}
                  workingDir={workingDir}
                  activeBranchId={activeBranchId}
                  showHiddenCases={showHiddenCases}
                  onShowHiddenCasesChange={setShowHiddenCases}
                  activeTab={activeTab}
                  managedProject={managedProject}
                  workspace={workspace}
                  managedWorkspaceKey={managedWorkspaceKey}
                  workspaceBudgetAddress={workspaceBudgetAddress}
                  homeRoot={home?.root ?? null}
                  draftCache={draftCache.current}
                  homeKey={homeKey}
                  scanResult={scanResult}
                  isScanning={isScanning}
                  isChecking={isChecking}
                  isCapturing={isCapturing}
                  isVerifyingAll={isVerifyingAll}
                  isCreatingBranch={isCreatingBranch}
                  busy={busy}
                  operation={operation}
                  progress={progress}
                  managedBlockReason={managedBlockReason}
                  missingConnections={missingConnections}
                  navigate={navigate}
                  workingFileResolver={workingFileResolver}
                  workingFolderResolver={workingFolderResolver}
                  handleCancelOperation={handleCancelOperation}
                  handleCaseLifecycle={handleCaseLifecycle}
                  handleReattachWorkingFolder={handleReattachWorkingFolder}
                  handleCreateBranch={handleCreateBranch}
                  handleScanCurrent={handleScanCurrent}
                  checkFailed={checkFailed}
                  handleCaptureRevision={handleCaptureRevision}
                  handleApplyAndSave={handleApplyAndSave}
                  handleRecoverApplication={handleRecoverApplication}
                  handleSaveNow={handleSaveNow}
                  handleDontSave={handleDontSave}
                  notSavedReasons={notSavedReasons}
                  bringBackRequest={bringBackRequest}
                  capturePrefill={capturePrefill}
                  reviewDiscard={reviewDiscard}
                  handleDiscard={handleDiscard}
                  discardBlock={discardBlock}
                  getVersionActions={managedProject && workspace ? getVersionActions : undefined}
                  handleExportForReview={handleExportForReview}
                  handleRetrieveReference={handleRetrieveReference}
                  handleAddReferences={handleAddReferences}
                  handleStopApplyingReference={handleStopApplyingReference}
                  handleVerifySingleRevisionObjects={handleVerifySingleRevisionObjects}
                  handleCopies={handleCopies}
                  handleVerifyAllObjects={handleVerifyAllObjects}
                  handleResetConnections={handleResetConnections}
                  onEnableComponentTracking={handleEnableComponentTracking}
                  onPrepareWrite={handlePrepareWrite}
                />
              </div>
            ) : null}
          </main>
          {homes.homesOpen ? (
            <HomeSwitcher
              rows={homes.loading ? null : homes.rows}
              message={homes.message}
              atHome={homeView && !introView}
              busy={busy}
              onOpen={(saved) => {
                homes.closeHomes();
                void connectHome(false, saved);
              }}
              onToggleStar={(row) => void homes.toggleStar(row)}
              onForget={(row) => void homes.forget(row)}
              onAdd={(create) => {
                homes.closeHomes();
                void connectHome(create);
              }}
              onRestoreFromDrive={
                driveBackup.driveBackupAvailable && authState.user !== null
                  ? () => {
                      homes.closeHomes();
                      driveBackup.openBackupModal("restore");
                    }
                  : undefined
              }
              onClose={homes.closeHomes}
            />
          ) : null}
          {driveBackup.modalOpen && driveBackup.driveBackupAvailable && authState.user ? (
            <DriveBackupModal
              home={home}
              driveAuthState={driveBackup.driveAuthState}
              activeTab={driveBackup.activeTab}
              connecting={driveBackup.connecting}
              busy={driveBackup.busy}
              progress={driveBackup.progress}
              error={driveBackup.error}
              tokenExpired={driveBackup.tokenExpired}
              plan={driveBackup.plan}
              backupResult={driveBackup.backupResult}
              noProjects={driveBackup.noProjects}
              onBackUpWithoutProjects={() => {
                void driveBackup.startBackup({ withoutProjects: true });
              }}
              onCancelWithoutProjects={driveBackup.cancelWithoutProjects}
              backups={driveBackup.backups}
              selectedBackupId={driveBackup.selectedBackupId}
              onSelectBackup={driveBackup.setSelectedBackupId}
              restoreFolder={driveBackup.restoreFolder}
              restoreAddress={driveBackup.restoreAddress}
              onRestoreAddressChange={driveBackup.setRestoreAddress}
              onSwitchTab={driveBackup.switchTab}
              onConnectDrive={() => {
                void driveBackup.connectDrive();
              }}
              onDisconnectDrive={() => {
                void driveBackup.disconnectDrive();
              }}
              onRefreshPlan={() => {
                void driveBackup.refreshPlan();
              }}
              onStartBackup={() => {
                void driveBackup.startBackup();
              }}
              onRefreshBackups={() => {
                void driveBackup.loadBackups();
              }}
              onPickRestoreFolder={() => {
                void driveBackup.pickRestoreFolder();
              }}
              onStartRestore={() => {
                void driveBackup.startRestore();
              }}
              onCancelOperation={driveBackup.cancelOperation}
              onClose={driveBackup.closeBackupModal}
            />
          ) : null}
          <AppDialogs
            busy={busy}
            home={home}
            homeView={homeView}
            vaultState={vaultState}
            treeProps={treeProps}
            pendingHome={pendingHome}
            setPendingHome={setPendingHome}
            connectHome={connectHome}
            setBannerScope={setBannerScope}
            setStatusBanner={setStatusBanner}
            onCompleteHomeSetup={completeHomeSetup}
            addressPrompt={addressPrompt}
            settleAddressPrompt={settleAddressPrompt}
            onSaveHomeAddressFromPrompt={saveHomeAddressFromPrompt}
            learningOpen={learningOpen}
            setLearningOpen={setLearningOpen}
            explorerOpen={explorerOpen}
            setExplorerOpen={setExplorerOpen}
            accountDialog={accountDialog}
            setAccountDialog={setAccountDialog}
            accountUser={authState.user}
            driveBackupAvailable={driveBackup.driveBackupAvailable}
            signOutPending={signOutPending}
            onSignOut={handleRequestSignOut}
            handleContinueWithGoogle={handleContinueWithGoogle}
            handleSubmitEmailAuth={handleSubmitEmailAuth}
            handleForgotPassword={handleForgotPassword}
          />
        </div>
      </div>
    </FilePathShortcutsProvider>
  );
}
