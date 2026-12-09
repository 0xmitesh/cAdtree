import "../../tests/dom";
import { indexedDB } from "fake-indexeddb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  render,
  cleanup,
  fireEvent,
  within,
  waitFor,
} from "@testing-library/react";
import App from "../App";
import { nativeDirectory } from "../../tests/native-fs";
import { completeHomeAddress, openTestHome } from "../../tests/app-controls";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import {
  createHome,
  createHomeWorkspace,
  openHome,
} from "../engine/home-service";
import { importProject } from "../engine/workspace-service";
import {
  clearAllConvenienceMetadata,
  getWorkspacePath,
  saveWorkspacePath,
} from "../engine/idb-store";
import {
  FilePathShortcutsProvider,
  FilePathActions,
} from "./FilePathShortcuts";

Object.assign(globalThis, { indexedDB });
afterEach(async () => {
  cleanup();
  await clearAllConvenienceMetadata();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: undefined,
  });
});
function picker(...folders: InMemoryFileSystemAdapter[]) {
  let calls = 0;
  Object.assign(window, {
    showDirectoryPicker: async () => {
      calls++;
      const root = folders.shift();
      if (!root) throw new Error("Unexpected picker");
      return nativeDirectory(root);
    },
  });
  return {
    calls: () => calls,
    add: (root: InMemoryFileSystemAdapter) => folders.push(root),
  };
}
const menu = (ui: ReturnType<typeof render>) =>
  fireEvent.click(ui.getByText("Home options"));
