import "../../tests/dom";
import { indexedDB } from "fake-indexeddb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, waitFor, within, type RenderResult } from "@testing-library/react";
import App from "../App";
import { nativeDirectory } from "../../tests/native-fs";
import { appBusy, completeHomeAddress } from "../../tests/app-controls";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { createHome, createHomeWorkspace } from "../engine/home-service";
import { importProject } from "../engine/workspace-service";
import { clearAllConvenienceMetadata, listRememberedHomes } from "../engine/idb-store";

Object.assign(globalThis, { indexedDB });
afterEach(async () => {
  cleanup();
  await clearAllConvenienceMetadata();
});

let chosen: InMemoryFileSystemAdapter;
Object.assign(window, { showDirectoryPicker: async () => nativeDirectory(chosen) });

const idle = (ui: RenderResult) => waitFor(() => assert.equal(appBusy(ui), false));
const switcher = (ui: RenderResult) => within(ui.getByRole("dialog", { name: "Your cAdtree homes" }));
async function showHomes(ui: RenderResult) {
  fireEvent.click(ui.getByRole("button", { name: "Switch home" }));
  await waitFor(() => assert.ok(!switcher(ui).queryByRole("status")));
}
async function onHome(ui: RenderResult, name: string) {
  await waitFor(() => assert.ok(ui.getByRole("heading", { name: "My workspaces." })));
  await waitFor(() => assert.ok(ui.getByText(name, { selector: ".page-heading p" })));
  await idle(ui);
}
async function homes(...names: string[]) {
  const disks = [];
  for (const name of names) {
    const disk = new InMemoryFileSystemAdapter(name);
    await createHome(disk);
    disks.push(disk);
  }
  return disks;
}
/** Opens the first home from the welcome page and adds the rest through the switcher. */
async function addAll(ui: RenderResult, disks: InMemoryFileSystemAdapter[]) {
  for (const [index, disk] of disks.entries()) {
    chosen = disk;
    if (index) {
      await showHomes(ui);
      fireEvent.click(switcher(ui).getByRole("button", { name: "Add existing home" }));
      fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
    } else {
      fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
      fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
    }
    await completeHomeAddress(ui, `D:\\${disk.name}`);
    await onHome(ui, disk.name);
  }
}

