import "../../tests/dom";
import { appBusy, completeHomeAddress } from "../../tests/app-controls";
import {
  createTestAuthController,
  DEFAULT_TEST_USER,
  resetGlobalTestAuth,
} from "../../tests/test-auth";
import { nativeDirectory } from "../../tests/native-fs";
import { indexedDB } from "fake-indexeddb";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import App from "../App";
import { useDriveBackup } from "../app/useDriveBackup";
import { InMemoryDriveAdapter } from "../backup/drive-adapter";
import { backupHomeToDrive, listDriveHomeBackups } from "../backup/drive-backup-service";
import { hashString } from "../engine/hash";
import {
  type DriveAuthAdapter,
  type DriveAuthState,
  createUnavailableDriveAuthAdapter,
} from "../backup/google-drive-auth";
import { InMemoryFileSystemAdapter, RealFileSystemAdapter } from "../engine/fs-adapter";
import { createHome, createHomeWorkspace, openHome, type HomeState } from "../engine/home-service";
import { AccountModal } from "./AccountControls";
import { DriveBackupModal } from "./DriveBackupModal";
import { clearAllConvenienceMetadata } from "../engine/idb-store";
import { captureRevision } from "../engine/revision-service";
import { importProject, managementChecksum } from "../engine/workspace-service";

Object.assign(globalThis, { indexedDB });

function createTestDriveAuth(initialConnected = false) {
  let state: DriveAuthState = {
    connected: initialConnected,
    expiresAt: initialConnected ? Date.now() + 3600_000 : null,
  };
  let token: string | null = initialConnected ? "drive-tok-1" : null;
  let preloadCalls = 0;
  let connectCalls = 0;
  let disconnectCalls = 0;
  const listeners = new Set<(s: DriveAuthState) => void>();
  const publish = () => {
    for (const l of [...listeners]) l({ ...state });
  };

  const adapter: DriveAuthAdapter = {
    getState: () => ({ ...state }),
    subscribe(listener) {
      listeners.add(listener);
      listener({ ...state });
      return () => listeners.delete(listener);
    },
    preload() {
      preloadCalls++;
    },
    async connect() {
      connectCalls++;
      token = `drive-tok-${connectCalls}`;
      state = { connected: true, expiresAt: Date.now() + 3600_000 };
      publish();
      return token;
    },
    getAccessToken: () => token,
    invalidateToken() {
      token = null;
      state = { connected: false, expiresAt: null };
      publish();
    },
    async disconnect() {
      disconnectCalls++;
      token = null;
      state = { connected: false, expiresAt: null };
      publish();
    },
  };

  return {
    adapter,
    getPreloadCalls: () => preloadCalls,
    getConnectCalls: () => connectCalls,
    getDisconnectCalls: () => disconnectCalls,
  };
}

async function createSampleHomeOnDisk() {
  const homeRoot = new InMemoryFileSystemAdapter("Studio Home");
  const created = await createHome(homeRoot);
  const ws = await createHomeWorkspace(homeRoot, "Client X", {
    expectedHomeId: created.identity.homeId,
  });
  const src = new InMemoryFileSystemAdapter("PartSource");
  await src.writeFileText(["Valve.SLDPRT"], "valve-v1");
  const proj = await importProject(ws.workspace.root, src, "Valve");
  await captureRevision(proj.workingFolders["branch-main"]!, proj.vaultDir, {
    branchId: "branch-main",
    summary: "Initial valve",
    notes: { problem: "Init", modification: "", observations: "" },
  });
  return { homeRoot, proj, ws };
}

beforeEach(async () => {
  await clearAllConvenienceMetadata();
  resetGlobalTestAuth({ ready: true, user: DEFAULT_TEST_USER });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "onLine");
  resetGlobalTestAuth({ ready: true, user: DEFAULT_TEST_USER });
});

test("when Drive backup is unconfigured, the feature is completely hidden", async () => {
  const { homeRoot } = await createSampleHomeOnDisk();
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(homeRoot) });
  const auth = createTestAuthController({ ready: true, user: DEFAULT_TEST_USER });
  const ui = render(
    <App
      auth={auth.adapter}
      driveAuth={createUnavailableDriveAuthAdapter()}
      driveAdapter={new InMemoryDriveAdapter()}
    />,
  );
  assert.equal(ui.queryByRole("region", { name: "Google Drive backup" }), null);
  assert.equal(ui.queryByRole("button", { name: /Restore a home from Google Drive/i }), null);

  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Studio Home");
  await waitFor(() => assert.ok(ui.getByRole("heading", { name: "My workspaces." })));
  assert.equal(ui.queryByRole("button", { name: /Google Drive backup/i }), null);
});

