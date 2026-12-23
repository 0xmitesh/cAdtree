import { expect, test, type Page } from "@playwright/test";
import { completeSetup } from "./complete-setup";

type AuthControl = {
  DEFAULT_TEST_USER: unknown;
  setUser(user: unknown): void;
  setSignInOutcome(outcome: unknown): void;
};

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() =>
    [document.body, ...document.querySelectorAll(".modal")].every(
      (el) => el.scrollWidth <= el.clientWidth + 1,
    ),
  );

async function setupOpfsPicker(page: Page, folderName: string, populateFile?: { name: string; content: string }) {
  await page.evaluate(
    async ({ folderName, populateFile }) => {
      const opfs = await navigator.storage.getDirectory();
      try {
        await opfs.removeEntry(folderName, { recursive: true });
      } catch {
        /* ignore */
      }
      const dir = await opfs.getDirectoryHandle(folderName, { create: true });
      if (populateFile) {
        const fh = await dir.getFileHandle(populateFile.name, { create: true });
        const w = await fh.createWritable();
        await w.write(populateFile.content);
        await w.close();
      }
      (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => dir;
    },
    { folderName, populateFile },
  );
}

test("Google Drive backup is hidden cleanly when client ID is not configured", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 844 });
  await page.goto("/");

  await expect(page.getByRole("region", { name: "Google Drive backup" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Restore a home from Google Drive/i })).toHaveCount(0);

  await setupOpfsPicker(page, "drive-hidden-home");
  await page.getByRole("button", { name: "Start my cAdtree home" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  const setup = page.getByRole("dialog", { name: "Complete home setup" });
  await setup.getByLabel("cAdtree home folder address").fill("D:\\HiddenHome");
  await completeSetup(setup);
  await expect(page.getByRole("heading", { name: "My workspaces." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Google Drive backup" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Google Drive backup" })).toHaveCount(0);
});

