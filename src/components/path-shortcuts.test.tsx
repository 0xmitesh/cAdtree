import "../../tests/dom";
import {
  openHomeWorkspace,
  completeHomeAddress,
  appBusy,
  currentBranchId,
  selectBranch, waitForScan,
} from "../../tests/app-controls";
import { indexedDB as testIndexedDB } from "fake-indexeddb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  render,
  cleanup,
  fireEvent,
  waitFor,
  within,
  act,
} from "@testing-library/react";
import {
  CopyPathButton,
  FilePathActions,
  FilePathShortcutsProvider,
} from "./FilePathShortcuts";
import {
  clearAllConvenienceMetadata,
  getWorkspacePath,
  saveWorkspacePath,
} from "../engine/idb-store";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import {
  createWorkspace,
  importProject,
  createManagedBranch,
  openWorkspace,
  type WorkspaceState,
} from "../engine/workspace-service";
import { captureRevision } from "../engine/revision-service";
import { MAIN_BRANCH_ID } from "../engine/types";
import { nativeDirectory } from "../../tests/native-fs";
import {
  composeFilePaths as composeWindowsFilePaths,
  type FilePathLocation,
} from "../utils/folder-path";
import App from "../App";
import { createHome, createHomeWorkspace } from "../engine/home-service";

globalThis.indexedDB = testIndexedDB;

afterEach(async () => {
  cleanup();
  await clearAllConvenienceMetadata();
  Object.defineProperty(navigator, "clipboard", {
    value: undefined,
    configurable: true,
  });
});
const filePath = "Parts/内側/Bracket.SLDPRT";
const location: FilePathLocation = {
  workspaceId: "ws-one",
  relativeDirectory: "projects/p/working/actual-leaf",
  filePath,
};
function clipboard(writeText?: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  });
}
function workspace(id = "ws-one") {
  return {
    root: new InMemoryFileSystemAdapter("Root"),
    identity: {
      schemaVersion: 1,
      workspaceId: id,
      name: "Design workspace",
      createdAt: "",
      payloadSha256: "",
    },
    projects: [],
  } satisfies WorkspaceState;
}
function harness(
  ws: WorkspaceState,
  resolve = async () => location,
  epoch = 0,
) {
  return (
    <FilePathShortcutsProvider workspace={ws} convenienceEpoch={epoch}>
      <FilePathActions filePath={filePath} resolve={resolve} />
    </FilePathShortcutsProvider>
  );
}
const copyButton = (ui: ReturnType<typeof render>) =>
  ui.getByRole("button", { name: `Copy folder path — ${filePath}` });

test("each file row has a single path menu holding both copy actions", () => {
  const ui = render(harness(workspace()));
  assert.equal(ui.container.querySelectorAll(".file-path-actions > *").length, 1);
  assert.equal(ui.container.querySelectorAll(".file-path-actions > :not(details)").length, 0);
  const menu = within(ui.container.querySelector(".file-path-menu") as HTMLElement);
  assert.ok(menu.getByRole("button", { name: `Copy file path — ${filePath}` }));
  assert.ok(menu.getByRole("button", { name: `Copy folder path — ${filePath}` }));
  assert.equal(ui.queryByRole("button", { name: /Copy full file path/ }), null);
});

test("file menus close on Escape (returning focus) and outside click, and only one is open at a time", async () => {
  const ui = render(
    <FilePathShortcutsProvider workspace={workspace()} convenienceEpoch={0}>
      <FilePathActions filePath="A.bin" resolve={async () => location} />
      <FilePathActions filePath="B.bin" resolve={async () => location} />
      <button>elsewhere</button>
    </FilePathShortcutsProvider>,
  );
  const [a, b] = Array.from(ui.container.querySelectorAll("details.file-path-menu")) as HTMLDetailsElement[];
  const open = async (menu: HTMLDetailsElement) => {
    menu.open = true;
    await waitFor(() => assert.ok(menu.open));
    await new Promise((r) => setTimeout(r, 20));
  };
  await open(a);
  await open(b);
  await waitFor(() => assert.equal(a.open, false));
  assert.equal(b.open, true);
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => assert.equal(b.open, false));
  assert.equal(document.activeElement, b.querySelector("summary"));
  await open(a);
  fireEvent.mouseDown(ui.getByText("elsewhere"));
  await waitFor(() => assert.equal(a.open, false));
});