test("signed-out users see a concise sign-in callout and local work stays ungated; signing in unlocks Backup + Connect Google Drive", async () => {
  const { homeRoot } = await createSampleHomeOnDisk();
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(homeRoot) });
  const auth = createTestAuthController({ ready: true, user: null });
  const driveAuth = createTestDriveAuth(false);
  const drive = new InMemoryDriveAdapter({ onTokenExpired: () => driveAuth.adapter.invalidateToken() });

  const ui = render(<App auth={auth.adapter} driveAuth={driveAuth.adapter} driveAdapter={drive} />);
  // Signed out on Welcome: callout with Sign in button, no Connect Google Drive / Restore button
  const welcomeCallout = ui.getByRole("region", { name: "Google Drive backup" });
  assert.match(welcomeCallout.textContent!, /Back up saved versions to your Google Drive/);
  assert.equal(ui.queryByRole("button", { name: /Restore a home from Google Drive/i }), null);
  assert.equal(driveAuth.getPreloadCalls(), 0);

  // Open home while signed out -> local home works without gating
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Studio Home");
  await waitFor(() => assert.equal(appBusy(ui), false));
  await waitFor(() => assert.ok(ui.getByRole("heading", { name: "My workspaces." })));
  assert.equal(ui.queryByRole("button", { name: "Google Drive backup" }), null);
  const homeCallout = ui.getByRole("region", { name: "Google Drive backup" });
  const signInBtn = within(homeCallout).getByRole("button", { name: "Sign in" }) as HTMLButtonElement;
  await waitFor(() => assert.equal(signInBtn.disabled, false));
  fireEvent.click(signInBtn);
  const accountDialog = ui.getByRole("dialog", { name: "Account" });
  await act(async () => {
    fireEvent.click(within(accountDialog).getByRole("button", { name: /Continue with Google/i }));
  });
  await waitFor(() => assert.equal(Boolean(ui.container.querySelector("dialog")), false));

  // Signed in -> Google Drive backup button appears; GIS not preloaded until user opens Backup
  assert.equal(driveAuth.getPreloadCalls(), 0);
  const backupBtn = await waitFor(() => ui.getByRole("button", { name: "Google Drive backup" }));
  fireEvent.click(backupBtn);

  const modal = await waitFor(() => ui.getByRole("dialog", { name: "Google Drive backup" }));
  assert.equal(driveAuth.getPreloadCalls(), 1, "GIS preloaded only after opening Backup");
  assert.match(modal.textContent!, /cAdtree Backups/);
  assert.match(modal.textContent!, /Your computer remains the primary copy/);
  // Honest copy: never claims cAdtree cloud storage, automatic sync, team sharing, or encryption
  assert.doesNotMatch(modal.textContent!, /cAdtree cloud storage|real-time sync|team sharing|encrypted/i);

  // Step 2: Connect Google Drive
  await act(async () => {
    fireEvent.click(within(modal).getByRole("button", { name: "Connect Google Drive" }));
  });
  await waitFor(() => assert.ok(within(modal).getByRole("button", { name: "Back up now" })));
  assert.equal(driveAuth.getConnectCalls(), 1);

  // Run backup
  await waitFor(() =>
    assert.equal((within(modal).getByRole("button", { name: "Back up now" }) as HTMLButtonElement).disabled, false),
  );
  await act(async () => {
    fireEvent.click(within(modal).getByRole("button", { name: "Back up now" }));
  });
  await waitFor(() => assert.match(modal.textContent!, /Backup complete:/));
});

