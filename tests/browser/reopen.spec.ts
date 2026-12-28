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
  await expect(page.getByText(/Reload keeps text only/)).toBeVisible();
  await expect(page.getByText("report.txt: Check the dimensions")).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("private contents");
  await page.getByRole("button", { name: "Save version", exact: true }).click();
  await expect(page.getByText(/Saved V6 on this case/)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => draftKeys(page)).toEqual([]);
  await page.reload();
  await expect(page.getByText(/No changes since/)).toBeVisible();
  expect(errors).toEqual([]);
});

async function promptOnce(page: Page, refusal: string) {
  await page.addInitScript(result => {
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: async () => sessionStorage.getItem("permission") ?? "granted",
      requestPermission: async () => {
        if (sessionStorage.getItem("refuse")) {
          sessionStorage.removeItem("refuse");
          return result;
        }
        sessionStorage.removeItem("permission");
        return "granted";
      },
    });
  }, refusal);
  await page.evaluate(() => {
    sessionStorage.setItem("permission", "prompt");
    sessionStorage.setItem("refuse", "yes");
  });
  await page.reload();
  await resume(page).click();
  await expect(page.getByText(/folder access was denied/)).toBeVisible();
  await expect(resume(page)).toBeEnabled();
}

for (const refusal of ["denied", "prompt"]) test(`retry after ${refusal} keeps the page`, async ({ page }) => {
  await openFixture(page);
  const references = page.getByRole("navigation").getByRole("button", { name: "References" });
  await references.click();
  const place = () => page.evaluate(() => sessionStorage.getItem("cadtree.place"));
  const before = await place();
  await promptOnce(page, refusal);
  await shots(page, "retry");
  expect.soft(await place()).toEqual(before);
  await resume(page).click();
  await expect(references).toHaveAttribute("aria-current", "page");
});