for (const width of [1366, 390]) {
  test(`Drive backup gate, backup, incremental skip, and verified restore at ${width}px`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.addInitScript(() => {
      sessionStorage.setItem("__cadtree_test_drive_enabled__", "1");
      sessionStorage.setItem("__cadtree_test_drive_connected__", "0");
    });
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");

    // 1. Signed-out gate: callout with Sign in button; local work stays ungated
    await page.evaluate(() => {
      const ctrl = (window as unknown as { __CADTREE_TEST_AUTH_CONTROL__: AuthControl })
        .__CADTREE_TEST_AUTH_CONTROL__;
      ctrl.setUser(null);
    });
    const welcomeCallout = page.getByRole("region", { name: "Google Drive backup" });
    await expect(welcomeCallout).toBeVisible();
    await expect(welcomeCallout).toContainText("Back up saved versions to your Google Drive");
    await expect(page.getByRole("button", { name: "Google Drive backup" })).toHaveCount(0);
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({ path: `artifacts/screenshots/drive-backup-signed-out-${width}.png` });

    // Create a local home, workspace, project, and saved V1 while signed out
    await setupOpfsPicker(page, `drive-src-home-${width}`);
    await page.getByRole("button", { name: "Start my cAdtree home" }).click();
    await page.getByRole("button", { name: "Choose folder" }).click();
    const setup = page.getByRole("dialog", { name: "Complete home setup" });
    await setup.getByLabel("cAdtree home folder address").fill(`D:\\DriveSrc-${width}`);
    await completeSetup(setup);
    await expect(page.getByRole("heading", { name: "My workspaces." })).toBeVisible();

    // Signed-out callout also appears on My workspaces
    const homeCallout = page.getByRole("region", { name: "Google Drive backup" });
    await expect(homeCallout).toBeVisible();

    // Create workspace & project locally while signed out
    await page.getByRole("button", { name: "Create workspace" }).click();
    await page.getByLabel("Workspace name").fill("Client Demo");
    await page.getByRole("dialog").getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByRole("heading", { name: "Client Demo." })).toBeVisible();

    await page.getByRole("button", { name: "Create project" }).click();
    await page.getByLabel("Project name").fill("Bracket");
    await page.getByRole("dialog").getByRole("button", { name: "Create project" }).click();
    await expect(page.getByText(/Created project "Bracket"/)).toBeVisible();

    // Add a CAD file into Main's OPFS working folder, scan and save V1
    await page.evaluate(async (w) => {
      const opfs = await navigator.storage.getDirectory();
      const home = await opfs.getDirectoryHandle(`drive-src-home-${w}`);
      const ws = await home.getDirectoryHandle("Client Demo");
      const projects = await ws.getDirectoryHandle("projects");
      const proj = await projects.getDirectoryHandle("Bracket");
      const working = await proj.getDirectoryHandle("working");
      const main = await working.getDirectoryHandle("main");
      const file = await main.getFileHandle("Bracket.SLDPRT", { create: true });
      const writer = await file.createWritable();
      await writer.write("bracket-v1-bytes");
      await writer.close();
    }, width);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByText("Bracket.SLDPRT")).toBeVisible();
    await page.getByRole("textbox", { name: /What changed/ }).fill("Initial bracket");
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByText(/Saved V1/)).toBeVisible();

    // Return to My workspaces and sign in via the callout button
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "My workspaces", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "My workspaces." })).toBeVisible();
    await homeCallout.getByRole("button", { name: "Sign in" }).click();
    const accDialog = page.getByRole("dialog", { name: "Account" });
    await expect(accDialog).toContainText("Google Drive backup is optional. Signing in lets you back up saved versions to your own Google Drive");
    await expect(accDialog).not.toContainText("your files always stay on your device");
    await accDialog.getByRole("button", { name: /Continue with Google/i }).click();
    await expect(accDialog).toBeHidden();

    // 2. Signed in without Drive connected -> Google Drive backup button -> Connect Google Drive step
    const backupTrigger = page.getByRole("button", { name: "Google Drive backup" });
    await expect(backupTrigger).toBeVisible();
    await backupTrigger.click();

    const modal = page.getByRole("dialog", { name: "Google Drive backup" });
    await expect(modal).toBeVisible();
    await expect(modal).toContainText("Creates a cAdtree Backups folder in your own Google Drive");
    await expect(modal).toContainText("Your computer remains the primary copy.");
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({ path: `artifacts/screenshots/drive-backup-connect-${width}.png` });

    // 3. Connect Google Drive -> Back up now
    await modal.getByRole("button", { name: "Connect Google Drive" }).click();
    const backupBtn = modal.getByRole("button", { name: "Back up now" });
    await expect(backupBtn).toBeEnabled();
    await backupBtn.click();
    await expect(modal).toContainText("Backup complete:");
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({ path: `artifacts/screenshots/drive-backup-complete-${width}.png` });

    // Incremental second backup skips all unchanged files
    await backupBtn.click();
    await expect(modal).toContainText("Google Drive backup is already up to date.");

    // 4. Restore tab -> choose new empty OPFS folder -> restore & verify
    await modal.getByRole("tab", { name: "Restore home" }).click();
    await expect(modal).toContainText(`drive-src-home-${width}`);
    await setupOpfsPicker(page, `drive-restored-home-${width}`);
    await modal.getByRole("button", { name: /Choose empty folder/i }).click();
    await modal.getByLabel("Destination folder address").fill(`D:\\DriveRestored-${width}`);
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({ path: `artifacts/screenshots/drive-backup-restore-${width}.png` });

    await modal.getByRole("button", { name: "Restore into this folder" }).click();
    // The typed address ends in another name than the chosen folder, so the app asks to check it first.
    await expect(modal).toContainText("This address ends in");
    expect(await noSidewaysScroll(page)).toBe(true);
    await modal.getByRole("button", { name: "Restore with this address" }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByText(/Restored .* from Google Drive/)).toBeVisible();
    await expect(page.getByRole("article").getByRole("heading", { name: "Client Demo", exact: true })).toBeVisible();

    // Open restored workspace and project to confirm restored V1 & working file
    await page.getByRole("button", { name: "Open workspace" }).click();
    await page.getByRole("button", { name: "Open project" }).click();
    await expect(page.getByRole("heading", { name: /History/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Initial bracket" })).toBeVisible();

    // Sign out clears Drive token
    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("dialog", { name: "Account" }).getByRole("button", { name: "Sign out" }).click();
    const tokenAfterSignOut = await page.evaluate(() =>
      (window as unknown as { __CADTREE_TEST_DRIVE_CONTROL__: { getAccessToken(): string | null } })
        .__CADTREE_TEST_DRIVE_CONTROL__.getAccessToken(),
    );
    expect(tokenAfterSignOut).toBeNull();
    expect(errors).toEqual([]);
  });
}