test("unsaved changes block backup with Save a version first, token expiry prompts reconnect, and sign-out aborts and clears token", async () => {
  const { homeRoot, proj } = await createSampleHomeOnDisk();
  await proj.workingFolders["branch-main"]!.writeFileText(["Valve.SLDPRT"], "unsaved edit");
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(homeRoot) });
  const auth = createTestAuthController({ ready: true, user: DEFAULT_TEST_USER });
  const driveAuth = createTestDriveAuth(true);
  const drive = new InMemoryDriveAdapter({ onTokenExpired: () => driveAuth.adapter.invalidateToken() });

  const ui = render(<App auth={auth.adapter} driveAuth={driveAuth.adapter} driveAdapter={drive} />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Studio Home");
  await waitFor(() => assert.equal(appBusy(ui), false));
  await waitFor(() => assert.ok(ui.getByRole("heading", { name: "My workspaces." })));

  const backupBtn = ui.getByRole("button", { name: "Google Drive backup" }) as HTMLButtonElement;
  await waitFor(() => assert.equal(backupBtn.disabled, false));
  await act(async () => {
    fireEvent.click(backupBtn);
  });
  await waitFor(() => assert.ok(ui.container.querySelector('dialog[aria-label="Google Drive backup"], [role="dialog"][aria-label="Google Drive backup"], dialog')));
  const modal = ui.getByRole("dialog", { name: "Google Drive backup" });
  await waitFor(() => assert.match(modal.textContent!, /Save a version first/));
  assert.equal((within(modal).getByRole("button", { name: "Back up now" }) as HTMLButtonElement).disabled, true);

  // Save the unsaved edit and re-check
  await captureRevision(proj.workingFolders["branch-main"]!, proj.vaultDir, {
    branchId: "branch-main",
    summary: "Save v2",
    notes: { problem: "Update", modification: "", observations: "" },
  });
  await act(async () => {
    fireEvent.click(within(modal).getByRole("button", { name: "Re-check files" }));
  });
  await waitFor(() => {
    const btn = modal.querySelector("button");
    assert.ok(btn);
    const backUpBtn = Array.from(modal.querySelectorAll("button")).find((b) => b.textContent?.includes("Back up now"));
    assert.ok(backUpBtn && !backUpBtn.disabled);
  });

  // Simulate token expiry on Drive -> shows Reconnect Google Drive -> reconnect -> retry succeeds
  drive.setHooks({ tokenExpired: true });
  await act(async () => {
    fireEvent.click(within(modal).getByRole("button", { name: "Back up now" }));
  });
  await waitFor(() => assert.match(modal.textContent!, /Reconnect Google Drive/));
  drive.setHooks({ tokenExpired: false });
  await act(async () => {
    fireEvent.click(within(modal).getByRole("button", { name: "Reconnect Google Drive" }));
  });
  await waitFor(() => assert.match(modal.textContent!, /Back up now/));
  await act(async () => {
    fireEvent.click(within(modal).getByRole("button", { name: "Back up now" }));
  });
  await waitFor(() => assert.match(modal.textContent!, /Backup complete:/));

  // Sign out clears Drive token and closes modal, leaving local home untouched
  fireEvent.click(within(modal).getByRole("button", { name: "Close dialog" }));
  const accountBtn = ui.getByRole("button", { name: "Account" });
  await act(async () => {
    fireEvent.click(accountBtn);
  });
  await waitFor(() => assert.match(ui.container.textContent!, /Sign out/));
  const accModal = ui.getByRole("dialog", { name: "Account" });
  await act(async () => {
    fireEvent.click(within(accModal).getByRole("button", { name: "Sign out" }));
  });
  await waitFor(() => assert.equal(driveAuth.adapter.getAccessToken(), null));
  assert.ok(driveAuth.getDisconnectCalls() >= 1);
  assert.ok(ui.getByRole("heading", { name: "My workspaces." }));

  // Sign back in and test Restore tab into a new empty folder
  await act(async () => {
    auth.setUser(DEFAULT_TEST_USER);
  });
  await act(async () => {
    fireEvent.click(ui.getByRole("button", { name: "Google Drive backup" }));
  });
  await waitFor(() => assert.match(ui.container.textContent!, /Connect Google Drive/));
  const restoredModal = ui.getByRole("dialog", { name: "Google Drive backup" });
  await act(async () => {
    fireEvent.click(within(restoredModal).getByRole("button", { name: "Connect Google Drive" }));
  });
  await waitFor(() => assert.match(restoredModal.textContent!, /Restore home/));
  await act(async () => {
    fireEvent.click(within(restoredModal).getByRole("tab", { name: "Restore home" }));
  });
  await waitFor(() => assert.match(restoredModal.textContent!, /Studio Home/));

  const emptyDest = new InMemoryFileSystemAdapter("Restored Empty");
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(emptyDest) });
  await act(async () => {
    fireEvent.click(within(restoredModal).getByRole("button", { name: /Choose empty folder/i }));
  });
  await waitFor(() => assert.ok(restoredModal.querySelector("input")));
  const addrInput = within(restoredModal).getByLabelText("Destination folder address");
  fireEvent.change(addrInput, { target: { value: "D:\\Restored Studio" } });
  await act(async () => {
    fireEvent.click(within(restoredModal).getByRole("button", { name: "Restore into this folder" }));
  });
  // The address ends in another name than the chosen folder, so nothing is restored before the user checks it.
  assert.match(restoredModal.textContent!, /This address ends in \u201cRestored Studio\u201d, but the folder you selected is \u201cRestored Empty\u201d/);
  assert.equal(await emptyDest.hasFile([".cadtree-home.json"]), false);
  await act(async () => {
    fireEvent.click(within(restoredModal).getByRole("button", { name: "Restore with this address" }));
  });

  await waitFor(
    () => assert.equal(Boolean(ui.container.querySelector("dialog")), false),
    {
      timeout: 5000,
      onTimeout: (err) => {
        const d = ui.container.querySelector("dialog");
        return new Error(`Dialog stayed open: ${d?.textContent ?? "<none>"} (${err.message})`);
      },
    },
  );
  await waitFor(
    () => assert.match(ui.container.textContent!, /Restored "Studio Home" from Google Drive/),
    {
      timeout: 5000,
      onTimeout: (err) => new Error(`Banner missing. Text: ${ui.container.textContent?.slice(0, 400)} (${err.message})`),
    },
  );
  assert.ok(await emptyDest.hasFile([".cadtree-home.json"]));
});

test("signing out mid-backup aborts in-flight uploads, clears token, and leaves local and Drive files untouched", async () => {
  const { homeRoot } = await createSampleHomeOnDisk();
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(homeRoot) });
  const auth = createTestAuthController({ ready: true, user: DEFAULT_TEST_USER });
  const driveAuth = createTestDriveAuth(true);
  const drive = new InMemoryDriveAdapter();

  let uploadAborted = false;
  const origUpload = drive.uploadFile.bind(drive);
  let blockedFirst = false;
  drive.uploadFile = async (request) => {
    if (!blockedFirst) {
      blockedFirst = true;
      await new Promise<void>((_resolve, reject) => {
        request.signal?.addEventListener(
          "abort",
          () => {
            uploadAborted = true;
            reject(new DOMException("The operation was aborted.", "AbortError"));
          },
          { once: true },
        );
      });
    }
    return origUpload(request);
  };

  const ui = render(<App auth={auth.adapter} driveAuth={driveAuth.adapter} driveAdapter={drive} />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Studio Home");
  await waitFor(() => assert.equal(appBusy(ui), false));
  await waitFor(() => assert.ok(ui.getByRole("heading", { name: "My workspaces." })));

  const backupBtn = ui.getByRole("button", { name: "Google Drive backup" }) as HTMLButtonElement;
  await waitFor(() => assert.equal(backupBtn.disabled, false));
  await act(async () => {
    fireEvent.click(backupBtn);
  });
  const modal = ui.getByRole("dialog", { name: "Google Drive backup" });
  await waitFor(() => assert.match(modal.textContent!, /Back up now/));
  await act(async () => {
    fireEvent.click(within(modal).getByRole("button", { name: "Back up now" }));
  });
  await waitFor(() => assert.equal(blockedFirst, true));

  // Sign out while upload is in-flight
  await act(async () => {
    auth.setUser(null);
  });
  await waitFor(() => assert.equal(uploadAborted, true));
  await waitFor(() => assert.equal(driveAuth.adapter.getAccessToken(), null));
  assert.equal(Boolean(ui.container.querySelector("dialog")), false);
  assert.ok(await homeRoot.hasFile([".cadtree-home.json"]));
});

