import "../../tests/dom";
import { indexedDB } from "fake-indexeddb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import App from "../App";
import { appBusy, openHomeWorkspace, scannedAt } from "../../tests/app-controls";
import { clearAllConvenienceMetadata } from "../engine/idb-store";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { createHome, createHomeWorkspace } from "../engine/home-service";
import { createProject } from "../engine/workspace-service";
import { captureRevision } from "../engine/revision-service";

Object.assign(globalThis, { indexedDB });
afterEach(async () => {
  cleanup();
  await clearAllConvenienceMetadata();
});

test("one project, one case and one version are not written in the plural", async () => {
  const home = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(home);
  const { workspace } = await createHomeWorkspace(home, "Studio");
  const project = await createProject(workspace.root, "Solo");
  const main = project.workingFolders["branch-main"]!;
  await main.writeFileText(["part.SLDPRT"], "bytes");
  await captureRevision(main, project.vaultDir, {
    branchId: "branch-main", summary: "First", notes: { problem: "", modification: "", observations: "" },
    workingFolders: project.workingFolders,
  });

  const ui = render(<App />);
  await openHomeWorkspace(ui, home);
  fireEvent.click(ui.getByRole("button", { name: "Open project" }));
  await waitFor(() => assert.equal(appBusy(ui), false), { timeout: 5000 });
  const tree = ui.container.querySelector<HTMLElement>(".desktop-workspace-tree")!;
  const counts = () => [...tree.querySelectorAll(".tree-count")].map((n) => n.getAttribute("title"));
  await waitFor(() => assert.deepEqual(counts(), ["1 project", "1 case"]));

  const nav = within(ui.getByRole("navigation", { name: "Primary navigation" }));
  fireEvent.click(nav.getByRole("button", { name: "Changes" }));
  await waitFor(() => assert.ok(scannedAt(ui)));
  await waitFor(() => assert.ok(ui.getByRole("button", { name: "Show 1 unchanged file" })));
  fireEvent.click(nav.getByRole("button", { name: "History" }));
  await waitFor(() => assert.match(ui.container.querySelector(".canvas-bar > span")!.textContent!, /^1 version\b/));
});
