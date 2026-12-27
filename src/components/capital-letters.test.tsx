import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { KeptSpellingsNotice } from "./KeptSpellingsNotice";
import { ApplyPreviewDialog } from "./ApplyPreviewDialog";
import { DiscardDialog } from "./DiscardDialog";
import { ChangesCaptureView } from "./ChangesCaptureView";
import { canMatchRename, MatchRenameDialog } from "./ComponentIdentityControls";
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
        { entry: "file", diskPath: "parts/skip.prt", wantedPath: "Parts/skip.prt", outcome: "unselected" },
        { entry: "file", diskPath: "parts/decide.prt", wantedPath: "Parts/decide.prt", outcome: "needs-decision" },
        { entry: "file", diskPath: "parts/here.prt", wantedPath: "Parts/here.prt", outcome: "changed-here-only" },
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
  assert.match(notice.textContent ?? "", /needs a decision, so nothing is written/);
  assert.match(notice.textContent ?? "", /changed only here, so nothing is written/);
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
  // Finding 5: must NOT claim contents match for a folder holding an edited file.
  assert.equal(screen.queryByTestId("spelling-only-changes"), null);
  assert.ok(screen.getByTestId("changed-spelling-folders"));
  assert.doesNotMatch(screen.getByTestId("changed-spelling-folders").textContent ?? "", /contents match/i);
});

test("Finding 6 & 7: Bring back explains spelling-only gate without Discard, and DiscardDialog shows blockers first", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault", null, { caseInsensitive: true });
  const main = new InMemoryFileSystemAdapter("Main", null, { caseInsensitive: true });
  const folders: Record<string, FileSystemDirectoryAdapter> = { "branch-main": main };
  await main.writeFileText(["Part.SLDPRT"], "v1");
  await initializeProjectVault(main, vault, "GateTest");
  const v1 = await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "V1",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  await main.writeFileText(["Part.SLDPRT"], "v2");
  await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "V2",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  const state = await openExistingVault(vault);
  const { unmount } = render(
    <ApplyPreviewDialog
      state={state}
      sourceId={v1.revision.manifest.revisionId}
      destinationBranchId="branch-main"
      mode="revert"
      onClose={() => {}}
      application={{
        applyAndSave: async () => undefined,
        progress: null,
        cancel: () => {},
        unsavedChanges: 1,
        spellingOnlyUnsaved: true,
        onSaveFirst: () => {},
        discard: {
          review: async () => undefined,
          discard: async () => undefined,
          progress: null,
          cancel: () => {},
        },
      }}
    />,
  );
  assert.match(screen.getByRole("dialog").textContent ?? "", /Discard cannot clear spelling differences/);
  assert.equal(screen.queryByRole("button", { name: "Discard them" }), null);
  assert.ok(screen.getByRole("button", { name: "Save my changes first" }));
  unmount();

  // DiscardDialog with collision blocker and zero actions must show blocker, not "no unsaved changes".
  const { unmount: u2 } = render(
    <DiscardDialog
      branchId="branch-main"
      selection="all"
      caseName="Main"
      onClose={() => {}}
      controller={{
        review: async () => ({
          projectId: state.project.projectId,
          branchId: "branch-main",
          targetRevisionId: v1.revision.manifest.revisionId,
          paths: [],
          hash: "0".repeat(64),
          plan: {
            mode: "discard",
            projectId: state.project.projectId,
            sourceRevisionId: v1.revision.manifest.revisionId,
            destinationRevisionId: v1.revision.manifest.revisionId,
            baseRevisionId: v1.revision.manifest.revisionId,
            destinationBranchId: "branch-main",
            reason: "",
            actions: [],
            folderActions: [],
            keptSpellings: [],
            blockers: ['Both "BRACKET.SLDPRT" and "Bracket.SLDPRT" exist in your working folder.'],
            ready: false,
          },
        }),
        discard: async () => undefined,
        progress: null,
        cancel: () => {},
      }}
    />,
  );
  const text = await screen.findByText(/Nothing can be discarded right now\./);
  assert.ok(text);
  assert.ok(screen.getByText(/Both "BRACKET\.SLDPRT" and "Bracket\.SLDPRT"/));
  assert.equal(screen.queryByText(/no unsaved changes/i), null);
  u2();
});

test("Finding 4: MatchRenameDialog and canMatchRename exclude automatic case-only targets", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault", null, { caseInsensitive: true });
  const main = new InMemoryFileSystemAdapter("Main", null, { caseInsensitive: true });
  const folders: Record<string, FileSystemDirectoryAdapter> = { "branch-main": main };
  await main.writeFileText(["Part.SLDPRT"], "same");
  await main.writeFileText(["Other.SLDPRT"], "other");
  await initializeProjectVault(main, vault, "MatchDialog");
  const v1 = await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "V1",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  await main.removeEntry(["Part.SLDPRT"]);
  await main.writeFileText(["PART.SLDPRT"], "same");
  await main.removeEntry(["Other.SLDPRT"]);
  await main.writeFileText(["NewOther.SLDPRT"], "other");
  const state = await openExistingVault(vault);
  const scan = await scanBranchChanges(main, "branch-main", v1.revision.manifest);
  assert.equal(canMatchRename(state, scan, undefined, "Part.SLDPRT"), false);
  assert.equal(canMatchRename(state, scan, undefined, "Other.SLDPRT"), true);
  render(
    <MatchRenameDialog
      from="Other.SLDPRT"
      scan={scan}
      busy={false}
      onCancel={() => {}}
      onConfirm={() => {}}
    />,
  );
  const options = screen.getAllByRole("option").map((o) => o.getAttribute("value"));
  assert.ok(options.includes("NewOther.SLDPRT"));
  assert.ok(!options.includes("PART.SLDPRT"));
});

test("Finding 6: legacy two-ID case-only rename explains the old limit and never claims contents match", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault", null, { caseInsensitive: true });
  const main = new InMemoryFileSystemAdapter("Main", null, { caseInsensitive: true });
  const folders: Record<string, FileSystemDirectoryAdapter> = { "branch-main": main };
  await main.writeFileText(["Part.SLDPRT"], "v1");
  await initializeProjectVault(main, vault, "LegacyTwoId");
  const v1 = await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "V1",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
  });
  // Use "Treat as a new file" to create the exact legacy two-ID shape (comp-1 on Part, comp-2 on PART).
  await main.removeEntry(["Part.SLDPRT"]);
  await main.writeFileText(["PART.SLDPRT"], "v2");
  const s1 = await openExistingVault(vault);
  const scan = await scanBranchChanges(main, "branch-main", v1.revision.manifest);
  const { createIdentityReview } = await import("../engine/component-identity");
  await captureRevision(main, vault, {
    branchId: "branch-main",
    summary: "V2 separate ID",
    notes: { problem: "", modification: "", observations: "" },
    workingFolders: folders,
    identityReview: createIdentityReview(s1, scan, [], ["PART.SLDPRT"]),
  });
  const state = await openExistingVault(vault);
  render(
    <ApplyPreviewDialog
      state={state}
      sourceId={v1.revision.manifest.revisionId}
      destinationBranchId="branch-main"
      mode="revert"
      onClose={() => {}}
    />,
  );
  const dialogText = screen.getByRole("dialog").textContent ?? "";
  assert.match(dialogText, /An older version of cAdtree recorded these spellings/);
  assert.match(dialogText, /Can't bring back V1: 1 file is blocked\./);
  assert.doesNotMatch(dialogText, /already matches V1/i);
  assert.doesNotMatch(dialogText, /contents already match V1/i);
  assert.doesNotMatch(dialogText, /Main's files will match V1/i);
});