test("M8 + M5: switching homes aborts in-flight backup and clears result; progress UI states reload restarts file in progress", async () => {
  const { homeRoot: homeRootA } = await createSampleHomeOnDisk();
  const { homeRoot: homeRootB } = await createSampleHomeOnDisk();
  const wrappedA = await openHome(new RealFileSystemAdapter(nativeDirectory(homeRootA)));
  const wrappedB = await openHome(new RealFileSystemAdapter(nativeDirectory(homeRootB)));

  const driveAuth = createTestDriveAuth(true);
  const drive = new InMemoryDriveAdapter();
  let uploadAborted = false;
  let paused = false;
  const origUpload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (!paused) {
      paused = true;
      await new Promise<void>((_resolve, reject) => {
        request.signal?.addEventListener(
          "abort",
          () => {
            uploadAborted = true;
            reject(new DOMException("Aborted.", "AbortError"));
          },
          { once: true },
        );
      });
    }
    return origUpload(request);
  };

  let latestHook!: ReturnType<typeof useDriveBackup>;
  function Harness({ activeHome }: { activeHome: HomeState }) {
    const hook = useDriveBackup({
      authUser: DEFAULT_TEST_USER,
      signInAvailable: true,
      home: activeHome,
      driveAuth: driveAuth.adapter,
      driveAdapter: drive,
      onHomeRestored: async () => true,
    });
    latestHook = hook;
    return hook.modalOpen ? (
      <DriveBackupModal
        home={activeHome}
        driveAuthState={hook.driveAuthState}
        activeTab={hook.activeTab}
        connecting={hook.connecting}
        busy={hook.busy}
        progress={hook.progress}
        error={hook.error}
        tokenExpired={hook.tokenExpired}
        plan={hook.plan}
        backupResult={hook.backupResult}
        noProjects={hook.noProjects}
        onBackUpWithoutProjects={() => void hook.startBackup({ withoutProjects: true })}
        onCancelWithoutProjects={hook.cancelWithoutProjects}
        backups={hook.backups}
        selectedBackupId={hook.selectedBackupId}
        onSelectBackup={hook.setSelectedBackupId}
        restoreFolder={hook.restoreFolder}
        restoreAddress={hook.restoreAddress}
        onRestoreAddressChange={hook.setRestoreAddress}
        onSwitchTab={hook.switchTab}
        onConnectDrive={() => void hook.connectDrive()}
        onDisconnectDrive={() => void hook.disconnectDrive()}
        onRefreshPlan={() => void hook.refreshPlan()}
        onStartBackup={() => void hook.startBackup()}
        onRefreshBackups={() => void hook.loadBackups()}
        onPickRestoreFolder={() => void hook.pickRestoreFolder()}
        onStartRestore={() => void hook.startRestore()}
        onCancelOperation={hook.cancelOperation}
        onClose={hook.closeBackupModal}
      />
    ) : null;
  }

  const ui = render(<Harness activeHome={wrappedA} />);
  await act(async () => {
    latestHook.openBackupModal("backup");
  });
  await waitFor(() => assert.ok(latestHook.plan));
  await act(async () => {
    void latestHook.startBackup();
  });
  await waitFor(() => assert.equal(paused, true));
  const modal = ui.getByRole("dialog", { name: "Google Drive backup" });
  assert.match(modal.textContent!, /Reloading the page restarts the file in progress/i);

  // Switch home mid-upload -> aborts backup and clears plan/result/error cleanly
  await act(async () => {
    ui.rerender(<Harness activeHome={wrappedB} />);
  });
  await waitFor(() => assert.equal(uploadAborted, true));
  assert.equal(latestHook.busy, false);
  assert.equal(latestHook.backupResult, null);
  assert.equal(latestHook.error, null);
  assert.equal(latestHook.plan, null);
});