test("A Save that waits on a running Drive backup says so, then completes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    sessionStorage.setItem("__cadtree_test_drive_enabled__", "1");
    sessionStorage.setItem("__cadtree_test_drive_connected__", "1");
  });
  await page.setViewportSize({ width: 1366, height: 844 });
  await page.goto("/");
  await page.evaluate(() => {
    (window as unknown as { __CADTREE_TEST_AUTH_CONTROL__: AuthControl }).__CADTREE_TEST_AUTH_CONTROL__.setUser(
      (window as unknown as { __CADTREE_TEST_AUTH_CONTROL__: AuthControl }).__CADTREE_TEST_AUTH_CONTROL__
        .DEFAULT_TEST_USER,
    );
  });

  await setupOpfsPicker(page, "drive-wait-home");
  await page.getByRole("button", { name: "Start my cAdtree home" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  const setup = page.getByRole("dialog", { name: "Complete home setup" });
  await setup.getByLabel("cAdtree home folder address").fill("D:\\DriveWait");
  await completeSetup(setup);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByLabel("Workspace name").fill("Client Demo");
  await page.getByRole("dialog").getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Client Demo." })).toBeVisible();
  await page.getByRole("button", { name: "Create project" }).click();
  await page.getByLabel("Project name").fill("Bracket");
  await page.getByRole("dialog").getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText(/Created project "Bracket"/)).toBeVisible();

  const writeMain = (content: string) =>
    page.evaluate(async (c) => {
      const opfs = await navigator.storage.getDirectory();
      const home = await opfs.getDirectoryHandle("drive-wait-home");
      const ws = await home.getDirectoryHandle("Client Demo");
      const projects = await ws.getDirectoryHandle("projects");
      const proj = await projects.getDirectoryHandle("Bracket");
      const main = await (await proj.getDirectoryHandle("working")).getDirectoryHandle("main");
      const w = await (await main.getFileHandle("Bracket.SLDPRT", { create: true })).createWritable();
      await w.write(c);
      await w.close();
      window.dispatchEvent(new Event("focus"));
    }, content);

  await writeMain("bracket-v1");
  await expect(page.getByText("Bracket.SLDPRT")).toBeVisible();
  await page.getByRole("textbox", { name: /What changed/ }).fill("Initial bracket");
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByText(/Saved V1/)).toBeVisible();
  // Tab A starts a backup that is held open inside the project writer lock.
  await page.evaluate(() => {
    const control = (window as unknown as {
      __CADTREE_TEST_DRIVE_CONTROL__: { setDriveHooks(h: { beforeUpload: () => Promise<void> }): void };
    }).__CADTREE_TEST_DRIVE_CONTROL__;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    (window as unknown as { __openUploadGate: () => void }).__openUploadGate = open;
    // The first upload is the run record, written before any project is locked.
    let uploads = 0;
    control.setDriveHooks({ beforeUpload: () => (++uploads > 1 ? gate : Promise.resolve()) });
  });
  await page.getByRole("navigation").getByRole("button", { name: "My workspaces", exact: true }).click();
  await page.getByRole("button", { name: "Google Drive backup" }).click();
  const modal = page.getByRole("dialog", { name: "Google Drive backup" });
  await modal.getByRole("button", { name: "Back up now" }).click();
  await expect(modal.getByRole("button", { name: "Cancel" })).toBeVisible();
  await page.waitForTimeout(500);

  // Tab B (same browser profile and folders) opens the project and saves while the backup holds the lock.
  const tabB = await page.context().newPage();
  tabB.on("pageerror", (e) => errors.push(e.message));
  await tabB.setViewportSize({ width: 1366, height: 844 });
  await tabB.goto("/");
  await tabB.getByRole("button", { name: /Return to drive-wait-home/ }).click();
  await tabB.getByRole("button", { name: "Open workspace" }).click();
  await tabB.getByRole("button", { name: "Open project" }).click();
  await tabB.evaluate(async () => {
    const opfs = await navigator.storage.getDirectory();
    const home = await opfs.getDirectoryHandle("drive-wait-home");
    const ws = await home.getDirectoryHandle("Client Demo");
    const projects = await ws.getDirectoryHandle("projects");
    const proj = await projects.getDirectoryHandle("Bracket");
    const main = await (await proj.getDirectoryHandle("working")).getDirectoryHandle("main");
    const w = await (await main.getFileHandle("Bracket.SLDPRT", { create: true })).createWritable();
    await w.write("bracket-v2");
    await w.close();
    window.dispatchEvent(new Event("focus"));
  });
  await tabB.getByRole("button", { name: /^Changes/ }).click();
  await tabB.getByRole("textbox", { name: /What changed/ }).fill("Second bracket");
  await tabB.getByRole("button", { name: "Save version" }).click();

  const waiting = tabB.getByText(/Waiting for Drive backup to finish/).first();
  await expect(waiting).toBeVisible();
  expect(await noSidewaysScroll(tabB)).toBe(true);
  await tabB.screenshot({ path: "artifacts/screenshots/drive-save-waiting-1366.png" });
  await tabB.setViewportSize({ width: 390, height: 844 });
  await expect(waiting).toBeVisible();
  expect(await noSidewaysScroll(tabB)).toBe(true);
  await tabB.screenshot({ path: "artifacts/screenshots/drive-save-waiting-390.png" });

  // Releasing the backup lets the waiting Save finish.
  await page.evaluate(() => (window as unknown as { __openUploadGate: () => void }).__openUploadGate());
  await expect(tabB.getByText(/Saved V2/)).toBeVisible();
  await tabB.screenshot({ path: "artifacts/screenshots/drive-save-after-wait-390.png" });
  expect(errors).toEqual([]);
});