test("added homes stay listed, switch without choosing a folder again, and a folder is never listed twice", async () => {
  const [first, second] = await homes("First", "Second");
  const ui = render(<App />);
  await addAll(ui, [first, second]);

  await showHomes(ui);
  assert.ok(switcher(ui).getByText("D:\\First"));
  assert.ok(switcher(ui).getByText("D:\\Second"));
  assert.ok(!switcher(ui).queryByRole("button", { name: "Forget Second" }), "the open home cannot be forgotten");
  assert.ok(!switcher(ui).queryByRole("button", { name: "Open Second" }));
  chosen = undefined as unknown as InMemoryFileSystemAdapter;
  fireEvent.click(switcher(ui).getByRole("button", { name: "Open First" }));
  await onHome(ui, "First");
  assert.ok(!ui.queryByRole("dialog"));

  chosen = second;
  await showHomes(ui);
  fireEvent.click(switcher(ui).getByRole("button", { name: "Add existing home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await onHome(ui, "Second");
  await waitFor(() => assert.match(ui.container.textContent!, /already in your list of homes/));
  assert.equal((await listRememberedHomes()).length, 2);
});

test("a home that needs access again is allowed and opened in one click", async () => {
  const [first, second] = await homes("First", "Second");
  const ui = render(<App />);
  await addAll(ui, [first, second]);
  cleanup();
  // After a browser restart the browser asks again; allowing grants it.
  let asked = 0;
  first.setHooks({ writePermission: "prompt" });
  first.requestPermission = async () => {
    asked++;
    first.setHooks({ writePermission: "granted" });
    return "granted";
  };
  const reopened = render(<App />);
  await waitFor(() => assert.ok(reopened.getByRole("button", { name: "Return to Second" })));
  // With homes remembered, the welcome page offers to add one rather than to start the first.
  assert.ok(reopened.getByRole("button", { name: "Start another home" }));
  assert.ok(reopened.getByRole("button", { name: "Add existing home" }));
  assert.ok(!reopened.queryByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(reopened.getByRole("button", { name: /All homes/ }));
  await waitFor(() => assert.ok(switcher(reopened).getByText("Needs access")));
  assert.equal(asked, 0, "listing the homes asks for nothing");
  fireEvent.click(switcher(reopened).getByRole("button", { name: "Allow access and open First" }));
  await onHome(reopened, "First");
  assert.equal(asked, 1);
});

const gone = async () => {
  throw new DOMException("A requested file or directory could not be found.", "NotFoundError");
};

test("a home whose folder is gone shows as unavailable and can be forgotten without touching any files", async () => {
  const [first, second] = await homes("First", "Second");
  const ui = render(<App />);
  await addAll(ui, [first, second]);
  const { readFileText, listEntries } = first;
  Object.assign(first, { readFileText: gone, listEntries: gone });
  const before = (await listEntries.call(first)).map((entry) => entry.name);
  await showHomes(ui);
  assert.ok(switcher(ui).getByText("Unavailable"));
  assert.ok(switcher(ui).getByRole("button", { name: "Try again First" }));
  fireEvent.click(switcher(ui).getByRole("button", { name: "Forget First" }));
  await waitFor(() => assert.ok(switcher(ui).getByText(/Forgot "First"/)));
  await waitFor(() => assert.ok(!switcher(ui).queryByText("D:\\First")));
  assert.deepEqual((await listRememberedHomes()).map((home) => home.name), ["Second"]);
  Object.assign(first, { readFileText, listEntries });
  assert.deepEqual((await first.listEntries()).map((entry) => entry.name), before);
});

for (const [state, badge, row, error] of [
  ["missing record", "Cannot read", /cannot read its home record/, /cannot read the home record of "First"/],
  ["damaged record", "Cannot read", /cannot read its home record/, /cannot read the home record of "First"/],
  ["different home", "Different home", /now holds a different home/, /now holds a different home, not "First"/],
] as const)
  test(`a folder with a ${state} says so in the list and when tried`, async () => {
    const [first, second, other] = await homes("First", "Second", "Other");
    const ui = render(<App />);
    await addAll(ui, [first, second]);
    if (state === "missing record") await first.removeEntry([".cadtree-home.json"]);
    else
      await first.writeFileText(
        [".cadtree-home.json"],
        state === "damaged record" ? "{ not a record" : await other.readFileText([".cadtree-home.json"]),
      );
    await showHomes(ui);
    assert.ok(switcher(ui).getByText(badge));
    assert.ok(switcher(ui).getByText(row));
    assert.ok(!switcher(ui).queryByText(/moved, renamed or deleted/));
    fireEvent.click(switcher(ui).getByRole("button", { name: "Try again First" }));
    await waitFor(() => assert.match(ui.getByRole("alert").textContent!, error));
  });

test("switching away from a project keeps its typed note, and a copy of the home does not receive it", async () => {
  const [original] = await homes("Original");
  const { workspace } = await createHomeWorkspace(original, "Designs");
  const source = new InMemoryFileSystemAdapter("Source");
  await source.writeFileText(["part.txt"], "geometry");
  await importProject(workspace.root, source, "Actuator");
  // A second folder holding the same records, as a copied home does.
  const copy = new InMemoryFileSystemAdapter("Copy");
  const copyTree = async (from: InMemoryFileSystemAdapter, to: InMemoryFileSystemAdapter) => {
    for (const entry of await from.listEntries())
      if (entry.kind === "file") await to.writeFileBytes([entry.name], await from.readFileBytes([entry.name]));
      else
        await copyTree(
          (await from.getDirectory([entry.name])) as InMemoryFileSystemAdapter,
          (await to.getDirectory([entry.name], { create: true })) as InMemoryFileSystemAdapter,
        );
  };
  await copyTree(original, copy);

  const ui = render(<App />);
  const openProject = async () => {
    fireEvent.click(ui.getByRole("button", { name: "Open workspace" }));
    await waitFor(() => assert.ok(ui.getByRole("button", { name: "Open project" })));
    await idle(ui);
    fireEvent.click(ui.getByRole("button", { name: "Open project" }));
    await waitFor(() => assert.ok(ui.container.querySelector(".project-context-header")));
    await idle(ui);
    fireEvent.click(within(ui.container.querySelector("nav")!).getByRole("button", { name: /Changes/ }));
  };
  const note = () => ui.getByRole("textbox", { name: /What changed/ }) as HTMLInputElement;
  const goHome = async () => {
    fireEvent.click(ui.getByRole("button", { name: "My workspaces" }));
    await waitFor(() => assert.ok(ui.getByRole("heading", { name: "My workspaces." })));
    await idle(ui);
  };

  chosen = original;
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Original");
  await onHome(ui, "Original");
  await openProject();
  fireEvent.change(note(), { target: { value: "Note for the original" } });
  await goHome();

  chosen = copy;
  await showHomes(ui);
  fireEvent.click(switcher(ui).getByRole("button", { name: "Add existing home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "E:\\Copy");
  await idle(ui);
  await openProject();
  assert.equal(note().value, "");
  await goHome();

  // Both are called "Original"; their addresses tell them apart.
  await showHomes(ui);
  assert.ok(switcher(ui).getByText("D:\\Original"));
  assert.ok(switcher(ui).getByText("E:\\Copy"));
  fireEvent.click(switcher(ui).getByRole("button", { name: "Open Original" }));
  await idle(ui);
  await waitFor(() => assert.ok(!ui.queryByRole("dialog")));
  await openProject();
  assert.equal(note().value, "Note for the original");
});

test("a browser that cannot open folders says so from the list, without the folder instructions", async () => {
  const [first] = await homes("First");
  const ui = render(<App />);
  await addAll(ui, [first]);
  const picker = (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker;
  Object.assign(window, { showDirectoryPicker: undefined });
  try {
    for (const name of ["Start a new home", "Add existing home"]) {
      await showHomes(ui);
      fireEvent.click(switcher(ui).getByRole("button", { name }));
      await waitFor(() => assert.match(ui.container.textContent!, /This browser cannot connect local folders/));
      await idle(ui);
      assert.ok(!ui.queryByRole("dialog"), "neither the list nor the instructions stay open");
      assert.ok(ui.getByText("First", { selector: ".page-heading p" }), "the open home stays");
    }
  } finally {
    Object.assign(window, { showDirectoryPicker: picker });
  }
});

test("starred homes persist locally, cap at 4 cards on the welcome page, and open directly", async () => {
  const disks = await homes("Alpha", "Beta", "Gamma", "Delta", "Epsilon");
  const ui = render(<App />);
  await addAll(ui, disks);

  // Return to welcome page and open All homes to star all 5 homes.
  fireEvent.click(ui.getByRole("button", { name: "cAdtree introduction" }));
  await waitFor(() => assert.ok(ui.queryByRole("heading", { name: "Welcome home." })));
  fireEvent.click(ui.getByRole("button", { name: /All homes/ }));
  await waitFor(() => assert.ok(!switcher(ui).queryByRole("status")));

  for (const name of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]) {
    const starBtn = switcher(ui).getByRole("button", { name: `Star ${name}` });
    fireEvent.click(starBtn);
    await waitFor(() => assert.ok(switcher(ui).queryByRole("button", { name: `Unstar ${name}` })));
  }
  fireEvent.click(switcher(ui).getByRole("button", { name: "Close dialog" }));

  // Up to 4 starred cards render on the welcome page, with a link to view all 5.
  const starredSection = within(ui.getByRole("region", { name: "Starred homes" }));
  await waitFor(() => assert.equal(starredSection.queryAllByRole("listitem").length, 4));
  assert.ok(starredSection.getByRole("button", { name: /See all 5 starred in All homes/ }));

  // Unstarring one from the welcome card drops to 4 total starred and hides the overflow button.
  fireEvent.click(starredSection.getAllByRole("button", { name: /^Unstar / })[0]);
  await waitFor(() => assert.ok(!starredSection.queryByRole("button", { name: /See all 5 starred in All homes/ })));
  assert.equal(starredSection.getAllByRole("listitem").length, 4);

  // Stars persist across remount/reload and clicking a starred card opens that home without folder picking.
  cleanup();
  chosen = undefined as unknown as InMemoryFileSystemAdapter;
  const reopened = render(<App />);
  await waitFor(() => assert.ok(reopened.getByRole("region", { name: "Starred homes" })));
  const reopenedStarred = within(reopened.getByRole("region", { name: "Starred homes" }));
  await waitFor(() => assert.equal(reopenedStarred.queryAllByRole("listitem").length, 4));
  fireEvent.click(reopenedStarred.getByRole("button", { name: "Open Alpha" }));
  await onHome(reopened, "Alpha");
});

test("quick star stars the last-used folder, not a copy that shares its ID and name; focus stays on the page", async () => {
  const [original] = await homes("Original");
  const copy = new InMemoryFileSystemAdapter("Copy");
  const copyTree = async (from: InMemoryFileSystemAdapter, to: InMemoryFileSystemAdapter) => {
    for (const entry of await from.listEntries())
      if (entry.kind === "file") await to.writeFileBytes([entry.name], await from.readFileBytes([entry.name]));
      else
        await copyTree(
          (await from.getDirectory([entry.name])) as InMemoryFileSystemAdapter,
          (await to.getDirectory([entry.name], { create: true })) as InMemoryFileSystemAdapter,
        );
  };
  await copyTree(original, copy);
  const ui = render(<App />);
  chosen = original;
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Original");
  await onHome(ui, "Original");
  chosen = copy;
  await showHomes(ui);
  fireEvent.click(switcher(ui).getByRole("button", { name: "Add existing home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "E:\\Copy");
  await idle(ui);

  fireEvent.click(ui.getByRole("button", { name: "cAdtree introduction" }));
  const starred = () => within(ui.getByRole("region", { name: "Starred homes" }));
  const named = () => {
    const quick = starred().getByRole("button", { name: "Star Original" });
    return document.getElementById(quick.getAttribute("aria-describedby") ?? "")?.textContent;
  };
  await waitFor(() => assert.equal(named(), "E:\\Copy", "the shortcut names the folder it will star"));
  const quick = starred().getByRole("button", { name: "Star Original" });
  fireEvent.click(quick);

  await waitFor(() => assert.ok(starred().getByRole("button", { name: "Unstar Original" })));
  assert.ok(starred().getByText("E:\\Copy"), "the folder that was last used is the one starred");
  assert.ok(!starred().queryByText("D:\\Original"));
  const entries = await listRememberedHomes();
  assert.deepEqual(entries.filter((e) => e.starredAt !== undefined).map((e) => e.rootHandle.name), ["Copy"]);
  assert.equal(
    document.activeElement,
    ui.getAllByRole("button", { name: /^All homes/ })[0],
    "focus moves to a control that stays on the page",
  );

  const card = starred().getByRole("button", { name: "Open Original" });
  assert.match(card.getAttribute("aria-describedby") ?? "", /path/);
  const describedBy = (el: Element) =>
    (el.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
  assert.match(describedBy(card), /E:\\Copy/);
  assert.match(describedBy(starred().getByRole("button", { name: "Unstar Original" })), /E:\\Copy/);

  fireEvent.click(starred().getByRole("button", { name: "Unstar Original" }));
  await waitFor(() => assert.ok(starred().getByRole("button", { name: "Star Original" })));
  assert.equal(document.activeElement, ui.getByRole("button", { name: /^All homes/ }));
});

test("first visit offers open or create, with no starred section or returning copy", async () => {
  const ui = render(<App />);
  await waitFor(() => assert.ok(ui.getByRole("button", { name: "Open my cAdtree home" })));
  assert.ok(ui.getByRole("button", { name: "Start my cAdtree home" }));
  assert.ok(!ui.queryByRole("region", { name: "Starred homes" }));
  assert.ok(!ui.queryByRole("button", { name: /^All homes/ }));
  assert.doesNotMatch(ui.container.textContent!, /Pick up where you left off/);
});