test("a first path click offers setup, saves locally, rechecks the file, then completes that exact copy", async () => {
  await clearAllConvenienceMetadata();
  const copied: string[] = [];
  clipboard(async (text) => {
    copied.push(text);
  });
  let checks = 0;
  const ui = render(
    harness(workspace(), async () => {
      checks++;
      return location;
    }),
  );
  fireEvent.click(copyButton(ui));
  await waitFor(() =>
    assert.ok(ui.getByRole("dialog", { name: "Set up folder-path copying" })),
  );
  assert.equal(copied.length, 0);
  assert.ok(ui.getByText(/How to copy and use a folder address/));
  fireEvent.change(ui.getByRole("textbox", { name: "Workspace folder path" }), {
    target: { value: '"D:\\CAD Workspace\\Root\\"' },
  });
  fireEvent.click(ui.getByRole("button", { name: "Save and copy" }));
  await waitFor(() => assert.equal(copied.length, 1));
  assert.equal(
    copied[0],
    composeWindowsFilePaths("D:\\CAD Workspace\\Root", location).folder,
  );
  assert.equal(checks, 2);
  assert.equal(await getWorkspacePath("ws-one"), "D:\\CAD Workspace\\Root");
  assert.ok(ui.getByText("Folder path copied"));
  fireEvent.click(copyButton(ui));
  await waitFor(() => assert.equal(copied.length, 2));
  assert.ok(ui.queryByRole("dialog") === null);
  fireEvent.click(ui.getByLabelText(`File actions — ${filePath}`));
  fireEvent.click(
    ui.getByRole("button", { name: `Copy file path — ${filePath}` }),
  );
  await waitFor(() => assert.equal(copied.length, 3));
  assert.equal(
    copied[2],
    composeWindowsFilePaths("D:\\CAD Workspace\\Root", location).file,
  );
  assert.ok(ui.getByText("File path copied"));
});

test("a branch-root file copies its working folder; the secondary action includes its filename", async () => {
  await saveWorkspacePath("ws-one", "D:\\CAD Workspace\\Root");
  const copied: string[] = [];
  clipboard(async (value) => {
    copied.push(value);
  });
  const rootFile = "Assembly.SLDASM";
  const ui = render(
    <FilePathShortcutsProvider workspace={workspace()} convenienceEpoch={0}>
      <FilePathActions
        filePath={rootFile}
        resolve={async () => ({ ...location, filePath: rootFile })}
      />
    </FilePathShortcutsProvider>,
  );
  fireEvent.click(
    ui.getByRole("button", { name: `Copy folder path — ${rootFile}` }),
  );
  await waitFor(() => assert.equal(copied.length, 1));
  assert.equal(
    copied[0],
    "D:\\CAD Workspace\\Root\\projects\\p\\working\\actual-leaf",
  );
  assert.ok(ui.getByText("Folder path copied"));
  fireEvent.click(ui.getByLabelText(`File actions — ${rootFile}`));
  fireEvent.click(
    ui.getByRole("button", { name: `Copy file path — ${rootFile}` }),
  );
  await waitFor(() => assert.equal(copied.length, 2));
  assert.equal(copied[1], copied[0] + "\\Assembly.SLDASM");
  assert.ok(ui.getByText("File path copied"));
});

