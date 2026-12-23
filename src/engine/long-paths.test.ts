// The browser can read a file whose full path it cannot write. A plan that would
// write one is refused before the first write, instead of stopping halfway.
import test from "node:test";
import assert from "node:assert/strict";
import {
  InMemoryFileSystemAdapter,
  type FileSystemDirectoryAdapter,
} from "./fs-adapter";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import {
  prepareApplyPreview,
  buildApplyPreview,
  buildReplacePlan,
} from "./apply-preview";
import { applicationReview, scanForReplace } from "./application-service";
import { branchApplications } from "./application-records";
import { getBranchBaseline } from "./branch-state";
import { joinAddress, unwritablePaths } from "./path-limits";
import { readVerifiedInventory, inventorySignature } from "./copy-service";
import { applyReviewed } from "./fixtures";

const notes = { problem: "", modification: "Saved", observations: "" };
const MAIN = "branch-main";
const PATH = "Parts/Long collar.SLDPRT";

/** A Windows address that gives `relative` a full path of exactly `length` characters. */
const addressFor = (relative: string, length: number) =>
  `C:\\${"h".repeat(length - "C:\\".length - 1 - relative.length)}`;
const inventory = async (dir: FileSystemDirectoryAdapter) =>
  inventorySignature(await readVerifiedInventory(dir));

test("unwritablePaths uses the measured limits and leaves an unknown address unchecked", () => {
  const found = (address: string | undefined, folder = false) =>
    unwritablePaths(address, folder ? [] : [PATH], folder ? [PATH] : []);
  assert.deepEqual(found(undefined), []);
  assert.deepEqual(found(addressFor(PATH, 252)), []);
  assert.deepEqual(found(addressFor(PATH, 253)), [{ path: PATH, length: 253, max: 252 }]);
  assert.deepEqual(found(addressFor(PATH, 247), true), []);
  assert.deepEqual(found(addressFor(PATH, 248), true), [{ path: PATH, length: 248, max: 247 }]);
  const posix = (length: number) => `/${"h".repeat(length - 2 - PATH.length)}`;
  assert.deepEqual(found(posix(1016)), []);
  assert.deepEqual(found(posix(1017)), [{ path: PATH, length: 1017, max: 1016 }]);
});

/** V1 holds "one", V2 (the latest, and on disk) holds "two", both at PATH. */
async function fixture(length: number) {
  const vault = new InMemoryFileSystemAdapter("Vault"),
    main = new InMemoryFileSystemAdapter("Main");
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await initializeProjectVault(main, vault, "Long paths");
  const save = async (text: string) => {
    await main.writeFileText(PATH.split("/"), text);
    return (
      await captureRevision(main, vault, {
        branchId: MAIN,
        summary: text,
        notes,
        workingFolders: folders,
      })
    ).revision.manifest.revisionId;
  };
  const v1 = await save("one");
  await save("two");
  const address = addressFor(PATH, length);
  main.setAddress(address);
  // Chrome throws this when it swaps a file in at 253 characters or more.
  if (length >= 253)
    main.simulateFailureAt(
      joinAddress(address, PATH),
      new DOMException("Too long", "InvalidStateError"),
    );
  const bringBack = async (workingAddress?: string) => {
    const prepared = prepareApplyPreview(await openExistingVault(vault), v1, MAIN, "revert");
    if (prepared.status !== "available") throw new Error(prepared.reason);
    const choices = { [PATH]: { selected: true, decision: "use-source" as const } };
    const plan = buildApplyPreview(prepared.context, choices, "Bring back V1", workingAddress);
    return { plan, review: applicationReview(plan, choices) };
  };
  return { vault, main, folders, v1, address, bringBack };
}

test("Bring back refuses a path too long to write before anything is written", async () => {
  const f = await fixture(253);
  const refusal = `"${PATH}" has a full path of 253 characters, longer than the 252 this computer can write. cAdtree only changes what it can write back, so nothing was changed. Use "Export a copy" to put V1 in a folder with a shorter path, or move your cAdtree home closer to the drive.`;
  assert.deepEqual((await f.bringBack(f.address)).plan.blockers, [refusal]);
  const before = await inventory(f.main);
  // A review made without the address is refused by the engine itself.
  const { review } = await f.bringBack();
  await assert.rejects(
    applyReviewed(f.vault, review, { workingFolders: f.folders }),
    { message: refusal },
  );
  assert.equal(await inventory(f.main), before);
  assert.deepEqual(branchApplications(await openExistingVault(f.vault), MAIN), []);
});

test("Bring back still writes the longest path this computer allows", async () => {
  const f = await fixture(252);
  const { plan, review } = await f.bringBack(f.address);
  assert.deepEqual(plan.blockers, []);
  await applyReviewed(f.vault, review, { workingFolders: f.folders });
  assert.equal(await f.main.readFileText(PATH.split("/")), "one");
});

test("Discard and Get this version refuse the same path", async () => {
  const f = await fixture(253);
  const replace = async (mode: "discard" | "restore-file") => {
    const state = await openExistingVault(f.vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    return buildReplacePlan(
      state,
      await scanForReplace(f.main, MAIN, baseline),
      mode === "discard" ? baseline.revisionId : f.v1,
      [PATH],
      mode,
      f.address,
    ).blockers;
  };
  const start = `"${PATH}" has a full path of 253 characters, longer than the 252 this computer can write. cAdtree only changes what it can write back, so nothing was changed.`;
  assert.deepEqual(await replace("restore-file"), [
    `${start} Use "Export a copy" to put that version in a folder with a shorter path, or move your cAdtree home closer to the drive.`,
  ]);
  f.main.setAddress(undefined); // the CAD app writes what the browser cannot
  await f.main.writeFileText(PATH.split("/"), "unsaved");
  f.main.setAddress(f.address);
  assert.deepEqual(await replace("discard"), [
    `${start} Discard your other changes one file at a time, or move your cAdtree home closer to the drive.`,
  ]);
});
