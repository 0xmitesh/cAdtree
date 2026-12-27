import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { KeptSpellingsNotice } from "./KeptSpellingsNotice";
import { ApplyPreviewDialog } from "./ApplyPreviewDialog";
import { ChangesCaptureView } from "./ChangesCaptureView";
import { createDesignBranch } from "../engine/branch-service";
import { InMemoryFileSystemAdapter, type FileSystemDirectoryAdapter } from "../engine/fs-adapter";
import { initializeProjectVault, openExistingVault } from "../engine/vault-service";
import { captureRevision } from "../engine/revision-service";
import { scanBranchChanges } from "../engine/scanner";

afterEach(cleanup);

test("KeptSpellingsNotice shows honest wording for every outcome", () => {
  render(
    <KeptSpellingsNotice
      fromLabel="V1"
      autoSaved
      spellings={[
        { entry: "folder", diskPath: "parts", wantedPath: "Parts", outcome: "folder-kept" },
        { entry: "file", diskPath: "parts/arm.prt", wantedPath: "Parts/arm.prt", outcome: "updated" },
        { entry: "file", diskPath: "parts/same.prt", wantedPath: "Parts/same.prt", outcome: "matches" },
        { entry: "file", diskPath: "parts/skip.prt", wantedPath: "Parts/skip.prt", outcome: "not-written" },
        { entry: "file", diskPath: "parts/lock.prt", wantedPath: "Parts/lock.prt", outcome: "blocked" },
      ]}
    />,
  );
  const notice = screen.getByTestId("kept-spellings");
  assert.match(notice.textContent ?? "", /Names kept as they are on disk/);
  assert.match(notice.textContent ?? "", /parts\//);
  assert.match(notice.textContent ?? "", /Parts\//);
  assert.match(notice.textContent ?? "", /parts\/arm\.prt/);
  assert.match(notice.textContent ?? "", /Parts\/arm\.prt/);
  assert.match(notice.textContent ?? "", /version saved afterwards records the names on disk/i);
  assert.match(notice.textContent ?? "", /folder name stays on disk/);
  assert.match(notice.textContent ?? "", /contents updated/);
  assert.match(notice.textContent ?? "", /contents already match; nothing written/);
  assert.match(notice.textContent ?? "", /not selected, so nothing is written/);
  assert.match(notice.textContent ?? "", /blocked, so nothing is written/);
});

test("ApplyPreviewDialog shows not selected (not already match) when a differing case-only file is unticked or Keep mine", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault", null, { caseInsensitive: true });
  const main = new InMemoryFileSystemAdapter("Main", null, { caseInsensitive: true });
  const folders: Record<string, FileSystemDirectoryAdapter> = { "branch-main": main };
  await main.writeFileText(["Bracket.SLDPRT"], "base");
  await main.writeFileText(["other.txt"], "o1");
  await initializeProjectVault(main, vault, "CopyDialogSpelling");
  const base = await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "Base",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  const branch = await createDesignBranch({
    vaultDir: vault,
    destinationParent: new InMemoryFileSystemAdapter("Cases", null, { caseInsensitive: true }),
    workingFolders: folders,
    sourceRevisionId: base.revision.manifest.revisionId,
    name: "Lighter",
    reason: "",
  });
  folders[branch.branch.branchId] = branch.workingDir;
  await branch.workingDir.removeEntry(["Bracket.SLDPRT"]);
  await branch.workingDir.writeFileText(["BRACKET.SLDPRT"], "case edit");
  await branch.workingDir.writeFileText(["other.txt"], "o2");
  const caseSave = await captureRevision(branch.workingDir, vault, {
    branchId: branch.branch.branchId,
    summary: "Case edit",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: { ...folders, [branch.branch.branchId]: branch.workingDir },
  });

  // Unticked state on Copy files.
  const state1 = await openExistingVault(vault);
  const { unmount } = render(
    <ApplyPreviewDialog
      state={state1}
      sourceId={caseSave.revision.manifest.revisionId}
      destinationBranchId="branch-main"
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Copy Bracket.SLDPRT" }));
  const untickedNotice = screen.getByTestId("kept-spellings").textContent ?? "";
  assert.match(untickedNotice, /not selected, so nothing is written/);
  assert.doesNotMatch(untickedNotice, /contents already match/);
  unmount();

  // Conflict state: Keep mine.
  await main.writeFileText(["Bracket.SLDPRT"], "main edit");
  await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "Main edit",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  const state2 = await openExistingVault(vault);
  render(
    <ApplyPreviewDialog
      state={state2}
      sourceId={caseSave.revision.manifest.revisionId}
      destinationBranchId="branch-main"
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Keep mine" }));
  const keepMineNotice = screen.getByTestId("kept-spellings").textContent ?? "";
  assert.match(keepMineNotice, /not selected, so nothing is written/);
  assert.doesNotMatch(keepMineNotice, /contents already match/);
});

test("ChangesCaptureView shows spelling-only differences honestly without Discard all (Gap A)", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault", null, { caseInsensitive: true });
  const main = new InMemoryFileSystemAdapter("Main", null, { caseInsensitive: true });
  const folders = { "branch-main": main };
  await main.writeFileText(["Bracket.SLDPRT"], "same");
  await initializeProjectVault(main, vault, "Spelling");
  const saved = await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "V1",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  await main.removeEntry(["Bracket.SLDPRT"]);
  await main.writeFileText(["BRACKET.SLDPRT"], "same");
  const state = await openExistingVault(vault);
  const scan = await scanBranchChanges(main, "branch-main", saved.revision.manifest);

  render(
    <ChangesCaptureView
      vaultState={state}
      activeBranchId="branch-main"
      workingFolderName="Main"
      vaultFolderName="vault"
      scanResult={scan}
      isScanning={false}
      isCapturing={false}
      progress={null}
      onScan={async () => {}}
      onReattachWorkingFolder={async () => {}}
      onCapture={async () => {}}
      onCancelOperation={() => {}}
      statusBanner={null}
      discard={{
        review: async () => undefined,
        discard: async () => undefined,
        progress: null,
        cancel: () => {},
      }}
    />,
  );
  const notice = screen.getByTestId("spelling-only-changes");
  assert.match(notice.textContent ?? "", /Only capital letters differ/);
  assert.match(notice.textContent ?? "", /BRACKET\.SLDPRT/);
  assert.match(notice.textContent ?? "", /Bracket\.SLDPRT/);
  assert.match(notice.textContent ?? "", /file manager/i);
  assert.match(notice.textContent ?? "", /save a version/i);
  assert.equal(screen.queryByRole("button", { name: "Discard all…" }), null);
  assert.match(screen.getByText(/0 changed files/).textContent ?? "", /1 spelling difference/);
});

test("ChangesCaptureView shows a modified case-only rename as one Modified row (Gap B)", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault", null, { caseInsensitive: true });
  const main = new InMemoryFileSystemAdapter("Main", null, { caseInsensitive: true });
  const folders = { "branch-main": main };
  await main.writeFileText(["Parts", "Bracket.SLDPRT"], "v1");
  await initializeProjectVault(main, vault, "Spelling");
  const saved = await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "V1",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  await main.removeEntry(["Parts"], { recursive: true });
  await main.writeFileText(["parts", "bracket.sldprt"], "v2 edited");
  const state = await openExistingVault(vault);
  const scan = await scanBranchChanges(main, "branch-main", saved.revision.manifest);

  render(
    <ChangesCaptureView
      vaultState={state}
      activeBranchId="branch-main"
      workingFolderName="Main"
      vaultFolderName="vault"
      scanResult={scan}
      isScanning={false}
      isCapturing={false}
      progress={null}
      onScan={async () => {}}
      onReattachWorkingFolder={async () => {}}
      onCapture={async () => {}}
      onCancelOperation={() => {}}
      statusBanner={null}
      discard={{
        review: async () => undefined,
        discard: async () => undefined,
        progress: null,
        cancel: () => {},
      }}
    />,
  );
  assert.ok(screen.getByText(/1 changed file/));
  assert.ok(screen.getByText("parts/bracket.sldprt"));
  assert.ok(screen.getByText(/Saved as Parts\/Bracket\.SLDPRT \(only capital letters differ\)/));
  assert.ok(screen.getByRole("button", { name: "Discard all…" }));
  assert.equal(screen.getByText("Added 0").textContent, "Added 0");
  assert.equal(screen.getByText("Deleted 0").textContent, "Deleted 0");
  assert.equal(screen.getByText("Modified 1").textContent, "Modified 1");
});