test("clipboard feedback waits for success; denied or unavailable access offers a selectable plain-path fallback", async () => {
  await saveWorkspacePath("ws-one", "D:\\Workspace\\Root");
  let finish!: () => void;
  clipboard(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  let ui = render(harness(workspace()));
  // A configured workspace must work even before the mount-time preference read finishes.
  fireEvent.click(copyButton(ui));
  await waitFor(() => assert.equal(typeof finish, "function"));
  assert.ok(ui.queryByText("Folder path copied") === null);
  await act(async () => finish());
  assert.ok(ui.getByText("Folder path copied"));
  cleanup();
  for (const write of [
    undefined,
    async () => {
      throw new DOMException("Denied", "NotAllowedError");
    },
  ]) {
    clipboard(write);
    ui = render(harness(workspace()));
    fireEvent.click(copyButton(ui));
    await waitFor(() =>
      assert.ok(ui.getByRole("dialog", { name: "Copy path manually" })),
    );
    assert.equal(
      (ui.getByRole("textbox", { name: "Path to copy" }) as HTMLTextAreaElement)
        .value,
      composeWindowsFilePaths("D:\\Workspace\\Root", location).folder,
    );
    assert.ok(ui.queryByText("Folder path copied") === null);
    const field = ui.getByRole("textbox", {
      name: "Path to copy",
    }) as HTMLTextAreaElement;
    assert.ok(document.activeElement === field);
    assert.equal(field.selectionStart, 0);
    assert.equal(field.selectionEnd, field.value.length);
    cleanup();
  }
});

test("workspace switching and clearing convenience data never reuse another workspace's absolute root", async () => {
  await saveWorkspacePath("ws-one", "D:\\One");
  await saveWorkspacePath("ws-two", "E:\\Two");
  const copied: string[] = [];
  clipboard(async (value) => {
    copied.push(value);
  });
  const ui = render(harness(workspace()));
  ui.rerender(
    harness(workspace("ws-two"), async () => ({
      ...location,
      workspaceId: "ws-two",
    })),
  );
  fireEvent.click(copyButton(ui));
  await waitFor(() => assert.equal(copied.length, 1));
  assert.ok(copied[0].startsWith("E:\\Two\\"));
  await clearAllConvenienceMetadata();
  ui.rerender(
    harness(
      workspace("ws-two"),
      async () => ({ ...location, workspaceId: "ws-two" }),
      1,
    ),
  );
  fireEvent.click(copyButton(ui));
  await waitFor(() =>
    assert.ok(ui.getByRole("button", { name: "Save and copy" })),
  );
  assert.equal(copied.length, 1);
});

test("missing files never reach clipboard success or fabricate a fallback; files are rechecked after configuration", async () => {
  const copied: string[] = [];
  clipboard(async (value) => {
    copied.push(value);
  });
  let exists = true;
  const ui = render(
    harness(workspace(), async () => {
      if (!exists)
        throw new Error(
          "The file is missing. Scan the case or restore a copy.",
        );
      return location;
    }),
  );
  fireEvent.click(copyButton(ui));
  await waitFor(() =>
    assert.ok(ui.getByRole("button", { name: "Save and copy" })),
  );
  exists = false;
  fireEvent.change(ui.getByRole("textbox", { name: "Workspace folder path" }), {
    target: { value: "D:\\Workspace\\Root" },
  });
  fireEvent.click(ui.getByRole("button", { name: "Save and copy" }));
  await waitFor(() =>
    assert.ok(ui.getByRole("dialog", { name: "File path unavailable" })),
  );
  assert.ok(ui.getByText(/file is missing/));
  assert.equal(copied.length, 0);
  assert.ok(ui.queryByRole("textbox", { name: "Path to copy" }) === null);
});

test("unconfigured shortcuts can be cancelled or invalid input corrected without writing preferences", async () => {
  clipboard(async () => {
    throw new Error("Must not copy");
  });
  const ui = render(harness(workspace()));
  fireEvent.click(copyButton(ui));
  await waitFor(() =>
    assert.ok(ui.getByRole("button", { name: "Save and copy" })),
  );
  fireEvent.change(ui.getByRole("textbox", { name: "Workspace folder path" }), {
    target: { value: "D:\\CAD\\..\\Elsewhere" },
  });
  fireEvent.click(ui.getByRole("button", { name: "Save and copy" }));
  await waitFor(() => assert.ok(ui.getByRole("alert")));
  assert.equal(await getWorkspacePath("ws-one"), "");
  fireEvent.click(ui.getByRole("button", { name: "Cancel" }));
  assert.ok(ui.queryByRole("dialog") === null);
  assert.ok(ui.queryByText("Folder path copied") === null);
});

test("unavailable convenience storage keeps an entered location usable for this session and reports the limit", async () => {
  const previous = globalThis.indexedDB;
  Object.assign(globalThis, { indexedDB: undefined });
  try {
    const copied: string[] = [];
    clipboard(async (value) => {
      copied.push(value);
    });
    const ui = render(harness(workspace()));
    fireEvent.click(copyButton(ui));
    await waitFor(() =>
      assert.ok(ui.getByRole("button", { name: "Save and copy" })),
    );
    fireEvent.change(
      ui.getByRole("textbox", {
        name: "Workspace folder path",
      }),
      { target: { value: "D:\\Session\\Root" } },
    );
    fireEvent.click(ui.getByRole("button", { name: "Save and copy" }));
    await waitFor(() => assert.equal(copied.length, 1));
    assert.ok(ui.getByText(/available for this session only/));
    assert.equal(
      copied[0],
      composeWindowsFilePaths("D:\\Session\\Root", location).folder,
    );
    fireEvent.click(copyButton(ui));
    await waitFor(() => assert.equal(copied.length, 2));
  } finally {
    globalThis.indexedDB = previous;
  }
});

const nav = (ui: ReturnType<typeof render>, name: string) =>
  fireEvent.click(
    within(ui.getByRole("navigation")).getByRole("button", { name }),
  );
const idle = (ui: ReturnType<typeof render>) =>
  waitFor(() =>
    assert.equal(
      ui.container.querySelector("main")?.getAttribute("aria-busy"),
      "false",
    ),
  );

test("App keeps the workspace overview separate, copies explicit history-branch/current-file paths and restored-copy paths", async () => {
  const home = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(home);
  const created = await createHomeWorkspace(home, "Engineering workspace");
  const root = created.workspace.root;
  const ws = created.workspace;
  const source = new InMemoryFileSystemAdapter("Source");
  await source.writeFileText(filePath.split("/"), "initial");
  const project = await importProject(root, source, "Cam assembly");
  const baseline = await captureRevision(
    project.workingFolders[MAIN_BRANCH_ID]!,
    project.vaultDir,
    {
      branchId: MAIN_BRANCH_ID,
      summary: "Baseline",
      notes: { problem: "", modification: "", observations: "" },
    },
  );
  const branch = await createManagedBranch(root, project.record.containerPath, {
    sourceRevisionId: baseline.revision.manifest.revisionId,
    name: "Case A",
    reason: "Alternative",
  });
  await saveWorkspacePath(ws.identity.workspaceId, "D:\\工程 Workspace");
  const picks: FileSystemDirectoryHandle[] = [];
  Object.assign(window, {
    showDirectoryPicker: async () => {
      const chosen = picks.shift();
      if (!chosen) throw new Error("No queued directory");
      return chosen;
    },
  });
  const copied: string[] = [];
  clipboard(async (value) => {
    copied.push(value);
  });
  const ui = render(<App />);
  await openHomeWorkspace(ui, home);
  await waitFor(() =>
    assert.ok(ui.getByRole("heading", { name: "Engineering workspace." })),
  );
  assert.ok(!ui.queryByRole("dialog"));
  await act(async () => {
    assert.equal(
      await getWorkspacePath(ws.identity.workspaceId),
      "D:\\工程 Workspace",
    );
  });
  assert.ok(ui.getByRole("heading", { name: "Engineering workspace." }));
  assert.ok(ui.getByRole("heading", { name: "Cam assembly" }));
  assert.ok(ui.queryByRole("combobox", { name: "Working case" }) === null);
  assert.ok(ui.container.querySelector(".workspace-folder-bar") === null);
  // A healthy project shows no location details at all.
  assert.equal(ui.container.querySelector(".project-location-details"), null);
  assert.equal(ui.container.querySelector(".workspace-menu"), null);
  assert.ok(ui.getByRole("button", { name: "Create project" }));
  fireEvent.click(ui.getByRole("button", { name: "Open project" }));
  await idle(ui);
  assert.equal(ui.container.querySelector(".workspace-header"), null);
  assert.match(
    ui.container.querySelector(".project-context-name")!.textContent!,
    /Cam assembly/,
  );
  nav(ui, "Settings");
  const settings = within(
    ui.container.querySelector<HTMLElement>(".settings-page")!,
  );
  fireEvent.click(
    settings.getByRole("button", { name: "Reconnect workspace" }),
  );
  await idle(ui);
  assert.ok(!ui.queryByRole("dialog"));
  // Settings copies the full working folder address, like the file rows do.
  fireEvent.click(settings.getByRole("button", { name: "Copy path" }));
  await waitFor(() => assert.equal(copied.length, 1));
  assert.equal(
    copied[0],
    composeWindowsFilePaths(`D:\\Cadtree\\${created.directory}`, {
      workspaceId: ws.identity.workspaceId,
      relativeDirectory: project.workingPaths[MAIN_BRANCH_ID],
      filePath: "folder",
    }).folder,
  );
  assert.match(copied[0], /^D:\\Cadtree\\/);
  copied.length = 0;
  nav(ui, "Changes");
  await waitForScan(ui);
  await idle(ui);
  fireEvent.click(ui.getByRole("button", { name: /Show 1 unchanged file/ }));
  fireEvent.click(copyButton(ui));
  await waitFor(() => assert.equal(copied.length, 1));
  assert.equal(
    copied[0],
    composeWindowsFilePaths(`D:\\Cadtree\\${created.directory}`, {
      workspaceId: ws.identity.workspaceId,
      relativeDirectory: project.workingPaths[MAIN_BRANCH_ID],
      filePath,
    }).folder,
  );
  nav(ui, "History");
  await selectBranch(ui, branch.createdBranchId);
  await idle(ui);
  // History no longer offers current-file shortcuts for saved revision rows.
  assert.equal(ui.queryByRole("button", { name: /Current file on/ }), null);
  assert.equal(ui.queryByText(/Current working file shortcuts/), null);
  assert.equal(currentBranchId(ui), branch.createdBranchId);
  assert.equal(ui.queryByRole("button", { name: "Restore project copy" }), null);
  assert.equal(copied.length, 1);
  assert.equal(
    (await openWorkspace(root)).projects[0].project!.vaultState.revisions
      .length,
    1,
  );
  fireEvent.click(
    ui.getByRole("treeitem", { name: "Engineering workspace" }),
  );
  assert.ok(ui.queryByRole("combobox", { name: "Working case" }) === null);
  assert.ok(ui.container.querySelector(".workspace-folder-bar") === null);
  assert.ok(ui.queryByText(/Opened managed location/) === null);
  assert.ok(ui.getByRole("heading", { name: "Engineering workspace." }));
});

test("CopyPathButton copies the cAdtree home path on creating or opening a home and falls back when clipboard is unavailable", async () => {
  const root = new InMemoryFileSystemAdapter("Cadtree");
  const copied: string[] = [];
  clipboard(async (value) => {
    copied.push(value);
  });
  Object.assign(window, {
    showDirectoryPicker: async () => nativeDirectory(root),
  });
  const ui = render(<App />);
  fireEvent.click(ui.getByRole("button", { name: "Start my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Engineering\\Cadtree");
  await idle(ui);
  await waitFor(() =>
    assert.ok(ui.getByRole("heading", { name: "My workspaces." })),
  );
  fireEvent.click(ui.getByRole("button", { name: "Copy home path" }));
  await waitFor(() => assert.equal(copied.length, 1));
  assert.equal(copied[0], "D:\\Engineering\\Cadtree");
  assert.ok(ui.getByText("Home path copied"));

  // Reopening an existing home also offers Copy home path and falls back cleanly without navigator.clipboard.
  cleanup();
  clipboard(undefined);
  Object.assign(window, {
    showDirectoryPicker: async () => nativeDirectory(root),
  });
  const reopened = render(<App />);
  await waitFor(() =>
    assert.ok(reopened.getByRole("button", { name: "Return to Cadtree" })),
  );
  fireEvent.click(reopened.getByRole("button", { name: "Return to Cadtree" }));
  await waitFor(() =>
    assert.equal(
      (reopened.getByRole("button", { name: "Copy home path" }) as HTMLButtonElement).disabled,
      false,
    ),
  );
  fireEvent.click(reopened.getByRole("button", { name: "Copy home path" }));
  await waitFor(() =>
    assert.ok(reopened.getByRole("dialog", { name: "Copy path manually" })),
  );
  assert.equal(
    (reopened.getByRole("textbox", { name: "Path to copy" }) as HTMLTextAreaElement).value,
    "D:\\Engineering\\Cadtree",
  );
});

test("creating a project offers Main working folder copy actions in the landing notice and on Changes", async () => {
  const root = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(root);
  const { directory: wsDir } = await createHomeWorkspace(root, "Designs");
  const copied: string[] = [];
  clipboard(async (value) => {
    copied.push(value);
  });
  Object.assign(window, {
    showDirectoryPicker: async () => nativeDirectory(root),
  });
  const ui = render(<App />);
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
  await completeHomeAddress(ui, "D:\\Cadtree");
  await idle(ui);
  await waitFor(() =>
    assert.ok(ui.getByRole("button", { name: "Open workspace" })),
  );
  fireEvent.click(ui.getByRole("button", { name: "Open workspace" }));
  await idle(ui);
  await waitFor(() =>
    assert.ok(ui.getByRole("button", { name: "Create project" })),
  );
  fireEvent.click(ui.getByRole("button", { name: "Create project" }));
  const dialog = within(ui.getByRole("dialog", { name: "Create project" }));
  fireEvent.change(dialog.getByRole("textbox", { name: "Project name" }), {
    target: { value: "Gripper" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Create project" }));
  const expectedMain = `D:\\Cadtree\\${wsDir}\\projects\\Gripper\\working\\main`;
  const bannerButton = await ui.findByRole("button", { name: "Copy Main folder path" });
  await idle(ui);
  const changesButton = ui.getByRole("button", { name: "Copy working folder path" });
  fireEvent.click(bannerButton);
  await waitFor(() => assert.equal(copied.length, 1));
  assert.equal(copied[0], expectedMain);

  // Dismissing the creation notice keeps the Changes button reachable.
  fireEvent.click(ui.getByRole("button", { name: "Dismiss message" }));
  assert.equal(ui.queryByRole("button", { name: "Copy Main folder path" }), null);
  fireEvent.click(changesButton);
  await waitFor(() => assert.equal(copied.length, 2));
  assert.equal(copied[1], expectedMain);
});

test("CopyPathButton hides when outside a home target context", () => {
  const ui = render(
    <FilePathShortcutsProvider workspace={workspace()} convenienceEpoch={0}>
      <CopyPathButton target="home" label="Copy home path" />
    </FilePathShortcutsProvider>,
  );
  assert.equal(ui.queryByRole("button", { name: "Copy home path" }), null);
});
