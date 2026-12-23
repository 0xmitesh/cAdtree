import assert from "node:assert/strict";
import {
  act,
  fireEvent,
  waitFor,
  within,
  type RenderResult,
} from "@testing-library/react";
import { InMemoryFileSystemAdapter } from "../src/engine/fs-adapter";
import { nativeDirectory } from "./native-fs";

export const appBusy = (ui: RenderResult) =>
  ui.container.querySelector("main")?.getAttribute("aria-busy") === "true";
export const currentBranchId = (ui: RenderResult) =>
  ui.container
    .querySelector(".project-context-header")
    ?.getAttribute("data-branch-id");

/** Cases are switched in the Explorer tree (the only case switcher), from any project view. */
export async function selectBranch(ui: RenderResult, branchId: string) {
  const find = () =>
    ui.container.querySelector<HTMLElement>(
      `.desktop-workspace-tree [role="treeitem"][data-branch-id="${branchId}"]`,
    );
  // The tree expands the open project when the page switches to it, a moment after the project opens.
  await waitFor(() => assert.ok(find(), `Explorer has no row for case ${branchId}`));
  fireEvent.click(find()!);
  await waitFor(() => assert.equal(appBusy(ui), false));
}

/** Completes the required second step after a native test picker selection. */
export async function completeHomeAddress(
  ui: RenderResult,
  address = "D:\\Cadtree",
) {
  // The first render in a test file can take over the 1s default on a loaded machine.
  await waitFor(
    () => assert.ok(ui.getByRole("dialog", { name: "Complete home setup" })),
    { timeout: 5000 },
  );
  const dialog = within(
    ui.getByRole("dialog", { name: "Complete home setup" }),
  );
  fireEvent.change(
    dialog.getByRole("textbox", { name: "cAdtree home folder address" }),
    { target: { value: address } },
  );
  fireEvent.click(dialog.getByRole("button", { name: "Complete setup" }));
  // Test homes are often named differently from the typed address; setup then asks the user to check it.
  const confirm = dialog.queryByRole("button", { name: "Use this address" });
  if (confirm) fireEvent.click(confirm);
  // Finishing setup reads and writes the home, which can also take over 1s there.
  await waitFor(
    () => assert.ok(!ui.queryByRole("dialog", { name: "Complete home setup" })),
    { timeout: 5000 },
  );
}

/** Connect a disposable test home without consuming the action-specific picker queue. */
export async function openTestHome(ui: RenderResult, home: InMemoryFileSystemAdapter) {
  const previous = Object.getOwnPropertyDescriptor(window, "showDirectoryPicker");
  Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => nativeDirectory(home) });
  try {
    fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
    fireEvent.click(ui.getByRole("button", { name: "Choose folder" }));
    await completeHomeAddress(ui);
    await waitFor(() => assert.equal(appBusy(ui), false));
  } finally {
    if (previous) Object.defineProperty(window, "showDirectoryPicker", previous);
    else Reflect.deleteProperty(window, "showDirectoryPicker");
  }
}
export async function openHomeWorkspace(ui: RenderResult, home: InMemoryFileSystemAdapter) {
  await openTestHome(ui, home);
  fireEvent.click(ui.getByRole("button", { name: "Open workspace" }));
  await waitFor(() => assert.equal(appBusy(ui), false));
}

/** The time of the scan the Changes page shows, or null when it shows none yet. */
export const scannedAt = (ui: RenderResult) =>
  ui.container.querySelector("[data-scanned-at]")?.getAttribute("data-scanned-at") ?? null;

/**
 * Triggers the automatic rescan the way a user does (returning to the window) and waits until a newer scan is
 * shown. Replaces clicking the removed "Scan for changes" button.
 */
export async function waitForScan(ui: RenderResult) {
  await waitFor(() => assert.equal(appBusy(ui), false));
  const before = scannedAt(ui);
  await act(async () => {
    window.dispatchEvent(new window.Event("focus"));
  });
  await waitFor(() => assert.notEqual(scannedAt(ui), before), { timeout: 5000 });
  await waitFor(() => assert.equal(ui.queryByTestId("auto-check"), null), { timeout: 5000 });
  await waitFor(() => assert.equal(appBusy(ui), false));
}

/**
 * Starts a slow user operation (Settings, Troubleshooting, "Verify all file contents") and holds it open until
 * `release()`. Stands in for the removed "Scan for changes" button wherever a test needs an operation in flight.
 */
export async function holdOperation(ui: RenderResult, home: InMemoryFileSystemAdapter) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  home.setHooks({
    onBeforeRead: async (path) => {
      if (path.includes("/objects/")) await gate;
    },
  });
  fireEvent.click(
    within(ui.getByRole("navigation", { name: "Primary navigation" })).getByRole("button", { name: "Settings" }),
  );
  const page = within(ui.container.querySelector<HTMLElement>(".settings-page")!);
  fireEvent.click(page.getByText("Troubleshooting", { selector: "summary" }));
  fireEvent.click(page.getByRole("button", { name: "Verify all file contents" }));
  await waitFor(() => assert.equal(appBusy(ui), true));
  return {
    release: async () => {
      await act(async () => release());
      await waitFor(() => assert.equal(appBusy(ui), false));
      home.setHooks({ onBeforeRead: undefined });
    },
  };
}

/** jsdom traverses history asynchronously, so wait for popstate instead of a fixed delay. */
export async function traverse(direction: "back" | "forward") {
  await act(async () => {
    let fallback: ReturnType<typeof setTimeout> | undefined;
    const popped = new Promise((resolve) => {
      window.addEventListener("popstate", resolve, { once: true });
      fallback = setTimeout(resolve, 5000); // only for a traversal that goes nowhere
    });
    window.history[direction]();
    await popped;
    clearTimeout(fallback);
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
