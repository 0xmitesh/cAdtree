import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import App from "../App";
import { appBusy, currentBranchId, openHomeWorkspace, selectBranch, waitForScan } from "../../tests/app-controls";
import { createHome, createHomeWorkspace } from "../engine/home-service";
import { createManagedBranch, importProject } from "../engine/workspace-service";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { captureRevision } from "../engine/revision-service";
import { openExistingVault } from "../engine/vault-service";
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
  const verifyAll = async () => {
    nav(ui, "Settings");
    const settings = ui.container.querySelector<HTMLElement>(".settings-page")!;
    const section = settings.querySelector<HTMLDetailsElement>("details.settings-troubleshooting")!;
    if (!section.open) fireEvent.click(section.querySelector("summary")!);
    fireEvent.click(within(settings).getByRole("button", { name: "Verify all file contents" }));
    await idle(ui);
  };
  const repair = await damage(manifest(second.manifest.revisionId));
  await verifyAll();
  await waitFor(() => assert.match(text(ui), /This project is read-only\./));
  await repair();
  await verifyAll();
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