test("M6 + M9 + N4: failed restore tells user to choose a new empty folder, rememberHome failure shows non-fatal notice, and AccountModal copy is consistent", async () => {
  const { homeRoot } = await createSampleHomeOnDisk();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const backups = await listDriveHomeBackups(drive);

  // N4 check on AccountModal
  const accUi = render(
    <AccountModal
      user={null}
      driveBackupAvailable={true}
      signingIn={false}
      signOutPending={false}
      error={null}
      info={null}
      onContinueWithGoogle={() => {}}
      onSubmitEmail={() => {}}
      onForgotPassword={() => {}}
      onSignOut={() => {}}
      onCancel={() => {}}
    />,
  );
  assert.doesNotMatch(accUi.container.textContent!, /your files always stay on your device/i);
  assert.match(accUi.container.textContent!, /Google Drive backup is optional/i);
  accUi.unmount();

  const driveAuth = createTestDriveAuth(true);
  const restoredNotices: (string | undefined)[] = [];
  let latestHook!: ReturnType<typeof useDriveBackup>;

  function RestoreHarness() {
    const hook = useDriveBackup({
      authUser: DEFAULT_TEST_USER,
      signInAvailable: true,
      home: null,
      driveAuth: driveAuth.adapter,
      driveAdapter: drive,
      onHomeRestored: async (_h, _r, _a, notice) => {
        restoredNotices.push(notice);
        return true;
      },
    });
    latestHook = hook;
    return null;
  }

  render(<RestoreHarness />);
  await act(async () => {
    latestHook.openBackupModal("restore");
  });
  await waitFor(() => assert.equal(latestHook.backups?.length, 1));
  assert.equal(backups.length, 1);

  // M6: make download fail AFTER writing partial files into emptyDest
  const partialDest = new InMemoryFileSystemAdapter("PartialDest");
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(partialDest) });
  await act(async () => {
    await latestHook.pickRestoreFolder();
    latestHook.setRestoreAddress("D:\\PartialDest");
  });
  const origDownload = drive.downloadFileStream.bind(drive);
  drive.downloadFileStream = async (id, opts) => {
    // Fail once restore has already written partial directories/files into partialDest
    if ((await partialDest.listEntries()).length > 0) {
      drive.setHooks({ offline: true });
    }
    return origDownload(id, opts);
  };
  await act(async () => {
    await latestHook.startRestore();
  });
  assert.match(latestHook.error ?? "", /Choose a new empty folder to try again/i);
  assert.equal(latestHook.restoreFolder, null, "M6: dirty restore folder cleared");

  // M9: restore succeeds into fresh folder, even when IndexedDB rememberHome fails
  drive.setHooks({ offline: false });
  drive.downloadFileStream = origDownload;
  const freshDest = new InMemoryFileSystemAdapter("FreshDest");
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(freshDest) });
  await act(async () => {
    await latestHook.pickRestoreFolder();
    latestHook.setRestoreAddress("D:\\FreshDest");
  });

  const origIdbOpen = indexedDB.open.bind(indexedDB);
  indexedDB.open = (() => {
    throw new Error("IndexedDB blocked");
  }) as unknown as typeof indexedDB.open;
  try {
    await act(async () => {
      await latestHook.startRestore();
    });
  } finally {
    indexedDB.open = origIdbOpen;
  }
  assert.equal(latestHook.error, null, "M9: good restore must not surface rememberHome failure as error");
  assert.equal(latestHook.modalOpen, false);
  assert.equal(restoredNotices.length, 1);
  assert.match(restoredNotices[0] ?? "", /remembered list/i);
});

for (const stage of ["cancel during address storage", "cancel during open", "busy app", "home switch"] as const) {
  test(`Drive restore handles ${stage} after writing files`, async () => {
    const { homeRoot } = await createSampleHomeOnDisk();
    const drive = new InMemoryDriveAdapter();
    await backupHomeToDrive({ homeRoot, drive });
    const driveAuth = createTestDriveAuth(true);
    const dest = new InMemoryFileSystemAdapter("Recovered");
    Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(dest) });
    let hook!: ReturnType<typeof useDriveBackup>;
    let attempted = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    function Harness({ home }: { home: HomeState | null }) {
      hook = useDriveBackup({
        authUser: DEFAULT_TEST_USER, signInAvailable: true, home,
        driveAuth: driveAuth.adapter, driveAdapter: drive,
        onHomeRestored: async () => {
          attempted = true;
          if (stage === "cancel during open") hook.cancelOperation();
          if (stage === "home switch") await gate;
          return false;
        },
      });
      return null;
    }
    const ui = render(<Harness home={null} />);
    await act(async () => hook.openBackupModal("restore"));
    await waitFor(() => assert.equal(hook.backups?.length, 1));
    await act(async () => {
      await hook.pickRestoreFolder();
      hook.setRestoreAddress("D:\\Recovered");
    });
    const open = indexedDB.open;
    if (stage === "cancel during address storage") indexedDB.open = (...args) => {
      hook.cancelOperation();
      return open.apply(indexedDB, args);
    };
    try {
      let restore!: Promise<void>;
      await act(async () => { restore = hook.startRestore(); });
      if (stage === "home switch") {
        await waitFor(() => assert.ok(attempted));
        ui.rerender(<Harness home={await openHome(homeRoot)} />);
        release();
      }
      await act(async () => restore);
    } finally {
      indexedDB.open = open;
    }
    assert.ok(await dest.hasFile([".cadtree-home.json"]));
    assert.equal(attempted, stage !== "cancel during address storage");
    assert.equal(hook.modalOpen, stage !== "home switch");
    if (stage === "home switch") assert.equal(hook.error, null);
    else if (stage === "cancel during address storage")
      assert.equal(hook.error, 'Restore cancelled. Some files may already be in "Recovered". Choose a new empty folder to try again.');
    else {
      assert.match(hook.error ?? "", /Restore finished.*"Recovered".*Add existing home/);
      assert.doesNotMatch(hook.error!, /Some files may|cancelled/);
    }
    assert.equal(hook.restoreFolder, null);
    assert.equal(hook.restoreAddress, "");
  });
}

test("a restore list that fails to load stops saying it is looking", () => {
  const ui = render(modal({ activeTab: "restore", backups: null, error: "You are offline." }));
  assert.match(ui.container.textContent!, /You are offline\./);
  assert.doesNotMatch(ui.container.textContent!, /Looking for backups/);
});

const modal = (props: Partial<Parameters<typeof DriveBackupModal>[0]>) => {
  const nothing = () => {};
  return (
    <DriveBackupModal
      home={null}
      driveAuthState={{ connected: true, expiresAt: Date.now() + 3600_000 }}
      activeTab="backup"
      connecting={false}
      busy={false}
      progress={null}
      error={null}
      tokenExpired={false}
      plan={null}
      backupResult={null}
      noProjects={null}
      onBackUpWithoutProjects={nothing}
      onCancelWithoutProjects={nothing}
      backups={[{ folderId: "f", homeName: "Cadtree", createdAt: "2026-12-22T10:00:00.000Z" } as never]}
      selectedBackupId="f"
      onSelectBackup={nothing}
      restoreFolder={null}
      restoreAddress=""
      onRestoreAddressChange={nothing}
      onSwitchTab={nothing}
      onConnectDrive={nothing}
      onDisconnectDrive={nothing}
      onRefreshPlan={nothing}
      onStartBackup={nothing}
      onRefreshBackups={nothing}
      onPickRestoreFolder={nothing}
      onStartRestore={nothing}
      onCancelOperation={nothing}
      onClose={nothing}
      {...props}
    />
  );
};

