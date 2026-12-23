import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { discardAllPaths } from "../app/useDiscardActions";
import { useOperation } from "../app/useOperation";
import { FileConflictError, InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { scanBranchChanges } from "../engine/scanner";
import type { ScanResult } from "../engine/types";
import { scenarioState } from "../../tests/history-data";
import { ChangesCaptureView } from "./ChangesCaptureView";

afterEach(cleanup);

async function savedFolder() {
  const root = new InMemoryFileSystemAdapter("unreadable");
  await root.writeFileBytes(["part.SLDPRT"], new Uint8Array([1]));
  await root.getDirectory(["sub"], { create: true });
  await root.writeFileBytes(["sub", "pin.SLDPRT"], new Uint8Array([2]));
  const scan = await scanBranchChanges(root, "branch-main", null);
  const baseline = {
    revisionId: "rev-1",
    displayNumber: 1,
    files: scan.added,
    directories: scan.directories,
  } as unknown as Parameters<typeof scanBranchChanges>[2];
  return { root, baseline };
}

test("a file that cannot be read is not reported as deleted, and is said in plain words", async () => {
  const { root, baseline } = await savedFolder();
  root.markFileUnreadable(["part.SLDPRT"], "network error");
  const scan = await scanBranchChanges(root, "branch-main", baseline);
  assert.deepEqual(scan.deleted, []);
  assert.deepEqual(scan.errors, [
    { path: "part.SLDPRT", error: "cAdtree could not read this file.", detail: "network error", unreadable: "file" },
  ]);
});

test("nothing inside a folder that cannot be read is reported as deleted", async () => {
  const { root, baseline } = await savedFolder();
  const sub = await root.getDirectory(["sub"], { create: false });
  sub.listEntries = async () => {
    throw new Error("locked");
  };
  const getDirectory = root.getDirectory.bind(root);
  root.getDirectory = async (path, options) => (path.join("/") === "sub" ? sub : getDirectory(path, options));
  const scan = await scanBranchChanges(root, "branch-main", baseline);
  assert.deepEqual(scan.deleted, []);
  assert.deepEqual(scan.deletedDirectories, []);
  assert.equal(scan.errors[0].unreadable, "folder");
  assert.equal(scan.errors[0].error, "cAdtree could not read this folder.");
});

test("Discard all still takes a tracked file that cannot be read, so it is named and not left out", async () => {
  const { root, baseline } = await savedFolder();
  await root.writeFileBytes(["part.SLDPRT"], new Uint8Array([9]));
  await root.writeFileBytes(["sub", "pin.SLDPRT"], new Uint8Array([9]));
  root.markFileUnreadable(["part.SLDPRT"], "network error");
  const scan = await scanBranchChanges(root, "branch-main", baseline);
  assert.deepEqual(discardAllPaths(scan, baseline!), ["part.SLDPRT", "sub/pin.SLDPRT"]);
});

test("Changes never says 'Up to date' or 'No changes' while a file cannot be read", () => {
  const scan: ScanResult = {
    scannedAt: new Date(100_000).toISOString(), branchId: "branch-main", baselineRevisionId: null, baselineDisplayNumber: null,
    added: [], modified: [], deleted: [], unchanged: [], directories: [], addedDirectories: [], deletedDirectories: [],
    errors: [{ path: "part.SLDPRT", error: "cAdtree could not read this file.", detail: "network error", unreadable: "file" }],
    hasChanges: false, canCapture: false, totalBytes: 0, changesSignature: "",
  };
  const ui = render(
    <ChangesCaptureView
      vaultState={scenarioState("single")}
      activeBranchId="branch-main"
      workingFolderName="CAD working"
      vaultFolderName="Vault"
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
  const strip = ui.container.querySelector("[data-scanned-at]")!.textContent!;
  assert.match(strip, /Some files could not be read/);
  assert.doesNotMatch(strip, /Up to date/);
  assert.equal(ui.queryByText(/^No changes since/), null);
  assert.ok(ui.getByText("part.SLDPRT: cAdtree could not read this file."));
  const details = ui.getByText("Technical details").closest("details")!;
  assert.equal(details.open, false);
  assert.match(details.textContent!, /part\.SLDPRT: network error/);
});

test("a failed operation says what happened and what to do, and keeps the technical text", async () => {
  const { result } = renderHook(() => useOperation({ activeTab: "changes" }));
  const fail = async (error: unknown) => {
    await act(async () => {
      await result.current.perform("capture", async () => {
        throw error;
      });
    });
    return result.current.statusBanner!;
  };

  const conflict = await fail(new FileConflictError("Destination conflict: objects/ab/cd.bin"));
  assert.match(conflict.message, /already there\. Nothing was overwritten\..*close it there, then try again/);
  assert.equal(conflict.detail, "Destination conflict: objects/ab/cd.bin");

  for (const error of [new TypeError("network error"), new DOMException("The file could not be read.", "NotReadableError")]) {
    const banner = await fail(error);
    assert.match(banner.message, /could not read a file, so it stopped\. Close your files in other apps/);
    assert.equal(banner.detail, error.message);
  }

  const other = await fail(new Error("The project changed."));
  assert.equal(other.message, "The project changed.");
  assert.equal(other.detail, undefined);
});
