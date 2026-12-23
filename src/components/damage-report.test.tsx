import "../../tests/dom";
import { appBusy, openHomeWorkspace } from "../../tests/app-controls";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import App from "../App";
import { createHome, createHomeWorkspace } from "../engine/home-service";
import { createManagedBranch, importProject } from "../engine/workspace-service";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { getObjectPathSegments } from "../engine/object-store";
import { copyVerifiedTree } from "../engine/copy-service";
import { captureRevision } from "../engine/revision-service";

afterEach(cleanup);
const bytes = (text: string) => new TextEncoder().encode(text);

test("damage is still shown after reopening, names the files, leaves saving open and clears after the file is put back", async () => {
  const home = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(home);
  const { workspace: { root } } = await createHomeWorkspace(home, "Workbench");
  const source = new InMemoryFileSystemAdapter("Main CAD");
  await source.writeFileBytes(["Part.SLDPRT"], bytes("alpha"));
  await source.writeFileBytes(["Other.SLDPRT"], bytes("other"));
  const project = await importProject(root, source, "Actuator");
  const main = project.workingFolders["branch-main"] as InMemoryFileSystemAdapter;
  const save = async (summary: string) => (await captureRevision(main, project.vaultDir, {
    branchId: "branch-main", summary, notes: { problem: "", modification: "", observations: "" },
  })).revision;
  const first = await save("Original housing");
  await main.writeFileBytes(["Part.SLDPRT"], bytes("beta!"));
  await save("Lighter housing");
  const object = getObjectPathSegments(first.manifest.files.find((file) => file.path === "Part.SLDPRT")!.sha256);

  let ui = render(<App />);
  const open = async () => {
    await openHomeWorkspace(ui, home);
    fireEvent.click(ui.getByRole("button", { name: "Open project" }));
    await waitFor(() => assert.ok(ui.getByRole("region", { name: "Project context" })));
    await waitFor(() => assert.equal(appBusy(ui), false));
  };
  const reopen = async () => {
    cleanup();
    ui = render(<App />);
    await open();
  };
  const nav = (name: string) => fireEvent.click(within(ui.getByRole("navigation", { name: "Primary navigation" })).getByRole("button", { name }));
  const verifyAll = async () => {
    nav("Settings");
    const settings = ui.container.querySelector<HTMLElement>(".settings-page")!;
    const section = settings.querySelector<HTMLDetailsElement>("details.settings-troubleshooting")!;
    if (!section.open) fireEvent.click(section.querySelector("summary")!);
    fireEvent.click(within(settings).getByRole("button", { name: "Verify all file contents" }));
    await waitFor(() => assert.equal(appBusy(ui), false));
  };

  await open();
  await project.vaultDir.writeFileBytes(object, bytes("ALPHA"));
  await verifyAll();
  await waitFor(() => assert.ok(ui.getByText(/V1 failed the content check/)));

  await reopen();
  assert.ok(ui.getByText("History needs attention."));
  const notice = ui.getByText("History needs attention.").parentElement!.textContent!;
  assert.match(notice, /Saved files in V1 are damaged or missing\./);
  assert.match(notice, /You can keep saving\./);
  nav("Changes");
  assert.equal(ui.queryByText(/Saving is blocked/), null);

  nav("History");
  fireEvent.click(ui.getByRole("button", { name: /V1: Original housing/ }));
  const detail = () => within(ui.container.querySelector<HTMLElement>(".revision-detail")!);
  assert.ok(detail().getByText("Damaged files · export blocked"));
  assert.ok(detail().getByText(/"Part\.SLDPRT": the stored copy is damaged \(vault\/objects\//));
  assert.equal((detail().getByRole("button", { name: "Export a copy" }) as HTMLButtonElement).disabled, true);
  // Only the damaged file is withheld.
  const offered = detail().getAllByRole("button", { name: "Get this version" });
  assert.equal(offered.length, 1);
  assert.match(offered[0].closest("li, article, .detail-file, div")!.parentElement!.textContent!, /Other\.SLDPRT/);

  nav("Settings");
  const settings = within(ui.container.querySelector<HTMLElement>(".settings-page")!);
  assert.ok(settings.getByText("Damaged files"));
  assert.ok(settings.getByText(/^Checked /));

  // The step the screen suggests: put the exact file back, then check again.
  await project.vaultDir.writeFileBytes(object, bytes("alpha"));
  await verifyAll();
  await waitFor(() => assert.ok(ui.getByText("Verified file contents across 2 versions.")));
  assert.equal(ui.queryByText("History needs attention."), null);
  await reopen();
  assert.equal(ui.queryByText("History needs attention."), null);
});

test("a version whose completion marker is lost is named as incomplete", async () => {
  const home = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(home);
  const { workspace: { root } } = await createHomeWorkspace(home, "Workbench");
  const source = new InMemoryFileSystemAdapter("Main CAD");
  await source.writeFileBytes(["Part.SLDPRT"], bytes("alpha"));
  const project = await importProject(root, source, "Actuator");
  const main = project.workingFolders["branch-main"] as InMemoryFileSystemAdapter;
  const save = async (summary: string) => (await captureRevision(main, project.vaultDir, {
    branchId: "branch-main", summary, notes: { problem: "", modification: "", observations: "" },
  })).revision;
  await save("Original housing");
  await main.writeFileBytes(["Part.SLDPRT"], bytes("beta!"));
  const second = await save("Lighter housing");
  await project.vaultDir.removeEntry(["completed", `${second.manifest.revisionId}.done.json`]);

  const ui = render(<App />);
  await openHomeWorkspace(ui, home);
  fireEvent.click(ui.getByRole("button", { name: "Open project" }));
  await waitFor(() => assert.ok(ui.getByRole("region", { name: "Project context" })));
  await waitFor(() => assert.equal(appBusy(ui), false));
  // The same save left other records under its ID; they are the same unfinished version, not extra operations.
  const notice = ui.getByRole("button", { name: "Review in Settings" }).parentElement!;
  assert.match(notice.textContent!, /V2 “Lighter housing” is incomplete and not in History\./);
  assert.doesNotMatch(notice.textContent!, /unfinished operation/);
  fireEvent.click(ui.getByRole("button", { name: "Review in Settings" }));
  assert.ok(ui.getByText(/V2 “Lighter housing” on Main is incomplete: /));
});

test("a lost version that a design case starts from is described as the read-only project it is", async () => {
  const home = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(home);
  const { workspace: { root } } = await createHomeWorkspace(home, "Workbench");
  const source = new InMemoryFileSystemAdapter("Main CAD");
  await source.writeFileBytes(["Part.SLDPRT"], bytes("alpha"));
  const project = await importProject(root, source, "Actuator");
  const main = project.workingFolders["branch-main"] as InMemoryFileSystemAdapter;
  const save = async (summary: string) => (await captureRevision(main, project.vaultDir, {
    branchId: "branch-main", summary, notes: { problem: "", modification: "", observations: "" },
  })).revision;
  await save("Original housing");
  await main.writeFileBytes(["Part.SLDPRT"], bytes("beta!"));
  const second = await save("Lighter housing");
  await createManagedBranch(root, project.record.containerPath, { name: "Wider bracket", reason: "try", sourceRevisionId: second.manifest.revisionId });
  await project.vaultDir.removeEntry(["completed", `${second.manifest.revisionId}.done.json`]);

  const ui = render(<App />);
  await openHomeWorkspace(ui, home);
  fireEvent.click(ui.getByRole("button", { name: "Inspect project" }));
  await waitFor(() => assert.ok(ui.getByRole("region", { name: "Project context" })));
  await waitFor(() => assert.equal(appBusy(ui), false));
  // The banner does not promise that another case can still save.
  assert.match(ui.getByText("History needs attention.").parentElement!.textContent!, /Saving stays blocked until this is fixed\./);
  const nav = (name: string) => fireEvent.click(within(ui.getByRole("navigation", { name: "Primary navigation" })).getByRole("button", { name }));
  nav("History");
  fireEvent.click(ui.getByRole("button", { name: /V1: Original housing/ }));
  const detail = within(ui.container.querySelector<HTMLElement>(".revision-detail")!);
  assert.equal((detail.getByRole("button", { name: "Export a copy" }) as HTMLButtonElement).disabled, true);
  assert.equal((detail.getByRole("button", { name: "Create design case from this version" }) as HTMLButtonElement).disabled, true);
  nav("Settings");
  const text = ui.getByText(/V2 “Lighter housing” on Main is incomplete: /).textContent!;
  assert.match(text, /keeps the whole project read-only: no saving on any case, no new design cases and no Export a copy\./);
  assert.match(text, /open _RESTORE cAdtree\.html in the project folder/);
  assert.doesNotMatch(text, /still works|save again/);
});

/** A home with one open project and two saved versions that share "Other.SLDPRT". */
async function openProject() {
  const home = new InMemoryFileSystemAdapter("Cadtree");
  await createHome(home);
  const { workspace: { root } } = await createHomeWorkspace(home, "Workbench");
  const source = new InMemoryFileSystemAdapter("Main CAD");
  await source.writeFileBytes(["Part.SLDPRT"], bytes("alpha"));
  await source.writeFileBytes(["Other.SLDPRT"], bytes("other"));
  const project = await importProject(root, source, "Actuator");
  const main = project.workingFolders["branch-main"] as InMemoryFileSystemAdapter;
  const save = async (summary: string) => (await captureRevision(main, project.vaultDir, {
    branchId: "branch-main", summary, notes: { problem: "", modification: "", observations: "" },
  })).revision;
  const first = await save("Original housing");
  await main.writeFileBytes(["Part.SLDPRT"], bytes("beta!"));
  await save("Lighter housing");

  const ui = render(<App />);
  await openHomeWorkspace(ui, home);
  fireEvent.click(ui.getByRole("button", { name: "Open project" }));
  await waitFor(() => assert.ok(ui.getByRole("region", { name: "Project context" })));
  await waitFor(() => assert.equal(appBusy(ui), false));
  const nav = (name: string) => fireEvent.click(within(ui.getByRole("navigation", { name: "Primary navigation" })).getByRole("button", { name }));
  const settingsButton = async (name: string, index = 0) => {
    nav("Settings");
    const settings = ui.container.querySelector<HTMLElement>(".settings-page")!;
    const section = settings.querySelector<HTMLDetailsElement>("details.settings-troubleshooting")!;
    if (!section.open) fireEvent.click(section.querySelector("summary")!);
    fireEvent.click(within(settings).getAllByRole("button", { name })[index]);
    await waitFor(() => assert.equal(appBusy(ui), false));
  };
  return { ui, root, project, first, nav, settingsButton };
}

test("a check with nothing to note does not report that it could not be noted", async () => {
  const { ui, root, project, settingsButton } = await openProject();
  // The project folder is renamed while open, so nothing may be written to it.
  const from = project.record.containerPath.split("/");
  await copyVerifiedTree(await root.getDirectory(from), await root.getDirectory(["projects", "Renamed"], { create: true }));
  await root.removeEntry(from, { recursive: true });
  await settingsButton("Verify all file contents");
  await waitFor(() => assert.ok(ui.getByText("Verified file contents across 2 versions.")));
  assert.ok(!ui.queryByText(/could not be noted/));
});

test("checking one version clears another's warning about a shared file that is repaired", async () => {
  const { ui, project, first, nav, settingsButton } = await openProject();
  const object = getObjectPathSegments(first.manifest.files.find((file) => file.path === "Other.SLDPRT")!.sha256);
  await project.vaultDir.writeFileBytes(object, bytes("OTHER"));
  await settingsButton("Verify all file contents");
  await waitFor(() => assert.ok(ui.getByText(/V1 and V2 failed the content check/)));

  await project.vaultDir.writeFileBytes(object, bytes("other"));
  nav("History");
  const show = (name: RegExp) => fireEvent.click(ui.getByRole("button", { name }));
  const detail = () => within(ui.container.querySelector<HTMLElement>(".revision-detail")!);
  show(/V2: Lighter housing/);
  fireEvent.click(detail().getByRole("button", { name: "Verify file contents" }));
  await waitFor(() => assert.equal(appBusy(ui), false));
  await waitFor(() => assert.ok(!ui.queryByText("History needs attention.")));
  show(/V1: Original housing/);
  assert.ok(!detail().queryByText(/Damaged files/));
  assert.ok(!detail().queryByText(/the stored copy is damaged/));
  // V1's own files were not all read again, so it is not claimed as checked.
  assert.ok(!detail().queryByText("Records and file contents checked"));
});
