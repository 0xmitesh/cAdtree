import { waitForScan } from "./rescan";
import { test, expect, type Page } from "@playwright/test";
import { completeSetup } from "./complete-setup";

/** Rewrites one stored file in the disposable browser-storage home; returns its previous text. */
const rewrite = (page: Page, rootName: string, segments: string[], text: string) =>
  page.evaluate(
    async ({ rootName, segments, text }) => {
      let folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(rootName);
      for (const name of segments.slice(0, -1)) folder = await folder.getDirectoryHandle(name);
      const file = await folder.getFileHandle(segments[segments.length - 1]);
      const before = await (await file.getFile()).text();
      const writer = await file.createWritable();
      await writer.write(text);
      await writer.close();
      return before;
    },
    { rootName, segments, text },
  );

test("actual App: a saved record damaged while the project is open shows in History on return", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 844 });
  await page.goto("/");
  const fixture = await page.evaluate(async () => {
    const url = "/tests/apply-preview-seed.ts";
    return (await import(/* @vite-ignore */ url)).seedApplyPreviewReview();
  });
  await page.reload();
  await page.getByRole("button", { name: /Return to Synthetic application preview/ }).click();
  await page.getByRole("textbox", { name: "cAdtree home folder address" }).fill("D:\\Synthetic application");
  await completeSetup(page);
  const tree = page.getByRole("tree", { name: "Workspace explorer" });
  await tree.getByRole("treeitem", { name: "Application preview review", exact: true }).click();
  await tree.getByRole("treeitem", { name: "Actuator preview, Application preview review", exact: true }).click();
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
  await page.getByRole("navigation").getByRole("button", { name: "History", exact: true }).click();
  const selected = page.getByRole("complementary", { name: "Version details" });
  await page.getByRole("button", { name: /V1: Base with 5 files/ }).press("Enter");
  await expect(page.getByRole("button", { name: /V2: Main with 20 files/ })).toBeVisible();
  const readOnly = page.getByText(/^This project is read-only\./).first();
  const needsAttention = page.getByText("History needs attention.", { exact: true });

  const manifest = [...fixture.vaultPath, "revisions", `${fixture.ids[1]}.manifest.json`];
  const original = await rewrite(page, fixture.rootName, manifest, "{ damaged");
  await waitForReread(page);
  await expect(readOnly).toBeVisible();
  await expect(needsAttention).toBeVisible();
  await expect(page.getByRole("button", { name: /V2: Main with 20 files/ })).toHaveCount(0);
  await expect(selected).toContainText("Base with 5 files");

  await rewrite(page, fixture.rootName, manifest, original);
  await waitForScan(page);
  await expect(page.getByText(/^This project is read-only\./)).toHaveCount(0);
  await expect(needsAttention).toHaveCount(0);
  await expect(page.getByRole("button", { name: /V2: Main with 20 files/ })).toBeVisible();
  await expect(selected).toContainText("Base with 5 files");
  expect(errors).toEqual([]);
});

test("actual App: a renamed project with a damaged case record remembers the case it shows", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  const fixture = await page.evaluate(async () => {
    const url = "/tests/apply-preview-seed.ts";
    return (await import(/* @vite-ignore */ url)).seedApplyPreviewReview();
  });
  await page.reload();
  await page.getByRole("button", { name: /Return to Synthetic application preview/ }).click();
  await page.getByRole("textbox", { name: "cAdtree home folder address" }).fill("D:\\Synthetic application");
  await completeSetup(page);
  const tree = page.getByRole("tree", { name: "Workspace explorer" });
  await tree.getByRole("treeitem", { name: "Application preview review", exact: true }).click();
  await tree.getByRole("treeitem", { name: "Actuator preview, Application preview review", exact: true }).click();
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
  await tree
    .getByRole("treeitem", { name: "Part-X redesign, Actuator preview, Application preview review", exact: true })
    .click();
  const remembered = () =>
    page.evaluate(async () => {
      const url = "/src/engine/idb-store.ts";
      return (await (await import(/* @vite-ignore */ url)).getRememberedWorkspace())?.activeBranchId;
    });
  await expect.poll(remembered).toBe(fixture.safeCaseId);

  const container: string[] = fixture.vaultPath.slice(0, -1);
  await rewrite(page, fixture.rootName, [...fixture.vaultPath, "branches", `${fixture.safeCaseId}.branch.json`], "{ damaged");
  await page.evaluate(
    async ({ rootName, container }) => {
      const adapterUrl = "/src/engine/fs-adapter.ts";
      const copyUrl = "/src/engine/copy-service.ts";
      const { RealFileSystemAdapter } = await import(/* @vite-ignore */ adapterUrl);
      const { copyVerifiedTree } = await import(/* @vite-ignore */ copyUrl);
      const root = new RealFileSystemAdapter(await (await navigator.storage.getDirectory()).getDirectoryHandle(rootName));
      const renamed = [...container.slice(0, -1), `${container[container.length - 1]} renamed`];
      await copyVerifiedTree(await root.getDirectory(container), await root.getDirectory(renamed, { create: true }));
      await root.removeEntry(container, { recursive: true });
    },
    { rootName: fixture.rootName, container },
  );
  await waitForReread(page);
  await expect(page.getByText(/^This project is read-only\./).first()).toBeVisible();
  await expect.poll(remembered).toBe("branch-main");
});

/** Returns to the window. A read-only project gets no new scan result, so there is no scan time to wait for. */
async function waitForReread(page: Page) {
  await page.evaluate(async () => {
    const url = "/src/app/useAutoRefresh.ts";
    const { autoRefreshTiming } = await import(/* @vite-ignore */ url);
    Object.assign(autoRefreshTiming, { debounceMs: 20, minIntervalMs: 0, retryMs: 20 });
    window.dispatchEvent(new Event("focus"));
  });
}