test("backup warnings keep the technical text of an unreadable file", () => {
  const plan = {
    unsavedProjects: [
      { workspaceName: "Client", projectName: "Gripper", branchName: "Main", reason: "Could not read the working folder.", detail: "the working folder: held elsewhere" },
    ],
    skippedEntries: [],
    workspacesToBackup: [],
    projectsToBackup: [],
  } as never;
  const ui = render(modal({ plan, home: { identity: { name: "Cadtree" } } as never }));
  const details = ui.getByText("Technical details").closest("details")!;
  assert.equal(details.open, false);
  assert.match(details.textContent!, /the working folder: held elsewhere/);
});

test("Restore asks again about the address when another folder is chosen", () => {
  let restores = 0;
  const show = (restoreFolder: { name: string }) =>
    modal({
      activeTab: "restore",
      restoreFolder: restoreFolder as never,
      restoreAddress: "D:\\Elsewhere",
      onStartRestore: () => restores++,
    });
  const ui = render(show({ name: "Restored" }));
  const click = (name: string) => fireEvent.click(ui.getByRole("button", { name }));
  click("Restore into this folder");
  assert.ok(ui.getByRole("button", { name: "Restore with this address" }));
  // A folder of another name, then another folder of the same name.
  for (const folder of [{ name: "Cadtree" }, { name: "Cadtree" }]) {
    ui.rerender(show(folder));
    click("Restore into this folder");
    assert.equal(restores, 0);
    assert.ok(ui.getByRole("button", { name: "Restore with this address" }));
  }
  click("Restore with this address");
  assert.equal(restores, 1);
});

test("a partial backup never reads as complete, in the result or in the restore list", () => {
  const leftOut = [
    { kind: "project", name: "Gripper", workspaceName: "Client", reason: "Has unsaved working changes in Main.", hasEarlierCopy: true },
  ];
  const home = { identity: { name: "Cadtree" } } as never;
  const plan = {
    unsavedProjects: [{ workspaceName: "Client", projectName: "Gripper", path: "Client/projects/Gripper", branchName: "Main", reason: "Has unsaved working changes." }],
    skippedEntries: [],
    workspacesToBackup: [],
    projectsToBackup: [{ workspaceDirectory: "Client", containerPath: "projects/Bracket" }],
  } as never;
  const ui = render(modal({ home, plan }));
  assert.match(ui.container.textContent!, /1 project will be left out/);
  assert.equal((ui.getByRole("button", { name: "Back up now" }) as HTMLButtonElement).disabled, false);

  ui.rerender(modal({ home, plan, backupResult: { uploadedFiles: 0, uploadedBytes: 0, skippedFiles: 4, projectsBackedUp: 1, leftOut } as never }));
  assert.match(ui.container.textContent!, /Partial backup: 1 project backed up, 1 left out\./);
  assert.match(ui.container.textContent!, /Client \/ Gripper: Has unsaved working changes in Main\. Google Drive has an earlier backup of it, which may be missing newer versions\./);
  assert.doesNotMatch(ui.container.textContent!, /up to date|Backup complete/);

  ui.rerender(modal({
    home,
    activeTab: "restore",
    selectedBackupId: "b1",
    backups: [{ folderId: "b1", folderName: "Cadtree", homeName: "Cadtree", workspaceCount: 1, projectCount: 2, leftOut }] as never,
  }));
  assert.match(ui.container.textContent!, /partial backup, 1 left out/);
  assert.match(ui.container.textContent!, /This backup is partial\./);
});

test("the result says when another run left the backup unfinished or the record was replaced", () => {
  const home = { identity: { name: "Cadtree" } } as never;
  const done = { uploadedFiles: 2, uploadedBytes: 10, skippedFiles: 0, projectsBackedUp: 1, leftOut: [] };
  const ui = render(modal({ home, backupResult: { ...done, otherRunUnfinished: true } as never }));
  assert.match(ui.container.textContent!, /Another backup of this home stopped part way while this one ran, so Google Drive is still marked as not finished\. Back up again\./);
  assert.doesNotMatch(ui.container.textContent!, /Backup complete|up to date/);

  ui.rerender(modal({ home, backupResult: { ...done, recordReplaced: true } as never }));
  assert.match(ui.container.textContent!, /Backup complete: 2 files uploaded/);
  assert.match(ui.container.textContent!, /cAdtree could not read the record of the backup before this one\. This run copied every project on Google Drive again and wrote a new record\./);

  ui.rerender(modal({ home, backupResult: { ...done, recordTurnedUnreadable: true } as never }));
  assert.match(ui.container.textContent!, /The record of this backup on Google Drive changed while this one ran and cAdtree cannot read it, so the backup does not count as complete\. Back up again\./);
  assert.doesNotMatch(ui.container.textContent!, /Backup complete|up to date|stopped part way/);
});

