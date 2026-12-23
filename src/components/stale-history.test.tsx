import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import App from "../App";
import { appBusy, currentBranchId, openHomeWorkspace, selectBranch, waitForScan } from "../../tests/app-controls";
import { createHome, createHomeWorkspace } from "../engine/home-service";
import { createManagedBranch, importProject } from "../engine/workspace-service";
import { InMemoryFileSystemAdapter, type FileSystemDirectoryAdapter } from "../engine/fs-adapter";
import { captureRevision } from "../engine/revision-service";
import { openExistingVault } from "../engine/vault-service";
import { copyVerifiedTree } from "../engine/copy-service";
import { clearAllConvenienceMetadata } from "../engine/idb-store";

// A project that is open while its saved records change on disk: what is on screen must be what was last read,
// the same as opening the project again, and the project stays read-only while anything is damaged.

Object.assign(globalThis, { indexedDB });
afterEach(async () => {
  cleanup();
  await clearAllConvenienceMetadata();
});

const bytes = (text: string) => new TextEncoder().encode(text);
type Ui = ReturnType<typeof render>;
const idle = (ui: Ui) => waitFor(() => assert.equal(appBusy(ui), false));
const sleep = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
/** Returning to the window runs the quiet re-read. */
const focusWindow = async (ui: Ui) => {
  await act(async () => { window.dispatchEvent(new window.Event("focus")); });
  await sleep(150);
  await idle(ui);
};
const nav = (ui: Ui, name: string) =>
  fireEvent.click(within(ui.getByRole("navigation", { name: "Primary navigation" })).getByRole("button", { name }));
const text = (ui: Ui) => ui.container.textContent!;
const versionRow = (ui: Ui, name: RegExp) => ui.getByRole("button", { name });
const detail = (ui: Ui) => ui.container.querySelector<HTMLElement>(".revision-detail")!;
const summaryField = (ui: Ui) => ui.getByRole("textbox", { name: /What changed/ }) as HTMLInputElement;
const noteField = (ui: Ui) => ui.getByRole("textbox", { name: "Part.SLDPRT: Note" }) as HTMLTextAreaElement;
const saveButton = (ui: Ui) => ui.getByRole("button", { name: "Save version" }) as HTMLButtonElement;

async function sample() {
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
  const first = await save("Original housing");
  await main.writeFileBytes(["Part.SLDPRT"], bytes("beta!"));
  const second = await save("Lighter housing");
  await main.writeFileBytes(["Part.SLDPRT"], bytes("gamma"));
  await save("Thicker rib");
  await main.writeFileBytes(["Part.SLDPRT"], bytes("delta"));

  /** Damages one record; the returned function puts the exact bytes back. */
  const damage = async (path: string[]) => {
    const original = await project.vaultDir.readFileBytes(path);
    await project.vaultDir.writeFileBytes(path, bytes("{ damaged"));
    return () => project.vaultDir.writeFileBytes(path, original);
  };
  const manifest = (revisionId: string) => ["revisions", `${revisionId}.manifest.json`];
  const savedCount = async () => (await openExistingVault(project.vaultDir)).revisions.length;
  return { home, root, project, main, first, second, damage, manifest, savedCount };
}

async function open(home: InMemoryFileSystemAdapter) {
  const ui = render(<App />);
  await openHomeWorkspace(ui, home);
  fireEvent.click(ui.getByRole("button", { name: /^(Open|Inspect) project$/ }));
  await waitFor(() => assert.ok(ui.getByRole("region", { name: "Project context" })));
  await idle(ui);
  return ui;
}

/** What History says about every saved version, and about the one selected. */
const historyShown = (ui: Ui) => ({
  notice: ui.queryByText("History needs attention.")?.parentElement?.textContent ?? null,
  versions: ui.getAllByRole("button", { name: /^V\d+/ }).map((row) => row.textContent),
  detail: detail(ui).textContent,
});

