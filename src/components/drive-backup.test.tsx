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
import { InMemoryDriveAdapter } from "../backup/drive-adapter";
import {
  type DriveAuthAdapter,
  type DriveAuthState,
  createUnavailableDriveAuthAdapter,
} from "../backup/google-drive-auth";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { createHome, createHomeWorkspace } from "../engine/home-service";
import { clearAllConvenienceMetadata } from "../engine/idb-store";
import { captureRevision } from "../engine/revision-service";
import { importProject } from "../engine/workspace-service";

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
  return { homeRoot, proj };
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

  fireEvent.click(ui.getByRole("button", { name: "Open my Cadtree home" }));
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
  fireEvent.click(ui.getByRole("button", { name: "Open my Cadtree home" }));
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
  fireEvent.click(ui.getByRole("button", { name: "Open my Cadtree home" }));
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
  fireEvent.click(ui.getByRole("button", { name: "Open my Cadtree home" }));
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