async function restoreThroughHook(drive: InMemoryDriveAdapter) {
  const driveAuth = createTestDriveAuth(true);
  const messages: (string | undefined)[] = [];
  let hook!: ReturnType<typeof useDriveBackup>;
  function Harness() {
    hook = useDriveBackup({
      authUser: DEFAULT_TEST_USER,
      signInAvailable: true,
      home: null,
      driveAuth: driveAuth.adapter,
      driveAdapter: drive,
      onHomeRestored: async (_h, _r, _a, message) => {
        messages.push(message);
        return true;
      },
    });
    return null;
  }
  render(<Harness />);
  await act(async () => hook.openBackupModal("restore"));
  await waitFor(() => assert.equal(hook.backups?.length, 1));
  const dest = new InMemoryFileSystemAdapter("Restored");
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(dest) });
  await act(async () => {
    await hook.pickRestoreFolder();
    hook.setRestoreAddress("D:\\Restored");
  });
  await act(async () => {
    await hook.startRestore();
  });
  assert.equal(hook.error, null);
  cleanup();
  return messages[0] ?? "";
}

test("the restore message says all saved versions were verified only for a finished, whole backup", async () => {
  const { homeRoot } = await createSampleHomeOnDisk();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  assert.match(await restoreThroughHook(drive), /^Restored "Studio Home" from Google Drive and verified all saved versions\.$/);

  const qualified = async (pattern: RegExp) => {
    const message = await restoreThroughHook(drive);
    assert.doesNotMatch(message, /all saved versions/);
    assert.match(message, /verified the saved versions it restored\./);
    assert.match(message, pattern);
  };
  const [backup] = await listDriveHomeBackups(drive);
  const write = async (status: string) => {
    const item = (await drive.listChildren(backup.folderId)).find((c) => c.name === ".cadtree-backup-status.json");
    const blob = new Blob([status]);
    await drive.uploadFile({ parentId: backup.folderId, name: ".cadtree-backup-status.json", existingFileId: item?.id, blob, size: blob.size, sha256: hashString(status) });
  };
  const record = (extra: object) => {
    const body = { schemaVersion: 1, homeId: backup.homeId, leftOut: [], ...extra };
    return JSON.stringify({ ...body, payloadSha256: managementChecksum(body) });
  };

  await write(record({ unfinished: true }));
  await qualified(/The last backup did not finish, so projects or versions may be missing\./);
  await write(record({ leftOut: [{ kind: "project", name: "Pump", reason: "Has unsaved changes.", hasEarlierCopy: false }] }));
  await qualified(/It came from a partial backup\. Pump: Has unsaved changes\. Google Drive has no complete backup of it\./);
  await write("not json");
  await qualified(/could not read the record/);
});

test("the backup summary counts only projects that will be backed up as ready", () => {
  const plan = {
    unsavedProjects: [{ workspaceName: "Client", projectName: "Gripper", path: "Client/projects/Gripper", branchName: "Main", reason: "Has unsaved working changes." }],
    skippedEntries: [],
    workspacesToBackup: [{ directory: "Client" }],
    projectsToBackup: [
      { workspaceDirectory: "Client", containerPath: "projects/Gripper" },
      { workspaceDirectory: "Client", containerPath: "projects/Bracket" },
    ],
  } as never;
  const ui = render(modal({ home: { identity: { name: "Cadtree" } } as never, plan }));
  assert.match(ui.container.textContent!, /1 workspace · 1 ready project(?!s)/);
});

test("the restore list says when the last backup did not finish", () => {
  const backup = { folderId: "f", folderName: "Cadtree", homeName: "Cadtree", workspaceCount: 1, projectCount: 2, leftOut: [], unfinished: true };
  const restore = { activeTab: "restore" as const, restoreFolder: { name: "Cadtree" } as never, restoreAddress: "D:\\Cadtree" };
  const ui = render(modal({ ...restore, backups: [backup] as never }));
  const button = () => ui.getByRole("button", { name: "Restore into this folder" }) as HTMLButtonElement;
  assert.match(ui.container.textContent!, /last backup did not finish/);
  assert.match(ui.container.textContent!, /Projects or versions may be missing\./);
  assert.equal(button().disabled, false);

  ui.rerender(modal({ ...restore, backups: [{ ...backup, workspaceCount: 0, projectCount: 0, nothingToRestore: true }] as never }));
  assert.match(ui.container.textContent!, /nothing to restore yet/);
  assert.equal((ui.getByRole("radio") as HTMLInputElement).disabled, true);
  assert.equal(button().disabled, true);

  const leftOut = [{ kind: "workspace", name: "Client ABC", workspaceName: "Client ABC", reason: "Its record cannot be read." }];
  ui.rerender(modal({ ...restore, backups: [{ ...backup, unfinished: undefined, workspaceCount: 0, projectCount: 0, leftOut, nothingToRestore: true }] as never }));
  assert.match(ui.container.textContent!, /Nothing can be restored from this backup, because no workspace is in it\. The last backup left these out:/);
  assert.match(ui.container.textContent!, /Its record cannot be read\./);
  assert.doesNotMatch(ui.container.textContent!, /did not finish/);
  assert.equal(button().disabled, true);

  ui.rerender(modal({ ...restore, backups: [{ ...backup, unfinished: undefined, statusUnreadable: true }] as never }));
  assert.match(ui.container.textContent!, /may be partial/);
  assert.match(ui.container.textContent!, /could not read the record of what the last backup left out, so this backup may be partial\./);
});

