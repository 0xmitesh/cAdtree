import { waitForScan } from "./rescan";
import { test, expect, type Page } from "@playwright/test";
import { completeSetup } from "./complete-setup";
test.describe.configure({ timeout: 120_000 });
const resume = (page: Page) => page.getByRole("button", { name: "Continue with Actuator preview" });
const idle = (page: Page) => expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
const draftKeys = (page: Page) => page.evaluate(() =>
  Object.keys(sessionStorage).filter(key => key.startsWith("cadtree.draft.")));

async function openFixture(page: Page) {
  const width = 1366;
  await page.setViewportSize({ width, height: 844 });
  await page.goto("/");
  const fixture = await page.evaluate(async () => {
    const url = "/tests/apply-preview-seed.ts";
    return (await import(/* @vite-ignore */ url)).seedApplyPreviewReview();
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Return to Synthetic application preview/ })
    .click();
  await page
    .getByRole("textbox", { name: "cAdtree home folder address" })
    .fill("D:\\Synthetic activity");
  await completeSetup(page);
  const tree = page.getByRole("tree", { name: "Workspace explorer" });

  await tree
    .getByRole("treeitem", {
      name: "Application preview review",
      exact: true,
    })
    .click();

  await tree
    .getByRole("treeitem", {
      name: "Actuator preview, Application preview review",
      exact: true,
    })
    .click();
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: "Changes", exact: true }).click();
  await waitForScan(page);
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
  return fixture;
}