/** Presses a button in Settings -> Troubleshooting and waits for the operation it starts. */
async function troubleshoot(ui: Ui, name: string) {
  nav(ui, "Settings");
  const settings = ui.container.querySelector<HTMLElement>(".settings-page")!;
  const section = settings.querySelector<HTMLDetailsElement>("details.settings-troubleshooting")!;
  if (!section.open) fireEvent.click(section.querySelector("summary")!);
  fireEvent.click(within(settings).getByRole("button", { name }));
  await settled(ui);
}
/** An operation that re-reads the workspace also reads the create dialogs' name hints again, in the background. */
const settled = async (ui: Ui) => {
  await idle(ui);
  await sleep(50);
};
const reconnect = (ui: Ui) => troubleshoot(ui, "Reconnect workspace");
const verifyAll = (ui: Ui) => troubleshoot(ui, "Verify all file contents");
async function resetConnections(ui: Ui) {
  await troubleshoot(ui, "Reset all remembered folder connections in this browser");
  fireEvent.click(within(ui.getByRole("dialog")).getByRole("button", { name: "Reset all remembered folder connections" }));
  await settled(ui);
}
/** The two parts of the line above the file list on Changes: which folder, and how the last check went. */
const strip = (ui: Ui) =>
  [...ui.container.querySelectorAll(".scan-strip")]
    .filter((line) => !line.closest("[hidden]"))
    .flatMap((line) => [...line.children].map((part) => part.textContent!));
const addCase = async (root: FileSystemDirectoryAdapter, containerPath: string, sourceRevisionId: string) =>
  (await createManagedBranch(root, containerPath, { name: "Wider bracket", reason: "try", sourceRevisionId })).createdBranchId;

test("damage found on return is shown at once, as a reopen shows it, and clears when the record is put back", async () => {
  const { home, second, damage, manifest, savedCount } = await sample();
  let ui = await open(home);
  nav(ui, "Changes");
  await waitForScan(ui);
  fireEvent.change(summaryField(ui), { target: { value: "Half typed summary" } });
  fireEvent.click(ui.getByRole("button", { name: "Add note for Part.SLDPRT" }));
  fireEvent.change(noteField(ui), { target: { value: "Half typed file note" } });
  nav(ui, "History");
  fireEvent.click(versionRow(ui, /V1: Original housing/));
  const healthy = historyShown(ui);
  assert.equal(healthy.notice, null);

  const repair = await damage(manifest(second.manifest.revisionId));
  await focusWindow(ui);
  assert.match(text(ui), /This project is read-only\./);
  const damaged = historyShown(ui);
  assert.match(damaged.notice!, /damaged record/);
  assert.notDeepEqual(damaged.versions, healthy.versions);
  assert.match(detail(ui).textContent!, /Original housing/, "the selected version stays selected");
  nav(ui, "Changes");
  assert.equal(summaryField(ui).value, "Half typed summary");
  assert.equal(noteField(ui).value, "Half typed file note");
  assert.equal(saveButton(ui).disabled, true);
  assert.equal(await savedCount(), 3);

  await repair();
  await focusWindow(ui);
  assert.doesNotMatch(text(ui), /This project is read-only\./);
  await waitForScan(ui);
  assert.equal(summaryField(ui).value, "Half typed summary");
  assert.equal(noteField(ui).value, "Half typed file note");
  assert.equal(saveButton(ui).disabled, false);
  nav(ui, "History");
  assert.deepEqual(historyShown(ui), healthy);

  // What the refresh showed while damaged is what opening the project again shows.
  await damage(manifest(second.manifest.revisionId));
  cleanup();
  await clearAllConvenienceMetadata();
  ui = await open(home);
  nav(ui, "History");
  fireEvent.click(versionRow(ui, /V1: Original housing/));
  assert.deepEqual(historyShown(ui), damaged);
});

test("damage found by the check before a save is shown, and nothing is saved", async () => {
  const { home, second, damage, manifest, savedCount } = await sample();
  const ui = await open(home);
  nav(ui, "Changes");
  await waitForScan(ui);
  fireEvent.change(summaryField(ui), { target: { value: "Must not be saved" } });
  await damage(manifest(second.manifest.revisionId));
  fireEvent.click(saveButton(ui));
  await idle(ui);
  // The check re-reads the workspace, so the create dialogs' name hints are read again in the background.
  await sleep(50);
  assert.match(text(ui), /This project is read-only\./);
  assert.equal(summaryField(ui).value, "Must not be saved");
  assert.equal(await savedCount(), 3);
  nav(ui, "History");
  assert.ok(ui.getByText("History needs attention."));
});

