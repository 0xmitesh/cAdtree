import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render, waitFor } from "@testing-library/react";
import { ApplyPreviewDialog, type ApplicationController } from "./ApplyPreviewDialog";
import { DiscardDialog, type DiscardController } from "./DiscardDialog";
import { GetVersionDialog } from "./GetVersionDialog";
import { ChangesCaptureView } from "./ChangesCaptureView";
import { scenarioState } from "../../tests/history-data";
import type { ReplacePlan } from "../engine/apply-preview";
import type { FileEntry, ScanResult } from "../engine/types";

afterEach(cleanup);

const entry = (path: string, sha = "1", size = 3): FileEntry => ({
  path,
  sha256: sha.repeat(8),
  size,
  lastModified: 0,
});

const appController = (extra: Partial<ApplicationController> = {}): ApplicationController => ({
  progress: null,
  cancel: () => {},
  applyAndSave: async () => undefined,
  ...extra,
});

test("ApplyPreviewDialog: shows both spellings and suppresses save promises when nothing to do or unsaved", () => {
  const state = scenarioState("branches");
  state.revisions[0].manifest.files = [entry("Bracket.SLDPRT", "a")];
  state.revisions[5].manifest.files = [entry("BRACKET.SLDPRT", "a")];
  state.components = { status: "legacy", revisions: {} };
  const ui = render(
    <ApplyPreviewDialog
      state={state}
      sourceId={state.revisions[0].manifest.revisionId}
      destinationBranchId="branch-main"
      mode="revert"
      application={appController({ unsavedChanges: 1 })}
      onClose={() => {}}
    />,
  );
  const text = ui.getByRole("dialog").textContent!;
  assert.match(text, /BRACKET\.SLDPRT/);
  assert.match(text, /Bracket\.SLDPRT/);
  assert.match(text, /name on disk stays/i);
  assert.match(text, /saved versions match/i);
  assert.doesNotMatch(text, /is saved as a new version/i);
});

test("DiscardDialog: same-bytes spelling only shows calm info notice and no copy/discard promises", async () => {
  const plan: ReplacePlan = {
    mode: "discard",
    projectId: "p",
    sourceRevisionId: "r1",
    destinationRevisionId: "r1",
    baseRevisionId: "r1",
    destinationBranchId: "branch-main",
    reason: "",
    actions: [],
    folderActions: [],
    keptSpellings: [{ onDisk: "BRACKET.SLDPRT", wanted: "Bracket.SLDPRT", sameBytes: true }],
    blockers: [
      'Only A-Z capital letters differ for "BRACKET.SLDPRT" (saved as "Bracket.SLDPRT"). The contents match, so nothing was discarded.',
    ],
    ready: false,
  };
  const controller: DiscardController = {
    review: async () => ({ projectId: "p", branchId: "branch-main", targetRevisionId: "r1", paths: ["BRACKET.SLDPRT"], plan, hash: "h" }),
    discard: async () => undefined,
    progress: null,
    cancel: () => {},
  };
  const ui = render(<DiscardDialog branchId="branch-main" selection="all" caseName="Main" controller={controller} onClose={() => {}} />);
  await waitFor(() => assert.ok(ui.getByText(/Only capital letters differ; nothing to discard\./)));
  assert.equal(ui.queryByRole("alert"), null);
  assert.equal(ui.queryByTestId("discard-copy-line"), null);
  assert.match(ui.getByRole("dialog").textContent!, /contents match/i);
  assert.ok(ui.getByRole("button", { name: "Discard" }).hasAttribute("disabled"));
});

test("DiscardDialog: blocked plan suppresses 'will be discarded' and copy promise", async () => {
  const plan: ReplacePlan = {
    mode: "discard",
    projectId: "p",
    sourceRevisionId: "r1",
    destinationRevisionId: "r1",
    baseRevisionId: "r1",
    destinationBranchId: "branch-main",
    reason: "",
    actions: [{ path: "other.txt", sourceChange: "modified", decision: "use-source", operation: "replace", base: entry("other.txt", "2"), source: entry("other.txt", "1"), before: entry("other.txt", "2"), after: entry("other.txt", "1") }],
    folderActions: [],
    blockers: ["Can't read PART: locked"],
    ready: false,
  };
  const controller: DiscardController = {
    review: async () => ({ projectId: "p", branchId: "branch-main", targetRevisionId: "r1", paths: ["other.txt", "PART"], plan, hash: "h" }),
    discard: async () => undefined,
    progress: null,
    cancel: () => {},
  };
  const ui = render(<DiscardDialog branchId="branch-main" selection="all" caseName="Main" controller={controller} onClose={() => {}} />);
  await waitFor(() => assert.ok(ui.getByText(/Nothing will be discarded yet/)));
  assert.equal(ui.queryByTestId("discard-copy-line"), null);
  assert.doesNotMatch(ui.getByRole("dialog").textContent!, /\d+ changes? will be discarded/);
});