test("each tab keeps its own project, case and page, including when signed out", async ({ page, context }) => {
  const fixture = await openFixture(page);
  const summary = page.getByRole("textbox", { name: /What changed/ });
  await summary.fill("Only Main");
  const tree = page.getByRole("tree", { name: "Workspace explorer" });
  await tree.getByRole("treeitem", { name: /^Part-X redesign,/ }).click();
  await idle(page);
  await expect(summary).toHaveValue("");
  await promptOnce(page, "prompt");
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
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(resume(page)).toHaveAccessibleDescription(/Your browser may ask/);
  }
  await resume(page).click();
  await expect(page.locator(".project-context-header")).toHaveAttribute("data-branch-id", fixture.safeCaseId);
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
  await expect(page.getByText(/folder access was denied/)).toBeVisible();
  await resume(page).click();
  await expect(page.locator(".project-context-name")).toHaveText("Actuator preview");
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
  await page.reload();
  await resume(page).click();
  await page.getByRole("navigation").getByRole("button", { name: "Changes", exact: true }).click();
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

async function shots(page: Page, name: string) {
  const folder = process.env.CADTREE_REOPEN_SHOTS;
  if (!folder) return;
  await idle(page);
  for (const width of [1366, 375]) {
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: `${folder}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1366, height: 844 });
}

test("reload shows installation failures on Welcome", async ({ page }) => {
  await openFixture(page);
  await page.route("**/engine/content-check.ts*", async route => {
    const response = await route.fetch();
    const source = await response.text();
    await route.fulfill({ response, body: source.replace(/async function applyKnownDamage\([^)]*\)\s*\{/, '$& throw new Error("Test damage check failed");') });
  });
  await page.reload();
  await expect(page.getByText(/Test damage check failed/)).toBeVisible();
  await expect(resume(page)).toBeVisible();
});

for (const target of ["project", "home"]) test(`cancel during home memory lookup stops the entire ${target} install`, async ({ page }) => {
  await openFixture(page);
  await page.route("**/app/useOperation.ts*", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("const abort = new AbortController()", "$&; window.cancelOpen = () => abort.abort()");
    await route.fulfill({ response, body });
  });
  await page.route("**/App.tsx*", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/const switchHomeMemory = async [^{]+\{/, "$& await Promise.resolve(); window.cancelOpen(); window.cancelled = true;");
    await route.fulfill({ response, body });
  });
  if (target === "home") {
    await page.goto("/");
    await page.getByRole("button", { name: /Return to Synthetic/ }).click();
  } else await page.reload();
  await page.waitForFunction(() => (window as any).cancelled, null, { timeout: 8000 });
  await idle(page);
  await expect(page.locator(".project-context-name")).toHaveCount(0);
  await expect(resume(page)).toBeEnabled();
  if (target === "project") expect(await page.evaluate(() => sessionStorage.getItem("cadtree.place"))).toBeTruthy();
});

test("a failed Explorer open leaves My workspaces and its error visible", async ({ page }) => {
  await openFixture(page);
  await page.route("**/engine/content-check.ts*", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/async function applyKnownDamage\([^)]*\)\s*\{/, '$& throw new Error("Test damage check failed");');
    await route.fulfill({ response, body });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Return to Synthetic/ }).click();
  await page.getByRole("button", { name: "Expand Application preview review" }).click();
  await expect(page.getByRole("heading", { name: "My workspaces." })).toBeVisible();
  await page.getByRole("treeitem", { name: "Actuator preview, Application preview review", exact: true }).click();
  await idle(page);
  await shots(page, "failed-tree");
  await expect(page.getByText(/Test damage check failed/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "My workspaces." })).toBeVisible();
});

test("a home removed and re-added while waiting for permission has a different key", async ({ page }) => {
  await openFixture(page);
  await promptOnce(page, "prompt");
  await page.evaluate(async () => {
    const url = "/src/engine/idb-store.ts";
    const prefs = await import(/* @vite-ignore */ url);
    const saved = await prefs.getRememberedHome();
    await prefs.forgetHome((await prefs.listRememberedHomes())[0].key);
    await prefs.rememberHome(saved);
  });
  await resume(page).click();
  await expect(page.getByText(/no longer remembers that home/)).toBeVisible();
});

test("rapid reload retains the project and focuses the main region", async ({ page }) => {
  await openFixture(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("delay")) {
      sessionStorage.removeItem("delay");
      Object.assign(FileSystemHandle.prototype, { queryPermission: () => new Promise(() => {}) });
    }
  });
  await page.evaluate(() => sessionStorage.setItem("delay", "yes"));
  await page.reload();
  await expect(page.getByText("Opening project...")).toBeVisible();
  await page.keyboard.press("Tab");
  await page.reload();
  await expect(page.locator(".project-context-name")).toHaveText("Actuator preview");
  await idle(page);
  await expect(page.locator("main")).toBeFocused();
  await expect.soft(page.locator("main")).toHaveCSS("outline-style", "none");
  await page.locator("main").click({ position: { x: 2, y: 2 } });
  await expect.soft(page.locator("main")).toHaveCSS("outline-style", "none");
  await shots(page, "reopened");
  await page.keyboard.press("Tab");
  await expect(page.locator("button:focus-visible, a:focus-visible, [tabindex]:focus-visible").first()).toHaveCSS("outline-style", "solid");
  await page.addInitScript(() => {
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: async () => {
        if (!document.getElementById("focused-control")) {
          const button = document.createElement("button");
          button.id = "focused-control";
          document.body.append(button);
          button.focus();
        }
        return "granted";
      },
    });
  });
  await page.reload();
  await expect(page.locator(".project-context-name")).toHaveText("Actuator preview");
  await idle(page);
  await expect(page.locator("#focused-control")).toBeFocused();
});

test("missing case stays on Welcome and clears the failed place", async ({ page }) => {
  const fixture = await openFixture(page);
  await page.getByRole("treeitem", { name: /^Part-X redesign,/ }).click();
  await idle(page);
  await page.getByRole("navigation").getByRole("button", { name: "Settings" }).click();
  await page.evaluate(async f => {
    let root = await (await navigator.storage.getDirectory()).getDirectoryHandle(f.rootName);
    for (const part of [...f.vaultPath, "branches"]) root = await root.getDirectoryHandle(part);
    sessionStorage.setItem("caseRecord", await (await (await root.getFileHandle(f.safeCaseId + ".branch.json")).getFile()).text());
    await root.removeEntry(f.safeCaseId + ".branch.json");
  }, fixture);
  await page.reload();
  await expect(page.getByText(/case is no longer available/)).toBeVisible();
  await expect(resume(page)).toBeVisible();
  await shots(page, "missing-case");
  expect(await page.evaluate(() => sessionStorage.getItem("cadtree.place"))).toBeNull();
  await page.evaluate(async f => {
    let root = await (await navigator.storage.getDirectory()).getDirectoryHandle(f.rootName);
    for (const part of [...f.vaultPath, "branches"]) root = await root.getDirectoryHandle(part);
    const writer = await (await root.getFileHandle(f.safeCaseId + ".branch.json", { create: true })).createWritable();
    await writer.write(sessionStorage.getItem("caseRecord")!);
    await writer.close();
  }, fixture);
  await resume(page).click();
  await idle(page);
  await shots(page, "retry-cleared");
  await expect(page.locator(".project-context-name")).toBeVisible();
  await expect(page.getByRole("heading", { name: "History." })).toBeVisible();
});

test("reject malformed file notes and do not infer a rename without a stored path", async ({ page }) => {
  await openFixture(page);
  const summary = page.getByRole("textbox", { name: /What changed/ });
  await summary.fill("Invalid draft");
  await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(k => k.startsWith("cadtree.draft."))!;
    sessionStorage[key] = JSON.stringify({ ...JSON.parse(sessionStorage[key]), fileNotes: [] });
  });
  await page.reload();
  await expect.soft(summary).toHaveValue("");
  await page.evaluate(async () => {
    const url = "/src/engine/idb-store.ts";
    const prefs = await import(/* @vite-ignore */ url);
    await prefs.rememberHome({ ...await prefs.getRememberedHome(), projectPath: undefined });
  });
  await page.goto("/");
  const secondary = page.getByRole("button", { name: /Return to Synthetic/ });
  await expect(secondary).toBeVisible();
  await shots(page, "welcome");
  expect.soft(await secondary.evaluate(el => el.firstElementChild?.tagName)).toBe("svg");
  await resume(page).click();
  await expect(page.locator(".project-context-name")).toBeVisible();
  await idle(page);
  await expect(page.getByText(/folder was renamed/)).toHaveCount(0);
});

const attach = async (page: Page, note: string) => {
  await page.getByRole("button", { name: /Attach reference files/ }).click();
  await page.locator('.revision-attachments input[type=file]:visible').setInputFiles({
    name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("report"),
  });
  if (note) await page.getByLabel("Reference note for report.txt").fill(note);
};

test("two lost attachments with identical labels keep their count across reloads", async ({ page }) => {
  await openFixture(page);
  await page.getByRole("button", { name: /Attach reference files/ }).click();
  await page.locator('.revision-attachments input[type=file]:visible').setInputFiles(
    ["one", "two"].map(data => ({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from(data) })));
  for (let i = 0; i < 3; i++) {
    await page.reload();
    await expect(page.getByText("report.txt (2)", { exact: true })).toBeVisible();
    if (i === 1) {
      await shots(page, "count");
      await attach(page, "");
      await expect(page.locator(".notice p", { hasText: /^report.txt$/ })).toBeVisible();
    }
  }
});

test("a noted attachment resolves only its exact reminder", async ({ page }) => {
  await openFixture(page);
  await attach(page, "Alpha");
  await page.locator('.revision-attachments input[type=file]:visible').setInputFiles({
    name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("other"),
  });
  await page.reload();
  await expect(page.getByText("report.txt: Alpha")).toBeVisible();
  await attach(page, "Alpha");
  await shots(page, "mixed");
  await expect(page.getByText("report.txt: Alpha")).toHaveCount(0);
  await expect(page.locator(".notice p", { hasText: /^report.txt$/ })).toBeVisible();
  await page.locator('.revision-attachments input[type=file]:visible').setInputFiles({
    name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("other"),
  });
  await page.getByLabel("Reference note for report.txt").last().fill("Beta");
  await expect(page.locator(".notice p", { hasText: /^report.txt$/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("report.txt: Beta")).toBeVisible();
  await expect(page.getByText("report.txt: Alpha")).toBeVisible();
  await expect(page.locator(".notice p", { hasText: /^report.txt$/ })).toHaveCount(0);
});

test("missing and damaged baselines cannot prove reference edits", async ({ page }) => {
  await openFixture(page);
  await page.getByRole("textbox", { name: /What changed/ }).fill("Draft");
  const stored = await page.evaluate(async () => {
    const url = "/src/app/tab-session.ts";
    const { storeDraft, readDraft } = await import(/* @vite-ignore */ url);
    const notes = { problem: "", modification: "", observations: "" };
    const explicit = [{ referenceId: "r", versionId: "v", explanation: "Keep", locator: "" }];
    const key = Object.keys(sessionStorage).find(k => k.startsWith("cadtree.draft."))!.slice("cadtree.draft.".length);
    return [{ status: "available", record: { links: [] } }, undefined, { status: "unavailable" }].map(context => {
      storeDraft(key, { references: { contexts: { base: context }, library: [] } },
        { summary: "", notes, fileNotes: {}, referenceReview: { baselineRevisionId: "base", explicit } });
      return readDraft(key)?.reminders;
    });
  });
  const uncertain = [{ name: "Reference selection could not be compared for Saved reference", text: "Keep", count: 1 }];
  await page.reload();
  await expect(page.locator(".project-context-name")).toBeVisible();
  await shots(page, "uncertain");
  expect(stored).toEqual([[{ name: "Changed reference selection for Saved reference", text: "Keep", count: 1 }], uncertain, uncertain]);
  await expect(page.getByText(uncertain[0].name + ": Keep")).toBeVisible();
});

test("reattaching resolves a reminder and another reload shows it once", async ({ page }) => {
  await openFixture(page);
  await attach(page, "Check dims");
  await page.reload();
  const reminder = page.getByText("report.txt: Check dims");
  await expect(reminder).toHaveCount(1);
  await shots(page, "reminder");
  await attach(page, "Check dims");
  await expect.soft(reminder).toHaveCount(0);
  await page.reload();
  await expect(reminder).toHaveCount(1);
});

for (const note of ["Original note", ""]) test(`reference reminders reflect edits only (note length ${note.length})`, async ({ page }) => {
  await openFixture(page);
  await attach(page, note);
  await page.getByRole("textbox", { name: /What changed/ }).fill("Save reference");
  await page.getByRole("button", { name: "Save version", exact: true }).click();
  await expect(page.getByText(/Saved V6 on this case/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /Attach reference files/ }).click();
  await expect.soft(page.getByText(/Your draft is kept below/)).toHaveCount(0);
  expect.soft(await draftKeys(page)).toEqual([]);
  await page.getByRole("button", { name: /Manage references/ }).click();
  if (note) await page.getByLabel("Reference note for report.txt 1").fill("");
  else await page.getByRole("button", { name: "Remove from this version" }).click();
  await page.reload();
  await expect(page.getByText(note ? /Changed reference selection/ : /Removed reference selection/)).toBeVisible();
});

test("folder discard clears only affected notes and Discard all clears the draft", async ({ page }) => {
  const fixture = await openFixture(page);
  await page.evaluate(async f => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(f.rootName);
    for (const part of f.workingPaths["branch-main"]) dir = await dir.getDirectoryHandle(part);
    for (const name of ["Sub", "Sub2"]) {
      const folder = await dir.getDirectoryHandle(name, { create: true });
      const writer = await (await folder.getFileHandle("nested.txt", { create: true })).createWritable();
      await writer.write("test");
      await writer.close();
    }
  }, fixture);
  await page.reload();
  for (const name of ["Sub", "Sub2"]) {
    await page.getByRole("button", { name: "Add note for " + name + "/nested.txt" }).click();
    await page.getByLabel(name + "/nested.txt: Note").fill("Note for " + name);
  }
  await page.locator(".changes-page details:has(button[aria-label$='Sub/']) > summary").click();
  await page.getByRole("button", { name: /^Discard .* Sub\/$/ }).click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: /^Discard/ });
  await confirm.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".change-path").getByText("Sub/nested.txt", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Draft notes refer to paths/)).toHaveCount(0);
  const [key] = await draftKeys(page);
  expect(await page.evaluate(k => Object.keys(JSON.parse(sessionStorage[k]).fileNotes), key)).toEqual(["Sub2/nested.txt"]);
  await shots(page, "discard");
  await page.getByRole("button", { name: /^Discard all/ }).click();
  await confirm.click();
  await expect.poll(() => draftKeys(page)).toEqual([]);
});
