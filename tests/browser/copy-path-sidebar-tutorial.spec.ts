import { test, expect } from "@playwright/test";

test("sidebar tutorial entry, home copy-path, and Main working folder copy-path across desktop, mobile, fallback, and dark mode", async ({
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
  const learnButton = nav.getByRole("button", { name: "Learn cAdtree", exact: true });

  // Visible on welcome screen too.
  await expect(learnButton).toBeVisible();

  // Create a new Cadtree home.
  await page.getByRole("button", { name: "Start my Cadtree home", exact: true }).click();
  await page.getByRole("textbox", { name: "Cadtree home folder address" }).fill("D:\\Cadtree");
  await page.getByRole("button", { name: "Complete setup", exact: true }).click();

  await expect(page.getByRole("heading", { name: "My workspaces.", exact: true })).toBeVisible();
  await expect(page.getByText("Create your first workspace")).toBeVisible();

  // 1. Sidebar tutorial entry is visible and works before any workspace or project exists.
  await expect(learnButton).toBeVisible();
  await expect(learnButton).toBeEnabled();

  // 3. Copy home path action is visible immediately after creating the home.
  const copyHomeButton = page.getByRole("button", { name: "Copy home path", exact: true });
  await expect(copyHomeButton).toBeVisible();
  await page.screenshot({
    path: "artifacts/screenshots/sidebar-tutorial-new-home-desktop.png",
    fullPage: false,
  });

  await copyHomeButton.click();
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.at(-1)),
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

  const expectedMain = "D:\\Cadtree\\Designs\\projects\\Bracket\\working\\main";
  const bannerCopyButton = page.getByRole("button", { name: "Copy Main folder path", exact: true });
  const changesCopyButton = page.getByRole("button", { name: "Copy working folder path", exact: true });
  await expect(bannerCopyButton).toBeVisible();
  await expect(changesCopyButton).toBeVisible();
  await page.screenshot({
    path: "artifacts/screenshots/project-created-copy-main-desktop.png",
    fullPage: false,
  });

  await bannerCopyButton.click();
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.at(-1)),
  ).toBe(expectedMain);
  await expect(page.locator(".path-feedback")).toHaveText("Folder path copied");

  // Mobile 390px check after project creation.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(changesCopyButton).toBeVisible();
  expect(
    await page.locator("body").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/screenshots/project-created-copy-main-mobile.png",
    fullPage: false,
  });

  // Dark colorScheme check.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(changesCopyButton).toBeVisible();
  await page.screenshot({
    path: "artifacts/screenshots/project-created-copy-main-dark.png",
    fullPage: false,
  });
  await page.emulateMedia({ colorScheme: "light" });

  // Navigate away and back; dismiss notice; Copy working folder path remains reachable.
  await nav.getByRole("button", { name: "History", exact: true }).click();
  await nav.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(changesCopyButton).toBeVisible();
  await changesCopyButton.click();
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { copiedPaths: string[] }).copiedPaths.at(-1)),
  ).toBe(expectedMain);

  // Verify non-HTTPS / denied clipboard fallback (no silent failure).
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
  });
  await changesCopyButton.click();
  const manualDialog = page.getByRole("dialog", { name: "Copy path manually", exact: true });
  await expect(manualDialog).toBeVisible();
  await expect(manualDialog.getByRole("textbox", { name: "Path to copy" })).toHaveValue(expectedMain);
  await manualDialog.getByRole("button", { name: "Close", exact: true }).click();

  // Reopen existing home and confirm Copy home path is offered there too.
  await page.reload();
  await page.getByRole("button", { name: /^Return to tutorial-sidebar-/ }).click();
  await expect(page.getByRole("button", { name: "Copy home path", exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});