test("Verify file contents shows the read-only reason with the damaged record it reads", async () => {
  const { home, second, damage, manifest } = await sample();
  const ui = await open(home);
  const repair = await damage(manifest(second.manifest.revisionId));
  await verifyAll(ui);
  await waitFor(() => assert.match(text(ui), /This project is read-only\./));
  await repair();
  await verifyAll(ui);
  await waitFor(() => assert.doesNotMatch(text(ui), /This project is read-only\./));
});

test("a damaged case record moves off that case, as opening the project again does", async () => {
  const { home, root, project, second, damage } = await sample();
  const { createdBranchId: caseId } = await createManagedBranch(root, project.record.containerPath, {
    name: "Wider bracket", reason: "try", sourceRevisionId: second.manifest.revisionId,
  });
  const ui = await open(home);
  await selectBranch(ui, caseId);
  assert.equal(currentBranchId(ui), caseId);
  const repair = await damage(["branches", `${caseId}.branch.json`]);
  await focusWindow(ui);
  assert.equal(currentBranchId(ui), "branch-main");
  assert.match(text(ui), /This project is read-only\./);
  await repair();
  await focusWindow(ui);
  assert.doesNotMatch(text(ui), /This project is read-only\./);
  await selectBranch(ui, caseId);
  assert.equal(currentBranchId(ui), caseId);
});

test("a case whose folder can't be connected claims no failed check, and reconnects when the record is put back", async () => {
  const { home, root, project } = await sample();
  const ui = await open(home);
  nav(ui, "Changes");
  await waitForScan(ui);
  const location = [...project.record.containerPath.split("/"), ".cadtree", "branches", "branch-main.json"];
  const original = await root.readFileBytes(location);
  await root.writeFileBytes(location, bytes("{ damaged"));
  // The first return finds the damage; the second reads a project whose case has no folder.
  await focusWindow(ui);
  await focusWindow(ui);
  assert.match(text(ui), /This project is read-only\./);
  assert.match(text(ui), /No working folder connected/);
  await focusWindow(ui);
  assert.equal(ui.queryByTestId("check-failed")?.textContent ?? null, null);
  await root.writeFileBytes(location, original);
  await focusWindow(ui);
  assert.doesNotMatch(text(ui), /This project is read-only\./);
  assert.doesNotMatch(text(ui), /No working folder connected/);
  await waitForScan(ui);
});

test("a project that can't be read keeps the last records, says they may be out of date and stays read-only", async () => {
  const { home, damage, savedCount } = await sample();
  const ui = await open(home);
  nav(ui, "History");
  fireEvent.click(versionRow(ui, /V1: Original housing/));
  const before = historyShown(ui);
  const repair = await damage(["project.json"]);
  await focusWindow(ui);
  assert.match(text(ui), /This project is read-only\./);
  assert.match(text(ui), /What is shown here was read earlier and may be out of date\./);
  assert.deepEqual(historyShown(ui).versions, before.versions);
  nav(ui, "Changes");
  assert.equal(saveButton(ui).disabled, true);
  await repair();
  await focusWindow(ui);
  assert.doesNotMatch(text(ui), /This project is read-only\./);
  assert.doesNotMatch(text(ui), /may be out of date/);
  assert.equal(await savedCount(), 3);
});

for (const [button, press] of [["Reconnect workspace", reconnect], ["Reset connections", resetConnections]] as const) {
  test(`${button} after a case record is damaged shows Main with its folder`, async () => {
    const { home, root, project, second, damage } = await sample();
    const caseId = await addCase(root, project.record.containerPath, second.manifest.revisionId);
    const ui = await open(home);
    await selectBranch(ui, caseId);
    await damage(["branches", `${caseId}.branch.json`]);
    await press(ui);
    assert.equal(currentBranchId(ui), "branch-main");
    assert.match(text(ui), /This project is read-only\./);
    nav(ui, "Changes");
    assert.doesNotMatch(strip(ui)[0], /No working folder connected/);
    assert.match(strip(ui)[0], /^Main/);
  });
}