test("when every project is damaged, Back up now asks first: Cancel changes nothing, confirming says no project was backed up", async () => {
  const { homeRoot, proj } = await createSampleHomeOnDisk();
  const objects = await proj.vaultDir.getDirectory(["objects"]);
  for (const prefix of await objects.listEntries()) {
    const dir = await objects.getDirectory([prefix.name]);
    for (const object of await dir.listEntries()) await dir.writeFileText([object.name], "damaged");
  }
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(homeRoot) });
  const auth = createTestAuthController({ ready: true, user: DEFAULT_TEST_USER });
  const driveAuth = createTestDriveAuth(true);
  const drive = new InMemoryDriveAdapter();

  const ui = render(<App auth={auth.adapter} driveAuth={driveAuth.adapter} driveAdapter={drive} />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Studio Home");
  await waitFor(() => assert.equal(appBusy(ui), false));
  const backupBtn = await waitFor(() => ui.getByRole("button", { name: "Google Drive backup" }) as HTMLButtonElement);
  await waitFor(() => assert.equal(backupBtn.disabled, false));
  await act(async () => {
    fireEvent.click(backupBtn);
  });
  const modal = ui.getByRole("dialog", { name: "Google Drive backup" });
  const button = (name: string) => within(modal).queryByRole("button", { name }) as HTMLButtonElement | null;
  const press = async (name: string) => {
    await waitFor(() => assert.equal(button(name)?.disabled, false));
    await act(async () => {
      fireEvent.click(button(name)!);
    });
  };

  await press("Back up now");
  await waitFor(() => assert.match(modal.textContent!, /No project will be backed up/));
  assert.match(modal.textContent!, /Client X \/ Valve: Some of its saved files are missing or damaged\./);
  assert.match(modal.textContent!, /records of the workspace Client X/);
  assert.match(modal.textContent!, /This is not a usable backup of your projects\./);
  assert.match(modal.textContent!, /copies already on Google Drive stay as they are/);
  assert.doesNotMatch(modal.textContent!, /ready project/);
  assert.equal(button("Back up now"), null);
  assert.equal((await drive.listChildren("root")).length, 0);

  await press("Cancel");
  assert.doesNotMatch(modal.textContent!, /No project will be backed up/);
  assert.equal((await drive.listChildren("root")).length, 0);

  await press("Back up now");
  await press("Back up without projects");
  await waitFor(() => assert.match(modal.textContent!, /No project was backed up\. 1 left out\./));
  assert.match(modal.textContent!, /This is not a usable backup of your projects\./);
  assert.doesNotMatch(modal.textContent!, /Backup complete|ready project/);

  await act(async () => {
    fireEvent.click(within(modal).getByRole("tab", { name: "Restore home" }));
  });
  await waitFor(() => assert.match(modal.textContent!, /0 projects · no project in it, 1 left out/));
  assert.match(modal.textContent!, /This backup has no projects\./);
});

test("when a damaged and an unsaved project leave nothing to back up, the screen does not offer to back up the rest", async () => {
  const { homeRoot, proj, ws } = await createSampleHomeOnDisk();
  const src = new InMemoryFileSystemAdapter("OtherSource");
  await src.writeFileText(["Bracket.SLDPRT"], "bracket-v1");
  const other = await importProject(ws.workspace.root, src, "Bracket");
  await captureRevision(other.workingFolders["branch-main"]!, other.vaultDir, {
    branchId: "branch-main",
    summary: "Initial bracket",
    notes: { problem: "Init", modification: "", observations: "" },
  });
  await other.workingFolders["branch-main"]!.writeFileText(["Bracket.SLDPRT"], "unsaved work");
  const objects = await proj.vaultDir.getDirectory(["objects"]);
  for (const prefix of await objects.listEntries()) {
    const dir = await objects.getDirectory([prefix.name]);
    for (const object of await dir.listEntries()) await dir.writeFileText([object.name], "damaged");
  }
  Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(homeRoot) });
  const auth = createTestAuthController({ ready: true, user: DEFAULT_TEST_USER });
  const driveAuth = createTestDriveAuth(true);
  const drive = new InMemoryDriveAdapter();

  const ui = render(<App auth={auth.adapter} driveAuth={driveAuth.adapter} driveAdapter={drive} />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Studio Home");
  await waitFor(() => assert.equal(appBusy(ui), false));
  const backupBtn = await waitFor(() => ui.getByRole("button", { name: "Google Drive backup" }) as HTMLButtonElement);
  await waitFor(() => assert.equal(backupBtn.disabled, false));
  await act(async () => {
    fireEvent.click(backupBtn);
  });
  const modal = ui.getByRole("dialog", { name: "Google Drive backup" });
  const backUp = () => within(modal).getByRole("button", { name: /Back up now|Retry backup/ }) as HTMLButtonElement;
  await waitFor(() => assert.equal(backUp().disabled, false));
  assert.match(modal.textContent!, /Or back up the rest now/);
  await act(async () => {
    fireEvent.click(backUp());
  });

  await waitFor(() => assert.match(modal.textContent!, /No other project can be backed up\./));
  assert.doesNotMatch(modal.textContent!, /back up the rest|will be left out/);
  assert.match(modal.textContent!, /Save a version in these projects, then re-check:/);
  assert.equal(backUp().disabled, true);
  assert.equal((await drive.listChildren("root")).length, 0);
});

test("the progress box shows no file counts before there are any files", () => {
  const counts = { processedFiles: 0, totalFiles: 0, processedBytes: 0, totalBytes: 0 };
  const ui = render(modal({ busy: true, progress: { phase: "scanning", message: "Checking...", ...counts } }));
  assert.match(ui.container.textContent!, /Checking\.\.\./);
  assert.doesNotMatch(ui.container.textContent!, /0 \/ 0/);
});
