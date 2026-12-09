import { test, expect, type Page } from "@playwright/test";

// Real Chromium OPFS and IndexedDB. The folder picker is replaced with test handles,
// and a folder "locked" in localStorage reports that access must be granted again.
async function prepare(page: Page, names: string[]) {
  await page.addInitScript(() => {
    const proto = FileSystemDirectoryHandle.prototype as any;
    const query = proto.queryPermission;
    proto.queryPermission = function (options: unknown) {
      return localStorage.getItem(`locked:${this.name}`)
        ? Promise.resolve("prompt")
        : query.call(this, options);
    };
    proto.requestPermission = function () {
      localStorage.removeItem(`locked:${this.name}`);
      return Promise.resolve("granted");
    };
  });
  await page.goto("/");
  await page.evaluate(async (folders) => {
    const storage = await navigator.storage.getDirectory();
    for (const name of folders)
      await storage.getDirectoryHandle(name, { create: true });
  }, names);
}

const pickNext = (page: Page, name: string) =>
  page.evaluate(async (folder) => {
    const storage = await navigator.storage.getDirectory();
    const handle = await storage.getDirectoryHandle(folder);
    Object.assign(window, { showDirectoryPicker: async () => handle });
  }, name);

async function finishSetup(page: Page, address: string) {
  const setup = page.getByRole("dialog", { name: "Complete home setup" });
  await setup
    .getByRole("textbox", { name: "cAdtree home folder address" })
    .fill(address);
  await setup
    .getByRole("button", { name: "Complete setup", exact: true })
    .click();
  await expect(setup).toHaveCount(0);
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");
}

async function createWorkspace(page: Page, name: string) {
  await page
    .getByRole("button", { name: "Create workspace", exact: true })
    .click();
  await page.getByRole("textbox", { name: "Workspace name" }).fill(name);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create workspace", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: `${name}.` })).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "My workspaces", exact: true })
    .click();
}