test("Verify file contents after a folder rename reads and notes the folder that was just found", async () => {
  const { home, root, project, first, second } = await sample();
  const object = (sha256: string) => ["objects", sha256.slice(0, 2), `${sha256}.bin`];
  const [inBoth, inNewOnly] = [second, first].map((revision) => revision.manifest.files[0].sha256);
  await project.vaultDir.writeFileBytes(object(inBoth), bytes("rot"));
  const ui = await open(home);
  const to = `${project.record.containerPath}-renamed`;
  await copyVerifiedTree(
    await root.getDirectory(project.record.containerPath.split("/")),
    await root.getDirectory(to.split("/"), { create: true }),
  );
  await root.removeEntry(project.record.containerPath.split("/"), { recursive: true });
  const moved = await root.getDirectory([...to.split("/"), "vault"]);
  await moved.writeFileBytes(object(inNewOnly), bytes("rot"));

  await verifyAll(ui);
  assert.match(text(ui), /V1 and V2 failed the content check/);
  assert.equal(await project.vaultDir.hasFile(["cache", "content-check.json"]), false, "nothing is written in the old folder");
  const noted = JSON.parse(await moved.readFileText(["cache", "content-check.json"]));
  assert.deepEqual(noted.damagedObjects, [inBoth, inNewOnly].sort());
  assert.doesNotMatch(text(ui), /could not be noted/);
});

test("Verify file contents reads and writes nothing while the project can't be read", async () => {
  const { home, project, second, damage, manifest } = await sample();
  const sha256 = second.manifest.files[0].sha256;
  await project.vaultDir.writeFileBytes(["objects", sha256.slice(0, 2), `${sha256}.bin`], bytes("rot"));
  const ui = await open(home);
  nav(ui, "History");
  fireEvent.click(versionRow(ui, /V1: Original housing/));
  const before = historyShown(ui);
  await damage(["project.json"]);
  await damage(manifest(second.manifest.revisionId));
  await verifyAll(ui);
  const reason = "This project location needs attention. Open the workspace to inspect it.";
  assert.equal(ui.container.querySelector(".app-status-feedback .notice")?.textContent?.includes(reason), true, "the button answers with the reason");
  assert.doesNotMatch(text(ui), /failed the content check|Verified file contents/);
  assert.equal(await project.vaultDir.hasFile(["cache", "content-check.json"]), false);
  nav(ui, "History");
  assert.deepEqual(historyShown(ui), before);
});

test("a case selected after its folder record is put back uses the folder that was just read", async () => {
  const { home, root, project, second } = await sample();
  const caseId = await addCase(root, project.record.containerPath, second.manifest.revisionId);
  const location = [...project.record.containerPath.split("/"), ".cadtree", "branches", `${caseId}.json`];
  const original = await root.readFileBytes(location);
  await root.writeFileBytes(location, bytes("{ damaged"));
  const ui = await open(home);
  await root.writeFileBytes(location, original);
  await selectBranch(ui, caseId);
  await idle(ui);
  assert.doesNotMatch(text(ui), /Connect this case.s working folder/);
  nav(ui, "Changes");
  assert.doesNotMatch(strip(ui)[0], /No working folder connected/);
  await waitForScan(ui);
});

test("the check line on Changes is never blank, and a project that can't be read says so", async () => {
  const { home, root, project } = await sample();
  const ui = await open(home);
  nav(ui, "Changes");
  await waitForScan(ui);
  const location = [...project.record.containerPath.split("/"), ".cadtree", "branches", "branch-main.json"];
  await root.writeFileBytes(location, bytes("{ damaged"));
  await focusWindow(ui);
  await focusWindow(ui);
  assert.match(strip(ui)[0], /No working folder connected/);
  assert.equal(strip(ui)[1], "Not checked yet");
  // Now nothing can be read at all: that is a failure, not "nothing to check".
  home.setHooks({ readPermission: "prompt" });
  await focusWindow(ui);
  assert.match(strip(ui)[1], /Couldn't read the project . Retry/);
});