test("reload keeps draft text, warns about attachments and clears the saved draft", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await openFixture(page);
  const summary = page.getByRole("textbox", { name: /What changed/ });
  await summary.fill("Main draft stays intact during case review");
  await page
    .locator(".capture-form summary", { hasText: "More detail" })
    .first()
    .click();
  await page
    .getByRole("textbox", { name: "Overall: Why", exact: true })
    .fill("Overall session draft");
  await page
    .getByRole("button", {
      name: "Add note for Parts/Part-X.SLDPRT",
      exact: true,
    })
    .click();
  await page
    .getByRole("textbox", {
      name: "Parts/Part-X.SLDPRT: Note",
      exact: true,
    })
    .fill("Part session draft");
  await page.getByRole("button", { name: /Attach reference files/ }).click();
  await page.locator('.revision-attachments input[type=file]:visible').setInputFiles({
    name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("private contents"),
  });
  await page.getByLabel("Reference note for report.txt").fill("Check the dimensions");

  await page.reload();
  await expect(summary).toHaveValue("Main draft stays intact during case review");
  await expect(page.getByLabel("Parts/Part-X.SLDPRT: Note")).toHaveValue("Part session draft");
  await expect(page.getByLabel("Overall: Why")).toHaveValue("Overall session draft");
  await expect(page.getByText(/Attachments and reference selections were not restored/)).toBeVisible();
  await expect(page.getByText("report.txt: Check the dimensions")).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("private contents");
  await page.getByRole("button", { name: "Save version", exact: true }).click();
  await expect(page.getByText(/Saved V6 on this case/)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => draftKeys(page)).toEqual([]);
  await page.reload();
  await expect(page.getByText(/No changes since/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("each tab keeps its own project, case and page, including when signed out", async ({ page, context }) => {
  const fixture = await openFixture(page);
  const summary = page.getByRole("textbox", { name: /What changed/ });
  await summary.fill("Only Main");
  const tree = page.getByRole("tree", { name: "Workspace explorer" });
  await tree.getByRole("treeitem", { name: /^Part-X redesign,/ }).click();
  await idle(page);
  await expect(summary).toHaveValue("");
  const other = await context.newPage();
  await other.goto("/");
  await resume(other).click();
  await expect(other.locator(".project-context-case")).toHaveText("Case: Part-X redesign");
  await idle(other);
  await other.getByRole("treeitem", { name: "Application preview review", exact: true }).click();
  await other.getByRole("button", { name: "Create project", exact: true }).click();
  const dialog = other.getByRole("dialog", { name: "Create project" });
  await dialog.getByRole("textbox", { name: "Project name" }).fill("Second");
  await dialog.getByRole("button", { name: "Create project", exact: true }).click();
  await expect(other.locator(".project-context-name")).toHaveText("Second");
  await idle(other);
  await other.evaluate(() => (window as any).__CADTREE_TEST_AUTH_CONTROL__.setUser(null));
  await other.reload();
  await expect(other.locator(".project-context-name")).toHaveText("Second");
  await expect(other.getByRole("button", { name: "Account" })).toContainText("Optional");
  for (const name of ["History", "References", "Settings", "Changes"]) {
    const button = page.getByRole("navigation").getByRole("button", { name, exact: true });
    await button.click();
    await page.reload();
    await expect(button).toHaveAttribute("aria-current", "page", { timeout: 15_000 });
    await idle(page);
    await expect(page.locator(".project-context-header")).toHaveAttribute("data-branch-id", fixture.safeCaseId);
    expect(await page.evaluate(() => location.href + JSON.stringify(history.state))).not.toContain(fixture.safeCaseId);
  }
  await expect(summary).toHaveValue("");
  await page.getByRole("navigation").getByRole("button", { name: "My workspaces" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome to cAdtree" })).toBeAttached();
  await expect(page.locator(".project-context-header")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue with Second" })).toBeVisible();
  await page.getByRole("button", { name: "Continue with Second" }).click();
  await expect(page.locator(".project-context-name")).toHaveText("Second");
  await expect(summary).toHaveValue("");
  await idle(page);
  await tree.getByRole("treeitem", { name: /^Actuator preview,/ }).click();
  await idle(page);
  await tree.getByRole("treeitem", { name: /^Main, Actuator preview,/ }).click();
  await page.getByRole("navigation").getByRole("button", { name: "Changes", exact: true }).click();
  await expect(summary).toHaveValue("Only Main");
});

test("reload never asks for folder access or writes guides, and denied access ends on Welcome", async ({ page }) => {
  await openFixture(page);
  await page.addInitScript(() => {
    const calls = { requests: 0, writes: 0 };
    Object.assign(window, { calls });
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: async () => sessionStorage.getItem("permission") ?? "granted",
      requestPermission: async () => {
        calls.requests++;
        sessionStorage.removeItem("permission");
        return "granted";
      },
    });
    const write = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (...args) {
      calls.writes++;
      return write.apply(this, args);
    };
  });
  const calls = () => page.evaluate(() => (window as any).calls);
  await page.reload();
  await expect(page.locator(".project-context-name")).toHaveText("Actuator preview");
  await idle(page);
  expect(await calls()).toEqual({ requests: 0, writes: 0 });
  await page.evaluate(() => sessionStorage.setItem("permission", "prompt"));
  await page.reload();
  await expect(resume(page)).toHaveAccessibleDescription(/Your browser may ask/);
  expect(await calls()).toEqual({ requests: 0, writes: 0 });
  await resume(page).click();
  await expect(page.getByRole("heading", { name: "Changes." })).toBeVisible();
  await idle(page);
  expect((await calls()).requests).toBe(1);
  await page.evaluate(() => sessionStorage.setItem("permission", "denied"));
  await page.reload();
  await expect(page.getByText(/folder access was denied/)).toBeVisible();
  expect(await calls()).toEqual({ requests: 0, writes: 0 });
  await page.reload();
  await expect(resume(page)).toBeEnabled();
  await expect(page.getByText(/folder access was denied/)).toHaveCount(0);
});

test("a duplicate blocks reload, a move follows identity, and a missing project stays missing", async ({ page }) => {
  const fixture = await openFixture(page);
  const container = fixture.vaultPath.slice(0, -1);
  const moved = [...container.slice(0, -1), "Moved"];
  const change = (step: "copy" | "move" | "damage" | "remove") => page.evaluate(async args => {
    const { rootName, container, moved, step } = args;
    const adapter = "/src/engine/fs-adapter.ts";
    const service = "/src/engine/copy-service.ts";
    const { RealFileSystemAdapter } = await import(/* @vite-ignore */ adapter);
    const { copyVerifiedTree } = await import(/* @vite-ignore */ service);
    const root = new RealFileSystemAdapter(await (await navigator.storage.getDirectory()).getDirectoryHandle(rootName));
    if (step === "copy") {
      await copyVerifiedTree(await root.getDirectory(container), await root.getDirectory(moved, { create: true }));
    } else if (step === "damage") {
      await root.writeFileText([...moved, ".cadtree", "ready.json"], "{ broken");
    } else {
      await root.removeEntry(step === "move" ? container : moved, { recursive: true });
    }
  }, { rootName: fixture.rootName, container, moved, step });
  await change("copy");
  await page.reload();
  await expect(page.getByText(/ID exists at more than one location/)).toBeVisible();
  await change("move");
  await resume(page).click();
  await expect(page.getByText(/folder was renamed to 'Moved'/)).toBeVisible();
  await idle(page);
  await change("damage");
  await page.reload();
  await expect(page.getByText(/^This project is read-only/).first()).toBeVisible();
  await idle(page);
  await change("remove");
  await page.reload();
  await expect(page.getByText(/folder can't be found in the workspace/)).toBeVisible();
  await expect(resume(page)).toBeEnabled();
});

test("stale file notes stay with their original path and cannot be saved on a different change", async ({ page }) => {
  const fixture = await openFixture(page);
  await page.getByRole("textbox", { name: /What changed/ }).fill("Inspect edits");
  await page.getByRole("button", { name: "Add note for Parts/Part-X.SLDPRT" }).click();
  await page.getByLabel("Parts/Part-X.SLDPRT: Note").fill("Only for Part-X");
  await page.evaluate(async fixture => {
    const url = "/tests/application-fixture.ts";
    await (await import(/* @vite-ignore */ url)).cleanFixtureMain(fixture);
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(fixture.rootName);
    for (const part of fixture.workingPaths["branch-main"]) dir = await dir.getDirectoryHandle(part);
    const writer = await (await dir.getFileHandle("Another.txt", { create: true })).createWritable();
    await writer.write("different file");
    await writer.close();
  }, fixture);
  await page.reload();
  await expect(page.getByText("Another.txt", { exact: true })).toBeVisible();
  await expect(page.getByText(/Draft notes refer to paths no longer/)).toBeVisible();
  await expect(page.getByLabel("Parts/Part-X.SLDPRT: Note")).toHaveValue("Only for Part-X");
  await expect(page.getByRole("button", { name: "Save version", exact: true })).toBeDisabled();
});

test("blocked tab storage does not break typing or saving", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "sessionStorage", {
    get() { throw new DOMException("Access blocked", "SecurityError"); },
  }));
  await openFixture(page);
  await page.getByRole("textbox", { name: /What changed/ }).fill("Keep working");
  await page.getByRole("button", { name: "Save version", exact: true }).click();
  await expect(page.getByText(/Saved V6 on this case/)).toBeVisible({ timeout: 30_000 });
});

test("copied tab storage does not open a project on a new visit, and Forget removes its shortcut", async ({ page }) => {
  await openFixture(page);
  const popup = page.waitForEvent("popup");
  await page.evaluate(() => { window.open("/", "_blank"); });
  const copy = await popup;
  await expect(resume(copy)).toBeVisible();
  await expect(copy.locator(".project-context-header")).toHaveCount(0);
  await copy.getByRole("button", { name: /^All homes/ }).click();
  await copy.getByRole("button", { name: /^Forget Synthetic application preview/ }).click();
  await expect(copy.getByText(/Its folder and files were not changed/)).toBeVisible();
  await copy.reload();
  await expect(copy.getByRole("button", { name: "Open my cAdtree home" })).toBeVisible();
  await expect(resume(copy)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/no longer remembers that home/)).toBeVisible();
  await expect(resume(page)).toHaveCount(0);
});