/** Two homes, "Work Designs" then "Hobby Designs", each with one workspace. */
async function twoHomes(page: Page) {
  await prepare(page, ["Work Designs", "Hobby Designs"]);
  await pickNext(page, "Work Designs");
  await page.getByRole("button", { name: "Start my cAdtree home" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await finishSetup(page, "D:\\Work Designs");
  await createWorkspace(page, "Client ABC");
  await pickNext(page, "Hobby Designs");
  await openSwitcher(page);
  await switcher(page)
    .getByRole("button", { name: "Start a new home", exact: true })
    .click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await finishSetup(page, "E:\\Personal\\Making\\Hobby Designs");
  await createWorkspace(page, "Garden Robot");
}

const switcher = (page: Page) =>
  page.getByRole("dialog", { name: "Your cAdtree homes" });
const openSwitcher = async (page: Page) => {
  await page.getByRole("button", { name: "Switch home", exact: true }).click();
  await expect(switcher(page).getByRole("listitem").first()).toBeVisible();
};
const rowOf = (page: Page, name: string) =>
  switcher(page).getByRole("listitem").filter({ hasText: name });
const workspaceHeading = (page: Page, name: string) =>
  page.getByRole("article").getByRole("heading", { name, exact: true });
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() =>
    [document.body, ...document.querySelectorAll(".modal, .home-list")].every(
      (el) => el.scrollWidth <= el.clientWidth + 1,
    ),
  );

for (const width of [1366, 390]) {
  test(`add a second home and switch between homes at ${width}px`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 844 });
    await twoHomes(page);
    await expect(workspaceHeading(page, "Garden Robot")).toBeVisible();
    await expect(workspaceHeading(page, "Client ABC")).toHaveCount(0);
    await expect(page.getByText("1 workspace", { exact: true })).toBeVisible();
    await page.screenshot({
      path: `artifacts/screenshots/homes-home-page-${width}.png`,
    });
    await openSwitcher(page);
    await expect(switcher(page).getByRole("listitem")).toHaveCount(2);
    await expect(rowOf(page, "Hobby Designs")).toContainText("Open now");
    await expect(rowOf(page, "Work Designs")).toContainText("Ready");
    await expect(rowOf(page, "Work Designs")).toContainText("D:\\Work Designs");
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({
      path: `artifacts/screenshots/homes-switcher-${width}.png`,
    });
    // Keyboard only: reach the other home's Open button and use it.
    const open = switcher(page).getByRole("button", {
      name: "Open Work Designs",
    });
    for (let i = 0; i < 8; i++) {
      if (await open.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(open).toBeFocused();
    await page.screenshot({
      path: `artifacts/screenshots/homes-switcher-focus-${width}.png`,
    });
    await page.keyboard.press("Enter");
    await expect(switcher(page)).toHaveCount(0);
    await expect(workspaceHeading(page, "Client ABC")).toBeVisible();
    await expect(workspaceHeading(page, "Garden Robot")).toHaveCount(0);
    await openSwitcher(page);
    await expect(rowOf(page, "Work Designs")).toContainText("Open now");
    await page.keyboard.press("Escape");
    await expect(switcher(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Switch home", exact: true }),
    ).toBeFocused();
    // The folder instructions open over the list; Escape returns to it, with focus kept.
    for (const [button, title] of [
      ["Start a new home", "Choose your new home folder"],
      ["Add existing home", "Open your cAdtree home"],
    ]) {
      await openSwitcher(page);
      const from = switcher(page).getByRole("button", { name: button, exact: true });
      await from.click();
      const prompt = page.getByRole("dialog", { name: title });
      await expect(prompt).toContainText("Copy as path");
      await expect(
        prompt.getByRole("button", { name: "Choose folder" }),
      ).toBeFocused();
      expect(await noSidewaysScroll(page)).toBe(true);
      await page.screenshot({
        path: `artifacts/screenshots/homes-prompt-${button.split(" ")[0].toLowerCase()}-${width}.png`,
      });
      await page.keyboard.press("Escape");
      await expect(prompt).toHaveCount(0);
      await expect(from).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(switcher(page)).toHaveCount(0);
    }
    // Adding a folder that is already listed does not list it twice.
    await pickNext(page, "Hobby Designs");
    await openSwitcher(page);
    await switcher(page)
      .getByRole("button", { name: "Add existing home", exact: true })
      .click();
    await page.getByRole("button", { name: "Choose folder" }).click();
    await expect(workspaceHeading(page, "Garden Robot")).toBeVisible();
    await expect(
      page.getByText("is already in your list of homes"),
    ).toBeVisible();
    await openSwitcher(page);
    await expect(switcher(page).getByRole("listitem")).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test(`after a restart one click grants access again at ${width}px`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 844 });
    await twoHomes(page);
    await page.evaluate(() => {
      localStorage.setItem("locked:Work Designs", "1");
      localStorage.setItem("locked:Hobby Designs", "1");
    });
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Return to Hobby Designs" }),
    ).toBeVisible();
    await page.screenshot({
      path: `artifacts/screenshots/homes-welcome-return-${width}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: /^All homes/ }).click();
    await expect(rowOf(page, "Work Designs")).toContainText("Needs access");
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({
      path: `artifacts/screenshots/homes-needs-access-${width}.png`,
    });
    await switcher(page)
      .getByRole("button", { name: "Allow access and open Work Designs" })
      .click();
    await expect(workspaceHeading(page, "Client ABC")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`a missing home is unavailable and can be forgotten at ${width}px`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 844 });
    await twoHomes(page);
    await page.evaluate(async () => {
      const storage = await navigator.storage.getDirectory();
      await storage.removeEntry("Work Designs", { recursive: true });
    });
    await openSwitcher(page);
    await expect(rowOf(page, "Work Designs")).toContainText("Unavailable");
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({
      path: `artifacts/screenshots/homes-unavailable-${width}.png`,
    });
    await switcher(page)
      .getByRole("button", { name: "Try again Work Designs" })
      .click();
    await expect(page.getByRole("alert")).toContainText(
      'cAdtree cannot find the home "Work Designs"',
    );
    await expect(workspaceHeading(page, "Garden Robot")).toBeVisible();
    await openSwitcher(page);
    await switcher(page)
      .getByRole("button", { name: "Forget Work Designs" })
      .click();
    await expect(switcher(page).getByRole("listitem")).toHaveCount(1);
    await expect(switcher(page)).toContainText(
      "Its folder and files were not changed.",
    );
    await page.screenshot({
      path: `artifacts/screenshots/homes-forgotten-${width}.png`,
    });
    expect(errors).toEqual([]);
  });
}

test("forgetting a home leaves every file in its folder", async ({ page }) => {
  await twoHomes(page);
  const files = () =>
    page.evaluate(async () => {
      const found: string[] = [];
      const walk = async (folder: any, prefix: string) => {
        for await (const [name, handle] of folder.entries())
          if (handle.kind === "directory")
            await walk(handle, `${prefix}${name}/`);
          else
            found.push(`${prefix}${name}:${(await handle.getFile()).size}`);
      };
      const storage = await navigator.storage.getDirectory();
      await walk(await storage.getDirectoryHandle("Work Designs"), "");
      return found.sort();
    });
  const before = await files();
  expect(before.length).toBeGreaterThan(0);
  await openSwitcher(page);
  await switcher(page)
    .getByRole("button", { name: "Forget Work Designs" })
    .click();
  await expect(switcher(page).getByRole("listitem")).toHaveCount(1);
  expect(await files()).toEqual(before);
  await page.reload();
  await page.getByRole("button", { name: /^All homes/ }).click();
  await expect(switcher(page).getByRole("listitem")).toHaveCount(1);
});

test("a single home saved by an earlier version appears in the list", async ({
  page,
}) => {
  await prepare(page, ["Work Designs"]);
  await pickNext(page, "Work Designs");
  await page.getByRole("button", { name: "Start my cAdtree home" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await finishSetup(page, "D:\\Work Designs");
  await createWorkspace(page, "Client ABC");
  // The earlier browser storage had the `home` entry and no list.
  const hadList = await page.evaluate(async () => {
    const request = indexedDB.open("cadtree_convenience_v1");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("ui_preferences", "readwrite");
    const store = tx.objectStore("ui_preferences");
    const list = store.get("homes");
    store.delete("homes");
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
    return Array.isArray(list.result);
  });
  expect(hadList).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: /^All homes/ }).click();
  await expect(switcher(page).getByRole("listitem")).toHaveCount(1);
  await expect(rowOf(page, "Work Designs")).toContainText("D:\\Work Designs");
  await switcher(page)
    .getByRole("button", { name: "Open Work Designs" })
    .click();
  await expect(workspaceHeading(page, "Client ABC")).toBeVisible();
});

test("every action in the desktop list shares the same edges", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await prepare(page, ["Fourth", "Locked", "Gone", "Damaged", "Open"]);
  for (const [index, name] of ["Fourth", "Locked", "Gone", "Damaged", "Open"].entries()) {
    await pickNext(page, name);
    if (index) {
      await openSwitcher(page);
      await switcher(page)
        .getByRole("button", { name: "Start a new home", exact: true })
        .click();
    } else
      await page.getByRole("button", { name: "Start my cAdtree home" }).click();
    await page.getByRole("button", { name: "Choose folder" }).click();
    await finishSetup(page, `D:\\${name}`);
  }
  await page.evaluate(async () => {
    localStorage.setItem("locked:Locked", "1");
    const storage = await navigator.storage.getDirectory();
    await storage.removeEntry("Gone", { recursive: true });
    const damaged = await storage.getDirectoryHandle("Damaged");
    const record = await damaged.getFileHandle(".cadtree-home.json");
    const writable = await record.createWritable();
    await writable.write("{ not a record");
    await writable.close();
  });
  await openSwitcher(page);
  await expect(rowOf(page, "Locked")).toContainText("Needs access");
  await expect(rowOf(page, "Gone")).toContainText("Unavailable");
  await expect(rowOf(page, "Damaged")).toContainText("Cannot read");
  const edges = await switcher(page)
    .locator(".home-list-actions .button")
    .evaluateAll((buttons) =>
      buttons.map((button) => {
        const { left, right } = button.getBoundingClientRect();
        // Nothing may be clipped or wrapped inside the fixed column.
        const fits = button.scrollWidth <= button.clientWidth && button.clientHeight < 45;
        return `${left}-${right}-${fits}`;
      }),
    );
  expect(edges).toHaveLength(4);
  expect(new Set(edges).size).toBe(1);
  expect(edges[0]).toMatch(/true$/);
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.screenshot({
    path: "artifacts/screenshots/homes-aligned-1366.png",
  });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 640 });
    expect(await noSidewaysScroll(page)).toBe(true);
    // No action may spill into the card's padding.
    const spilling = await switcher(page)
      .locator(".home-list li")
      .evaluateAll((rows) =>
        rows.flatMap((row) => {
          const limit =
            row.getBoundingClientRect().right -
            parseFloat(getComputedStyle(row).paddingRight);
          return [...row.querySelectorAll("button")]
            .filter((button) => button.getBoundingClientRect().right > limit + 0.5)
            .map((button) => button.textContent);
        }),
      );
    expect(spilling).toEqual([]);
    await page.screenshot({
      path: `artifacts/screenshots/homes-aligned-${width}.png`,
    });
  }
});

test("starred homes persist across reload, show up to 4 cards on the welcome page, and open directly", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const names = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
  await prepare(page, names);
  for (const [index, name] of names.entries()) {
    await pickNext(page, name);
    if (index) {
      await openSwitcher(page);
      await switcher(page)
        .getByRole("button", { name: "Start a new home", exact: true })
        .click();
    } else {
      await page.getByRole("button", { name: "Start my cAdtree home" }).click();
    }
    await page.getByRole("button", { name: "Choose folder" }).click();
    await finishSetup(page, `D:\\Homes\\${name}`);
  }

  await page.getByRole("button", { name: "cAdtree introduction", exact: true }).click();
  await page.getByRole("button", { name: /^All homes/ }).click();
  await expect(switcher(page).getByRole("listitem")).toHaveCount(5);

  for (const name of names) {
    await switcher(page).getByRole("button", { name: `Star ${name}`, exact: true }).click();
    await expect(
      switcher(page).getByRole("button", { name: `Unstar ${name}`, exact: true }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");

  const starred = page.getByRole("region", { name: "Starred homes" });
  const order = () => starred.locator(".welcome-starred-name").allTextContents();
  await expect(starred.getByRole("listitem")).toHaveCount(4);
  await expect(starred.getByRole("button", { name: "See all 5 starred in All homes" })).toBeVisible();
  // Newest star first.
  expect(await order()).toEqual(["Epsilon", "Delta", "Gamma", "Beta"]);

  await page.reload();
  await expect(starred.getByRole("listitem")).toHaveCount(4);
  expect(await order()).toEqual(["Epsilon", "Delta", "Gamma", "Beta"]);

  // Unstarring the newest brings the oldest star into view, keeps the order, and keeps keyboard focus on the page.
  const unstar = starred.getByRole("button", { name: "Unstar Epsilon", exact: true });
  await unstar.focus();
  await page.keyboard.press("Enter");
  await expect(starred.getByRole("listitem")).toHaveCount(4);
  await expect.poll(order).toEqual(["Delta", "Gamma", "Beta", "Alpha"]);
  await expect(starred.getByRole("button", { name: /See all/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^All homes/ })).toBeFocused();
  await starred.getByRole("button", { name: "Open Delta", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My workspaces." })).toBeVisible();
  await expect(page.locator(".page-heading p", { hasText: "Delta" })).toBeVisible();
  expect(errors).toEqual([]);
});