test("GetVersionDialog: shows kept spelling notice when ready and suppresses promises when blocked", async () => {
  const ui = render(
    <GetVersionDialog
      revisionId="r1"
      path="Bracket.SLDPRT"
      progress={null}
      onCancel={() => {}}
      onClose={() => {}}
      controller={{
        check: async () => ({
          projectId: "p",
          branchId: "branch-main",
          revisionId: "r1",
          path: "Bracket.SLDPRT",
          revisionLabel: "V1",
          fromLabel: "V1",
          fromCase: null,
          intoCase: "Main",
          planHash: "h",
          blockers: [],
          hasUnsavedEdits: true,
          keptFolder: "Discarded/2026-12-28 10.00",
          keptSpelling: { onDisk: "BRACKET.SLDPRT", wanted: "Bracket.SLDPRT", sameBytes: false },
        }),
        confirm: async () => {},
        workingFile: () => undefined,
      }}
    />,
  );
  await waitFor(() => assert.match(ui.getByRole("dialog").textContent!, /BRACKET\.SLDPRT/));
  assert.match(ui.getByRole("dialog").textContent!, /keeps its name/i);
  cleanup();

  const blocked = render(
    <GetVersionDialog
      revisionId="r1"
      path="Bracket.SLDPRT"
      progress={null}
      onCancel={() => {}}
      onClose={() => {}}
      controller={{
        check: async () => ({
          projectId: "p",
          branchId: "branch-main",
          revisionId: "r1",
          path: "Bracket.SLDPRT",
          revisionLabel: "V1",
          fromLabel: "V1",
          fromCase: null,
          intoCase: "Main",
          planHash: "h",
          blockers: ["Blocked reason"],
          hasUnsavedEdits: true,
          keptFolder: "Discarded/2026-12-28 10.00",
        }),
        confirm: async () => {},
        workingFile: () => undefined,
      }}
    />,
  );
  await waitFor(() => assert.ok(blocked.getByText("Blocked reason")));
  assert.doesNotMatch(blocked.getByRole("dialog").textContent!, /will show as an unsaved change|will be kept/i);
});

test("ChangesCaptureView: shows plain spelling-only notice when same-bytes A-Z pair remains after Discard all", () => {
  const state = scenarioState("single");
  const scan: ScanResult = {
    scannedAt: new Date().toISOString(),
    branchId: "branch-main",
    baselineRevisionId: "r1",
    baselineDisplayNumber: 1,
    added: [entry("BRACKET.SLDPRT", "a", 10)],
    modified: [],
    deleted: [entry("Bracket.SLDPRT", "a", 10)],
    unchanged: [],
    directories: [],
    addedDirectories: [],
    deletedDirectories: [],
    errors: [],
    hasChanges: true,
    canCapture: true,
    totalBytes: 10,
    changesSignature: "sig",
  };
  const ui = render(
    <ChangesCaptureView
      vaultState={state}
      activeBranchId="branch-main"
      workingFolderName="main"
      vaultFolderName="vault"
      scanResult={scan}
      isScanning={false}
      isCapturing={false}
      progress={null}
      statusBanner={null}
      onScan={async () => {}}
      onCapture={async () => {}}
      onCancelOperation={() => {}}
      onReattachWorkingFolder={async () => {}}
    />,
  );
  const notice = ui.getByTestId("spelling-only-notice").textContent!;
  assert.match(notice, /BRACKET\.SLDPRT/);
  assert.match(notice, /Bracket\.SLDPRT/);
  assert.match(notice, /contents matched at the last scan/i);
  assert.match(notice, /rename .* back to .* in your file manager/i);
});

test("F5: DiscardDialog shows every blocker even when action count is zero alongside a kept spelling", async () => {
  const plan: ReplacePlan = {
    mode: "discard",
    projectId: "p",
    sourceRevisionId: "r1",
    destinationRevisionId: "r1",
    baseRevisionId: "r1",
    destinationBranchId: "branch-main",
    reason: "",
    actions: [],
    folderActions: [],
    keptSpellings: [{ onDisk: "PART", wanted: "Part", sameBytes: true }],
    blockers: ['File/folder clash at "other.txt".'],
    ready: false,
  };
  const controller: DiscardController = {
    review: async () => ({ projectId: "p", branchId: "branch-main", targetRevisionId: "r1", paths: ["PART", "other.txt"], plan, hash: "h" }),
    discard: async () => undefined,
    progress: null,
    cancel: () => {},
  };
  const ui = render(<DiscardDialog branchId="branch-main" selection="all" caseName="Main" controller={controller} onClose={() => {}} />);
  await waitFor(() => assert.ok(ui.getByText('File/folder clash at "other.txt".')));
  assert.equal(ui.queryByText(/There are no unsaved changes to discard/), null);
  assert.equal(ui.queryByText(/Only capital letters differ; nothing to discard/), null);
});