/** Picks a home folder through the home switcher. */
const chooseHome = async (ui: ReturnType<typeof render>) => {
  fireEvent.click(ui.getByRole("button", { name: "Switch home" }));
  fireEvent.click(ui.getByRole("button", { name: "Add existing home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
};
const ready = (ui: ReturnType<typeof render>) =>
  waitFor(() =>
    assert.equal(
      (
        ui.getByRole("button", {
          name: "Create workspace",
        }) as HTMLButtonElement
      ).disabled,
      false,
    ),
  );

test("native folder selection precedes required address; invalid, empty and cancelled setup never publish a new home", async () => {
  const first = new InMemoryFileSystemAdapter("First Cadtree");
  const second = new InMemoryFileSystemAdapter("Second Cadtree");
  const picked = picker(first, second, first);
  const ui = render(<App />);
  assert.equal(
    ui.queryByRole("textbox", { name: "cAdtree home folder address" }),
    null,
  );
  fireEvent.click(ui.getByRole("button", { name: "Start my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await waitFor(() =>
    assert.ok(ui.getByRole("dialog", { name: "Complete home setup" })),
  );
  assert.equal(
    ui.getByText("How to copy and use a folder address").closest("details")?.open,
    true,
  );
  assert.equal(picked.calls(), 1);
  assert.equal((await first.listEntries()).length, 0);
  const field = ui.getByRole("textbox", {
    name: "cAdtree home folder address",
  }) as HTMLInputElement;
  assert.equal(field.required, true);
  fireEvent.submit(field.closest("form")!);
  await waitFor(() => assert.ok(ui.getByRole("alert")));
  fireEvent.change(field, { target: { value: "relative\\Cadtree" } });
  fireEvent.submit(field.closest("form")!);
  await waitFor(() =>
    assert.match(ui.getByRole("alert").textContent!, /absolute|full Windows/i),
  );
  assert.equal((await first.listEntries()).length, 0);
  fireEvent.change(field, { target: { value: "D:\\First" } });
  // Back shows the folder instructions again; cancelling them returns to the address step.
  fireEvent.click(ui.getByRole("button", { name: "Back" }));
  assert.ok(ui.getByRole("dialog", { name: "Choose a different folder" }));
  fireEvent.click(ui.getByRole("button", { name: "Cancel" }));
  assert.ok(ui.getByRole("dialog", { name: "Complete home setup" }));
  fireEvent.click(ui.getByRole("button", { name: "Back" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  const secondDialog = await waitFor(() => {
    const dialog = ui.getByRole("dialog", { name: "Complete home setup" });
    assert.ok(within(dialog).getByText("Second Cadtree", { exact: true }));
    return dialog;
  });
  assert.equal(
    (
      within(secondDialog).getByRole("textbox", {
        name: "cAdtree home folder address",
      }) as HTMLInputElement
    ).value,
    "",
  );
  fireEvent.click(ui.getByRole("button", { name: "Cancel" }));
  assert.equal((await second.listEntries()).length, 0);
  assert.equal(ui.queryByRole("button", { name: "Create workspace" }), null);
  fireEvent.click(ui.getByRole("button", { name: "Start my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, '"d:\\工程 Designs\\Cadtree\\"');
  await ready(ui);
  const home = await openHome(first);
  assert.equal(
    await getWorkspacePath(home.identity.homeId, nativeDirectory(first)),
    "D:\\工程 Designs\\Cadtree",
  );
  assert.ok(
    !JSON.stringify(await first.readFileText([".cadtree-home.json"])).includes(
      "工程 Designs",
    ),
  );
});

test("two homes retain isolated addresses; saved paths reconnect without a prompt and cancelled switches leave the current home connected", async () => {
  const a = new InMemoryFileSystemAdapter("Cadtree A"),
    b = new InMemoryFileSystemAdapter("Cadtree B");
  const homeA = await createHome(a),
    homeB = await createHome(b);
  const picked = picker(a, b, a);
  const ui = render(<App />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Home A");
  await ready(ui);
  await chooseHome(ui);
  await completeHomeAddress(ui, '"\\\\server\\share\\Home B\\"');
  await ready(ui);
  assert.equal(
    await getWorkspacePath(homeA.identity.homeId, nativeDirectory(a)),
    "D:\\Home A",
  );
  assert.equal(
    await getWorkspacePath(homeB.identity.homeId, nativeDirectory(b)),
    "\\\\server\\share\\Home B",
  );
  await chooseHome(ui);
  await waitFor(() => assert.ok(ui.getByRole("treeitem", { name: "Cadtree A" })));
  await ready(ui);
  assert.ok(!ui.queryByRole("dialog"));
  menu(ui);
  fireEvent.click(ui.getByRole("button", { name: "Edit home folder address" }));
  await waitFor(() =>
    assert.equal(
      (
        ui.getByRole("textbox", {
          name: "cAdtree home folder address",
        }) as HTMLInputElement
      ).value,
      "D:\\Home A",
    ),
  );
  assert.equal(
    ui.getByText("How to copy and use a folder address").closest("details")?.open,
    false,
  );
  fireEvent.click(ui.getByRole("button", { name: "Cancel" }));
  const c = new InMemoryFileSystemAdapter("Cadtree C");
  await createHome(c);
  picked.add(c);
  await chooseHome(ui);
  await waitFor(() =>
    assert.ok(ui.getByRole("dialog", { name: "Complete home setup" })),
  );
  assert.equal(
    ui.getByText("How to copy and use a folder address").closest("details")?.open,
    true,
  );
  fireEvent.click(ui.getByRole("button", { name: "Cancel" }));
  assert.ok(ui.getByRole("treeitem", { name: "Cadtree A" }));
  // A separate browser session with cleared preferences must ask again before connecting.
  cleanup();
  await clearAllConvenienceMetadata();
  picked.add(a);
  const reopened = render(<App />);
  fireEvent.click(reopened.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(reopened.getByRole("button", { name: "Choose folder" }));
  await waitFor(() =>
    assert.ok(reopened.getByRole("dialog", { name: "Complete home setup" })),
  );
  fireEvent.click(reopened.getByRole("button", { name: "Cancel" }));
  assert.equal(
    reopened.queryByRole("button", { name: "Create workspace" }),
    null,
  );
  assert.equal((await openHome(b)).identity.homeId, homeB.identity.homeId);
});

test("configured homes provide one-click descendant copies and one canonical address edit action", async () => {
  const root = new InMemoryFileSystemAdapter("Cadtree");
  const home = await createHome(root);
  const workspace = (await createHomeWorkspace(root, "Designs")).workspace;
  const source = new InMemoryFileSystemAdapter("CAD");
  await source.writeFileText(["Parts", "Part.SLDPRT"], "synthetic");
  const project = await importProject(workspace.root, source, "Actuator");
  const picked = picker(root);
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        copied.push(value);
      },
    },
  });
  const ui = render(<App />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Cadtree");
  await ready(ui);
  menu(ui);
  assert.equal(
    ui.getAllByRole("button", { name: "Edit home folder address" }).length,
    1,
  );
  fireEvent.click(ui.getByText("Home options"));
  fireEvent.click(ui.getByRole("button", { name: "Open workspace" }));
  await waitFor(() =>
    assert.equal((ui.getByRole("button", { name: "Open project" }) as HTMLButtonElement).disabled, false),
  );
  assert.equal(ui.queryByText("Workspace options"), null);
  fireEvent.click(ui.getByRole("button", { name: "Open project" }));
  await waitFor(() =>
    assert.equal(
      ui.container.querySelector("main")!.getAttribute("aria-busy"),
      "false",
    ),
  );
  assert.equal(ui.queryByRole("dialog"), null);
  const file = "Parts/Part.SLDPRT";
  fireEvent.click(
    ui.getByRole("button", { name: `Copy folder path — ${file}` }),
  );
  await waitFor(() => assert.equal(copied.length, 1));
  const discovered = await openHome(root);
  const entry = discovered.workspaces[0];
  const expected =
    `D:\\Cadtree\\${entry.directory}\\${project.workingPaths["branch-main"]}\\Parts`.replaceAll(
      "/",
      "\\",
    );
  assert.equal(copied[0], expected);
  fireEvent.click(ui.getByLabelText(`File actions — ${file}`));
  fireEvent.click(
    ui.getByRole("button", { name: `Copy file path — ${file}` }),
  );
  await waitFor(() => assert.equal(copied[1], `${expected}\\Part.SLDPRT`));
  fireEvent.click(
    within(ui.getByRole("navigation")).getByRole("button", {
      name: "Settings",
    }),
  );
  // Settings is showing, and with a home there is no separate workspace location to configure.
  assert.ok(ui.getByRole("heading", { name: /^Settings/ }));
  assert.equal(
    ui.queryByRole("button", { name: "Configure path shortcuts" }),
    null,
  );
  assert.equal(ui.queryByText("Local workspace location"), null);
  assert.equal(picked.calls(), 1);
  assert.equal(
    await getWorkspacePath(home.identity.homeId),
    "D:\\Cadtree",
  );
});

test("unexpectedly missing home configuration uses the same required dialog and resumes the pending copy", async () => {
  const root = new InMemoryFileSystemAdapter("Cadtree"),
    home = await createHome(root);
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        copied.push(value);
      },
    },
  });
  const ui = render(
    <FilePathShortcutsProvider
      home={home}
      workspace={null}
      convenienceEpoch={0}
    >
      <FilePathActions
        filePath="Part.SLDPRT"
        resolve={async () => ({
          workspaceId: home.identity.homeId,
          relativeDirectory: "projects/recorded/working/main",
          filePath: "Part.SLDPRT",
        })}
      />
    </FilePathShortcutsProvider>,
  );
  fireEvent.click(
    ui.getByRole("button", { name: "Copy folder path — Part.SLDPRT" }),
  );
  await waitFor(() =>
    assert.ok(ui.getByRole("dialog", { name: "Complete home setup" })),
  );
  assert.equal(
    ui.getByText("How to copy and use a folder address").closest("details")?.open,
    true,
  );
  fireEvent.change(
    ui.getByRole("textbox", { name: "cAdtree home folder address" }),
    { target: { value: "D:\\Cadtree" } },
  );
  fireEvent.click(ui.getByRole("button", { name: "Save and copy" }));
  await waitFor(() =>
    assert.equal(copied[0], "D:\\Cadtree\\projects\\recorded\\working\\main"),
  );
});

test("home-address preference failures remain truthful and the address survives navigation for this session", async () => {
  const root = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(root);
  const picked = picker(root, root);
  const previous = globalThis.indexedDB;
  Object.assign(globalThis, { indexedDB: undefined });
  try {
    const ui = render(<App />);
    fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
    fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
    await completeHomeAddress(ui, "D:\\Session Cadtree");
    await ready(ui);
    assert.match(ui.container.textContent!, /available for this session only/);
    await chooseHome(ui);
    await waitFor(() => assert.equal(picked.calls(), 2));
    await ready(ui);
    menu(ui);
    fireEvent.click(
      ui.getByRole("button", { name: "Edit home folder address" }),
    );
    await waitFor(() =>
      assert.equal(
        (
          ui.getByRole("textbox", {
            name: "cAdtree home folder address",
          }) as HTMLInputElement
        ).value,
        "D:\\Session Cadtree",
      ),
    );
  } finally {
    cleanup();
    Object.assign(globalThis, { indexedDB: previous });
  }
});

test("home identity is rechecked after address entry before saving or completing connection", async () => {
  const root = new InMemoryFileSystemAdapter("Cadtree");
  const original = await createHome(root);
  const replacement = new InMemoryFileSystemAdapter("Replacement");
  const different = await createHome(replacement);
  picker(root);
  const ui = render(<App />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await waitFor(() =>
    assert.ok(ui.getByRole("dialog", { name: "Complete home setup" })),
  );
  assert.equal(
    ui.getByText("How to copy and use a folder address").closest("details")?.open,
    true,
  );
  await root.writeFileText(
    [".cadtree-home.json"],
    await replacement.readFileText([".cadtree-home.json"]),
  );
  fireEvent.change(
    ui.getByRole("textbox", { name: "cAdtree home folder address" }),
    { target: { value: "D:\\Cadtree" } },
  );
  fireEvent.click(ui.getByRole("button", { name: "Complete setup" }));
  await waitFor(() =>
    assert.match(
      ui.getByRole("dialog").textContent!,
      /changed during setup/,
    ),
  );
  assert.equal(ui.queryByRole("button", { name: "Create workspace" }), null);
  assert.equal(await getWorkspacePath(original.identity.homeId), "");
  assert.equal(await getWorkspacePath(different.identity.homeId), "");
});

test("each way into the folder window first says how to copy the path, and picks only on Choose", async () => {
  const home = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(home);
  let picks = 0;
  Object.defineProperty(window, "showDirectoryPicker", {
    configurable: true,
    value: async () => {
      picks++;
      return nativeDirectory(home);
    },
  });
  const ui = render(<App />);
  for (const [button, title] of [
    ["Start my cAdtree home", "Choose your new home folder"],
    ["Open my cAdtree home", "Open your cAdtree home"],
  ]) {
    fireEvent.click(ui.getByRole("button", { name: button }));
    const prompt = ui.getByRole("dialog", { name: title });
    assert.match(prompt.textContent!, /Copy the folder's path.*Copy as path.*Ctrl\+Shift\+C.*Paste the path/);
    fireEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    assert.equal(ui.queryByRole("dialog"), null);
  }
  assert.equal(picks, 0);
  await openTestHome(ui, home);
  fireEvent.click(ui.getByRole("button", { name: "Switch home" }));
  for (const [button, title] of [
    ["Start a new home", "Choose your new home folder"],
    ["Add existing home", "Open your cAdtree home"],
  ]) {
    fireEvent.click(ui.getByRole("button", { name: button }));
    const prompt = ui.getByRole("dialog", { name: title });
    assert.match(prompt.textContent!, /Copy the folder's path.*Copy as path.*Ctrl\+Shift\+C.*Paste the path/);
    fireEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    assert.equal(ui.queryByRole("dialog", { name: title }), null);
    assert.ok(ui.getByRole("dialog", { name: "Your cAdtree homes" }));
  }
  fireEvent.click(ui.getByRole("button", { name: "Close dialog" }));
  menu(ui);
  fireEvent.click(ui.getByRole("button", { name: "Import existing workspace" }));
  assert.match(
    ui.getByRole("dialog", { name: "Import existing workspace" }).textContent!,
    /will not ask for its path.*Copy as path/,
  );
  assert.equal(picks, 0);
});
