import { test, expect } from "@playwright/test";
import { completeSetup } from "./complete-setup";

test("sidebar tutorial entry, home copy-path, and Main working folder copy-path across desktop, mobile, short windows, and fallback", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await page.evaluate(async () => {
    const storage = await navigator.storage.getDirectory();
    const home = await storage.getDirectoryHandle(
      `tutorial-sidebar-${crypto.randomUUID()}`,
      { create: true },
    );
    Object.assign(window, {
      testHome: home,
      copiedPaths: [] as string[],
      showDirectoryPicker: async () => home,
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as unknown as { copiedPaths: string[] }).copiedPaths.push(value);
        },
      },
    });
  });

  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  const rail = page.getByRole("complementary");
  const learnButton = rail.getByRole("button", { name: "Learn cAdtree", exact: true });

  // Visible on welcome screen too, right below Account and above Local by design.
  await expect(learnButton).toBeVisible();
  const orderCheck = await page.evaluate(() => {
    const account = document.querySelector(".rail-account")?.getBoundingClientRect();
    const learn = document.querySelector(".rail-learn")?.getBoundingClientRect();
    const bottom = document.querySelector(".rail-bottom")?.getBoundingClientRect();
    return Boolean(
      learn &&
      bottom &&
      (!account || account.bottom <= learn.top + 0.5) &&
      learn.bottom <= bottom.top + 0.5,
    );
  });
  expect(orderCheck).toBe(true);

  // Before the folder window opens, say how to copy the path while it is open.
  await page.getByRole("button", { name: "Start my cAdtree home", exact: true }).click();
  const chooseDialog = page.getByRole("dialog", { name: "Choose your new home folder", exact: true });
  await expect(chooseDialog.getByRole("listitem")).toHaveCount(3);
  await expect(chooseDialog).toContainText("Copy as path, or press Ctrl+Shift+C");
  // Enter goes on to the folder window instead of closing the instructions.
  await expect(chooseDialog.getByRole("button", { name: "Choose folder" })).toBeFocused();
  await page.keyboard.press("Enter");
  // The address step repeats the guidance, expanded by default.
  const setupDialog = page.getByRole("dialog", { name: "Complete home setup", exact: true });
  await expect(setupDialog).toBeVisible();
  const helpDisclosure = setupDialog.locator("details.disclosure");
  await expect(helpDisclosure).toHaveAttribute("open", "");
  await expect(setupDialog.getByText(/Copy as path, or press Ctrl\+Shift\+C/)).toBeVisible();

  await page.getByRole("textbox", { name: "cAdtree home folder address" }).fill("D:\\Cadtree");
  await completeSetup(page);

  await expect(page.getByRole("heading", { name: "My workspaces.", exact: true })).toBeVisible();
  await expect(page.getByText("Create your first workspace")).toBeVisible();

  // 1. Sidebar tutorial entry is visible and works before any workspace or project exists.
  await expect(learnButton).toBeVisible();
  await expect(learnButton).toBeEnabled();

  // 3. Copy home path action is visible immediately and vertically aligned with the home name.
  const copyHomeButton = page.getByRole("button", { name: "Copy home path", exact: true });
  await expect(copyHomeButton).toBeVisible();
  const rowAlignment = await page.locator(".home-identity-meta").evaluate((row) => {
    const name = row.querySelector("p")!.getBoundingClientRect();
    const button = row.querySelector("button")!.getBoundingClientRect();
    return Math.abs((name.top + name.height / 2) - (button.top + button.height / 2));
  });
  expect(rowAlignment).toBeLessThan(1.5);
  await page.screenshot({
    path: "artifacts/screenshots/sidebar-tutorial-new-home-desktop.png",
    fullPage: false,
  });

  const beforeHomeCopy = await page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.length);
  await copyHomeButton.click();
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.length),
  ).toBe(beforeHomeCopy + 1);
  expect(
    await page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.at(-1)),
  ).toBe("D:\\Cadtree");
  await expect(page.locator(".path-feedback")).toHaveText("Home path copied");
  await page.screenshot({
    path: "artifacts/screenshots/home-copy-path-feedback.png",
    fullPage: false,
  });

  // Open Learn cAdtree from the sidebar while still having 0 workspaces/projects.
  await learnButton.click();
  const learnDialog = page.getByRole("dialog", { name: "Learn cAdtree", exact: true });
  await expect(learnDialog).toBeVisible();
  await expect(learnDialog.getByRole("article")).toHaveCount(5);
  await learnDialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(learnDialog).toHaveCount(0);

  // Mobile 390px check on new home screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(learnButton).toBeVisible();
  await expect(copyHomeButton).toBeVisible();
  expect(
    await page.locator("body").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/screenshots/sidebar-tutorial-new-home-mobile.png",
    fullPage: false,
  });

  await page.setViewportSize({ width: 1366, height: 768 });

  // Create a workspace (tutorial entry stays visible before any project exists).
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await page.getByRole("textbox", { name: "Workspace name" }).fill("Designs");
  await page.getByRole("dialog").getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Designs.", exact: true })).toBeVisible();
  await expect(learnButton).toBeVisible();

  // Create a project and check landing on Changes with Copy Main folder path + Copy working folder path.
  await page.getByRole("button", { name: "Create project", exact: true }).click();
  await page.getByRole("textbox", { name: "Project name" }).fill("Bracket");
  await page.getByRole("dialog").getByRole("button", { name: "Create project", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("heading", { name: "Changes.", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ready for your first version", exact: true })).toBeVisible();

  // At 1366x768, the Explorer's selected "Main" row fits without clipping.
  const mainClip = await page.evaluate(() => {
    const items = document.querySelector(".desktop-workspace-tree .tree-items")!.getBoundingClientRect();
    const main = document.querySelector('.desktop-workspace-tree [role="treeitem"][data-branch-id="branch-main"]')!.getBoundingClientRect();
    return { top: main.top >= items.top - 1, bottom: main.bottom <= items.bottom + 1 };
  });
  expect(mainClip).toEqual({ top: true, bottom: true });

  const expectedMain = "D:\\Cadtree\\Designs\\projects\\Bracket\\working\\main";
  const bannerCopyButton = page.getByRole("button", { name: "Copy Main folder path", exact: true });
  const changesCopyButton = page.getByRole("button", { name: "Copy working folder path", exact: true });
  await expect(bannerCopyButton).toBeVisible();
  await expect(changesCopyButton).toBeVisible();
  await page.screenshot({
    path: "artifacts/screenshots/project-created-copy-main-desktop.png",
    fullPage: false,
  });

  const beforeBannerCopy = await page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.length);
  await bannerCopyButton.click();
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.length),
  ).toBe(beforeBannerCopy + 1);
  expect(
    await page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.at(-1)),
  ).toBe(expectedMain);
  await expect(page.locator(".path-feedback")).toHaveText("Folder path copied");

  // Short-height rail checks: Account must never cover Settings at 1366x600 or 1366x560.
  const settingsButton = nav.getByRole("button", { name: "Settings", exact: true });
  const accountButton = page.locator(".navigation-rail .rail-account");
  await settingsButton.click();
  for (const height of [600, 560]) {
    await page.setViewportSize({ width: 1366, height });
    const overlap = await page.evaluate(() => {
      const navBox = document.querySelector(".rail-navigation")!.getBoundingClientRect();
      const settingsBox = document.querySelector('[aria-label="Settings"]')!.getBoundingClientRect();
      const accountBox = document.querySelector(".rail-account")?.getBoundingClientRect();
      return {
        navBoundedByAccount: !accountBox || navBox.bottom <= accountBox.top + 0.5,
        settingsInsideNav: settingsBox.top >= navBox.top - 1 && settingsBox.bottom <= navBox.bottom + 1,
        settingsAboveAccount: !accountBox || settingsBox.bottom <= accountBox.top + 0.5,
      };
    });
    expect(overlap).toEqual({
      navBoundedByAccount: true,
      settingsInsideNav: true,
      settingsAboveAccount: true,
    });
    await expect(accountButton).toBeVisible();
  }
  await page.setViewportSize({ width: 1366, height: 768 });

  // Mobile 390px check after project creation.
  await nav.getByRole("button", { name: "Changes", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(changesCopyButton).toBeVisible();
  expect(
    await page.locator("body").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/screenshots/project-created-copy-main-mobile.png",
    fullPage: false,
  });

  await page.setViewportSize({ width: 1366, height: 768 });

  // Navigate away and back; wait specifically for the post-click copy before removing clipboard.
  await nav.getByRole("button", { name: "History", exact: true }).click();
  await nav.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(changesCopyButton).toBeVisible();
  const beforeChangesCopy = await page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.length);
  await changesCopyButton.click();
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.length),
  ).toBe(beforeChangesCopy + 1);
  expect(
    await page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.at(-1)),
  ).toBe(expectedMain);
  await expect(page.locator(".path-feedback")).toHaveText("Folder path copied");

  // Verify non-HTTPS / denied clipboard fallback opens with focus and full path selected.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
  });
  await changesCopyButton.click();
  const manualDialog = page.getByRole("dialog", { name: "Copy path manually", exact: true });
  await expect(manualDialog).toBeVisible();
  const manualField = manualDialog.getByRole("textbox", { name: "Path to copy" });
  await expect(manualField).toHaveValue(expectedMain);
  await expect(manualField).toBeFocused();
  expect(
    await manualField.evaluate((el: HTMLTextAreaElement) => ({
      start: el.selectionStart,
      end: el.selectionEnd,
      len: el.value.length,
    })),
  ).toEqual({ start: 0, end: expectedMain.length, len: expectedMain.length });
  await manualDialog.getByRole("button", { name: "Close", exact: true }).click();

  // Reopen existing home and confirm Copy home path is offered there too.
  await page.goto("/");
  await page.getByRole("button", { name: /^Return to tutorial-sidebar-/ }).click();
  await expect(page.getByRole("button", { name: "Copy home path", exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});

test("short windows: home setup actions stay reachable and a new project's Main row is in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/");
  await page.evaluate(async () => {
    const storage = await navigator.storage.getDirectory();
    const home = await storage.getDirectoryHandle(`tutorial-short-${crypto.randomUUID()}`, {
      create: true,
    });
    Object.assign(window, { showDirectoryPicker: async () => home });
  });
  await page.getByRole("button", { name: "Start my cAdtree home", exact: true }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  const complete = page.getByRole("button", { name: "Complete setup", exact: true });
  // The expanded address help makes the dialog scroll; its actions must not need scrolling.
  await expect(complete).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1366, height: 560 });
  await expect(complete).toBeInViewport({ ratio: 1 });

  await page.getByRole("textbox", { name: "cAdtree home folder address" }).fill("D:\\Cadtree");
  await complete.click();
  await page.getByRole("button", { name: "Use this address", exact: true }).click();
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await page.getByRole("textbox", { name: "Workspace name" }).fill("Designs");
  await page.getByRole("dialog").getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Designs.", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Create project", exact: true }).click();
  await page.getByRole("textbox", { name: "Project name" }).fill("Bracket");
  await page.getByRole("dialog").getByRole("button", { name: "Create project", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ready for your first version", exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const items = document.querySelector(".desktop-workspace-tree .tree-items")!.getBoundingClientRect();
        const main = document
          .querySelector('.desktop-workspace-tree [role="treeitem"][data-branch-id="branch-main"]')!
          .getBoundingClientRect();
        return main.top >= items.top - 1.5 && main.bottom <= items.bottom + 1.5;
      }),
    )
    .toBe(true);

  // Shrinking the window with the project open keeps the selected row in view.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.setViewportSize({ width: 1366, height: 500 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const items = document.querySelector(".desktop-workspace-tree .tree-items")!.getBoundingClientRect();
        const main = document
          .querySelector('.desktop-workspace-tree [role="treeitem"][data-branch-id="branch-main"]')!
          .getBoundingClientRect();
        return main.top >= items.top - 1.5 && main.bottom <= items.bottom + 1.5;
      }),
    )
    .toBe(true);
});