test("F6: Copy says names differ only in capitals (not only capitals differ) when Main has different bytes; Discard heading too", async () => {
  const state = scenarioState("branches");
  const base = state.revisions[1], source = state.revisions[6], dest = state.revisions[5];
  base.manifest.files = [entry("Part", "a")];
  source.manifest.files = [entry("Part", "a")];
  dest.manifest.files = [entry("PART", "b")];
  state.components = { status: "legacy", revisions: {} };
  const ui = render(
    <ApplyPreviewDialog
      state={state}
      sourceId={source.manifest.revisionId}
      destinationBranchId="branch-main"
      mode="merge"
      application={appController()}
      onClose={() => {}}
    />,
  );
  const copyText = ui.getByRole("dialog").textContent!;
  assert.match(copyText, /Names differ only in capital letters/);
  assert.match(copyText, /has no new edit/i);
  assert.match(copyText, /contents differ/i);
  assert.doesNotMatch(copyText, /Only capital letters differ/);
  cleanup();

  const dPlan: ReplacePlan = {
    mode: "discard",
    projectId: "p",
    sourceRevisionId: "r1",
    destinationRevisionId: "r1",
    baseRevisionId: "r1",
    destinationBranchId: "branch-main",
    reason: "",
    actions: [{ path: "PART", sourceChange: "modified", decision: "use-source", operation: "replace", base: entry("PART", "b"), source: entry("PART", "a"), before: entry("PART", "b"), after: entry("PART", "a") }],
    folderActions: [],
    keptSpellings: [{ onDisk: "PART", wanted: "Part", sameBytes: false }],
    blockers: [],
    ready: true,
  };
  const dUi = render(
    <DiscardDialog
      branchId="branch-main"
      selection="all"
      caseName="Main"
      controller={{
        review: async () => ({ projectId: "p", branchId: "branch-main", targetRevisionId: "r1", paths: ["PART"], plan: dPlan, hash: "h" }),
        discard: async () => undefined,
        progress: null,
        cancel: () => {},
      }}
      onClose={() => {}}
    />,
  );
  await waitFor(() => assert.match(dUi.getByRole("dialog").textContent!, /Names differ only in capital letters/));
  assert.doesNotMatch(dUi.getByRole("dialog").textContent!, /Only capital letters differ/);
});

test("F7: ChangesCaptureView advises Confirm rename for tracked projects and omits ID advice for legacy projects", () => {
  const baseProps = (state: ReturnType<typeof scenarioState>) => {
    const scan: ScanResult = {
      scannedAt: new Date().toISOString(),
      branchId: "branch-main",
      baselineRevisionId: "r1",
      baselineDisplayNumber: 1,
      added: [entry("PART", "a", 10)],
      modified: [],
      deleted: [entry("Part", "a", 10)],
      unchanged: [],
      directories: [],
      addedDirectories: [],
      deletedDirectories: [],
      errors: [],
      hasChanges: true,
      canCapture: true,
      totalBytes: 10,
      changesSignature: "sig",
    };
    return render(
      <ChangesCaptureView
        vaultState={state}
        activeBranchId="branch-main"
        workingFolderName="main"
        vaultFolderName="vault"
        scanResult={scan}
        isScanning={false}
        isCapturing={false}
        progress={null}
        statusBanner={null}
        onScan={async () => {}}
        onCapture={async () => {}}
        onCancelOperation={() => {}}
        onReattachWorkingFolder={async () => {}}
      />,
    );
  };
  const tracked = scenarioState("single");
  tracked.components = { status: "available", revisions: {} };
  const tUi = baseProps(tracked);
  assert.match(tUi.getByTestId("spelling-only-notice").textContent!, /Confirm rename/);
  cleanup();

  const legacy = scenarioState("single");
  legacy.components = { status: "legacy", revisions: {} };
  const lUi = baseProps(legacy);
  assert.doesNotMatch(lUi.getByTestId("spelling-only-notice").textContent!, /Confirm rename/);
});
