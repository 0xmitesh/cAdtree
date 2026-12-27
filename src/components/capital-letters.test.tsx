import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render, screen } from "@testing-library/react";
import { KeptSpellingsNotice } from "./KeptSpellingsNotice";
import { ChangesCaptureView } from "./ChangesCaptureView";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { initializeProjectVault, openExistingVault } from "../engine/vault-service";
import { captureRevision } from "../engine/revision-service";
import { scanBranchChanges } from "../engine/scanner";

afterEach(cleanup);

test("KeptSpellingsNotice shows both spellings for files and folders and says the name on disk stays", () => {
  render(
    <KeptSpellingsNotice
      fromLabel="V1"
      autoSaved
      spellings={[
        { entry: "folder", diskPath: "parts", wantedPath: "Parts", unchanged: true },
        { entry: "file", diskPath: "parts/arm.prt", wantedPath: "Parts/arm.prt", unchanged: false },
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
  assert.match(notice.textContent ?? "", /contents updated/);
  assert.match(notice.textContent ?? "", /folder name stays on disk/);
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
