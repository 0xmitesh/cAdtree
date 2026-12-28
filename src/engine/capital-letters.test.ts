// Option D: when only capital letters differ between a saved version and disk,
// Bring back, Copy files, Discard and Get this version write file contents into
// the spelling already on disk (no renames, no temp names, no second folders),
// surface both spellings in review, keep component identity for unambiguous
// case-only hand renames, and still recover interrupted operations (including
// ones recorded by the older app version). Ambiguous collisions stay blocked.
import test from "node:test";
import assert from "node:assert/strict";
import {
  InMemoryFileSystemAdapter,
  RealFileSystemAdapter,
  type FileSystemDirectoryAdapter,
} from "./fs-adapter";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import { createDesignBranch } from "./branch-service";
import {
  prepareApplyPreview,
  buildApplyPreview,
  buildReplacePlan,
  replacePlanHash,
} from "./apply-preview";
import {
  applyAndSave,
  applicationReview,
  createEventFolder,
  recoverApplication,
  replaceWorkingFiles,
  scanForReplace,
} from "./application-service";
import {
  appendApplicationEvent,
  applicationPath,
  applicationPlanPath,
  applicationStagedPath,
  branchApplications,
  changedActions,
  sealApplication,
  type ApplicationEventKind,
  type ApplicationRecord,
} from "./application-records";
import { getBranchBaseline } from "./branch-state";
import { classifyScanCaseChanges } from "./case-paths";
import { hashString } from "./hash";
import { readVerifiedInventory, inventorySignature } from "./copy-service";
import { scanBranchChanges } from "./scanner";
import { createReferenceReview, importReferenceAttachment } from "./references";
import { layoutRevisions } from "../history/layout";
import { fileHistory } from "../history/file-history";
import { applyReviewed } from "./fixtures";
import { REAL_LIMITS } from "./path-limits";

const notes = { problem: "", modification: "Saved", observations: "" };
const MAIN = "branch-main";

const inventory = async (dir: FileSystemDirectoryAdapter) =>
  inventorySignature(await readVerifiedInventory(dir));
const write = (dir: FileSystemDirectoryAdapter, path: string, text: string) =>
  dir.writeFileText(path.split("/"), text);
const mem = (name: string, caseInsensitive: boolean) =>
  new InMemoryFileSystemAdapter(name, null, { caseInsensitive });
/** Renames a file or a whole top folder the way a file manager would. */
async function replace(
  dir: FileSystemDirectoryAdapter,
  from: string,
  to: string,
  text: string,
) {
  await dir.removeEntry([from.split("/")[0]], { recursive: true });
  await write(dir, to, text);
}

/** V1 holds `older` ("older bytes"), V2 (latest, on disk) holds `newer` ("newer bytes"). */
async function renamed(
  older: string,
  newer: string,
  options: { caseInsensitive?: boolean; newerText?: string; olderText?: string } = {},
) {
  const ci = options.caseInsensitive ?? false;
  const project = mem("Project", ci);
  const vault = await project.getDirectory(["vault"], { create: true });
  const working = await project.getDirectory(["working"], { create: true });
  const main = await working.getDirectory(["main"], { create: true });
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, older, options.olderText ?? "older bytes");
  await write(main, "other.txt", "o1");
  await initializeProjectVault(main, vault, "Capitals");
  const save = async (summary: string) =>
    (
      await captureRevision(main, vault, {
        branchId: MAIN,
        summary,
        notes,
        workingFolders: folders,
      })
    ).revision.manifest.revisionId;
  const v1 = await save("First");
  await replace(main, older, newer, options.newerText ?? "newer bytes");
  await write(main, "other.txt", "o2");
  const v2 = await save("Second");
  const bringBack = async () => {
    const prepared = prepareApplyPreview(
      await openExistingVault(vault),
      v1,
      MAIN,
      "revert",
    );
    if (prepared.status !== "available") throw new Error(prepared.reason);
    const choices = Object.fromEntries(
      prepared.context.rows
        .filter((row) => row.kind === "available")
        .map((row) => [
          row.path,
          { selected: true, decision: "use-source" as const },
        ]),
    );
    const plan = buildApplyPreview(prepared.context, choices, "Bring back V1");
    return { plan, review: applicationReview(plan, choices), context: prepared.context };
  };
  return { project, vault, main, folders, v1, v2, save, bringBack };
}

const cases: [string, string, string, string, string][] = [
  // label, V1 path, V2 path (on disk), outermost disk spelling, outermost V1 spelling
  ["a file", "Bracket.SLDPRT", "BRACKET.SLDPRT", "BRACKET.SLDPRT", "Bracket.SLDPRT"],
  ["a file, the other way", "BRACKET.SLDPRT", "bracket.sldprt", "bracket.sldprt", "BRACKET.SLDPRT"],
  ["a file in folders", "Parts/Sub/Arm.prt", "Parts/Sub/arm.prt", "Parts/Sub/arm.prt", "Parts/Sub/Arm.prt"],
  ["a parent folder", "Parts/arm.prt", "parts/arm.prt", "parts", "Parts"],
  ["a deeper folder", "Parts/Sub/arm.prt", "Parts/sub/arm.prt", "Parts/sub", "Parts/Sub"],
];

test("InMemoryFileSystemAdapter models case-insensitive and case-sensitive disks faithfully", async () => {
  const insensitive = mem("NTFS", true);
  await write(insensitive, "Parts/Bracket.SLDPRT", "one");
  assert.equal(await insensitive.readFileText(["parts", "bracket.sldprt"]), "one");
  assert.equal(await insensitive.hasFile(["PARTS", "BRACKET.SLDPRT"]), true);
  assert.equal(await insensitive.hasDirectory(["parts"]), true);
  await insensitive.writeFileText(["parts", "bracket.sldprt"], "two");
  const rootEntries = await insensitive.listEntries();
  assert.deepEqual(rootEntries.map((e) => e.name), ["Parts"]);
  const partsEntries = await (await insensitive.getDirectory(["parts"])).listEntries();
  assert.deepEqual(partsEntries.map((e) => e.name), ["Bracket.SLDPRT"]);
  assert.equal(await insensitive.readFileText(["Parts", "Bracket.SLDPRT"]), "two");
  await assert.rejects(
    insensitive.writeFileText(["parts", "BRACKET.SLDPRT"], "x", { exclusive: true }),
    /Destination conflict/,
  );

  const sensitive = mem("ext4", false);
  await write(sensitive, "Parts/Bracket.SLDPRT", "one");
  await write(sensitive, "parts/bracket.sldprt", "two");
  assert.deepEqual(
    (await sensitive.listEntries()).map((e) => e.name).sort(),
    ["Parts", "parts"],
  );
  assert.equal(await sensitive.readFileText(["Parts", "Bracket.SLDPRT"]), "one");
  assert.equal(await sensitive.readFileText(["parts", "bracket.sldprt"]), "two");
  // Exclusive writes still enforce cross-platform case-insensitive collisions.
  await assert.rejects(
    sensitive.writeFileText(["Parts", "BRACKET.SLDPRT"], "x", { exclusive: true }),
    /Destination conflict/,
  );
});

for (const diskMode of [true, false]) {
  const diskLabel = diskMode ? "case-insensitive disk" : "case-sensitive disk";

  test(`Bring back restores contents and keeps disk spelling (${diskLabel})`, async () => {
    for (const [label, older, newer, diskSpell, wantedSpell] of cases) {
      const f = await renamed(older, newer, { caseInsensitive: diskMode });
      const { plan, review } = await f.bringBack();
      assert.equal(plan.ready, true, `${diskLabel} / ${label}: ${plan.blockers.join(" ")}`);
      assert.ok(
        plan.keptSpellings.some((s) => s.diskPath === diskSpell && s.wantedPath === wantedSpell),
        `${diskLabel} / ${label}: ${JSON.stringify(plan.keptSpellings)}`,
      );
      assert.deepEqual(plan.folderActions, [], `${diskLabel} / ${label}: no folder create/remove`);
      const saved = await applyAndSave(f.vault, review, { workingFolders: f.folders });
      assert.equal(saved.status, "saved", `${diskLabel} / ${label}`);
      // Disk spelling is preserved, bytes are restored, no duplicate entries.
      assert.equal(await f.main.readFileText(newer.split("/")), "older bytes", `${diskLabel} / ${label}`);
      const inv = await readVerifiedInventory(f.main);
      assert.ok(inv.files.some((file) => file.path === newer), `${diskLabel} / ${label}`);
      assert.ok(!inv.files.some((file) => file.path === older), `${diskLabel} / ${label}`);
      // Auto-saved version records what is actually on disk.
      assert.ok(saved.revision.manifest.files.some((file) => file.path === newer));
      assert.ok(!saved.revision.manifest.files.some((file) => file.path === older));
      // Component identity stays intact across the bring-back save.
      const state = await openExistingVault(f.vault);
      assert.equal(state.components?.status, "available");
      const v1Id = state.components!.revisions[f.v1].files.find((x) => x.path === older)!.componentId;
      const v3Id = state.components!.revisions[saved.revision.manifest.revisionId].files.find((x) => x.path === newer)!.componentId;
      assert.equal(v3Id, v1Id, `${diskLabel} / ${label}: componentId preserved`);
    }
  });

  test(`Bring back with identical bytes writes nothing and lists both spellings (${diskLabel})`, async () => {
    const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT", {
      caseInsensitive: diskMode,
      olderText: "same bytes",
      newerText: "same bytes",
    });
    const { plan } = await f.bringBack();
    assert.equal(plan.ready, true);
    assert.deepEqual(
      plan.actions.map((a) => a.path),
      ["other.txt"],
    );
    assert.ok(
      plan.keptSpellings.some(
        (s) => s.diskPath === "BRACKET.SLDPRT" && s.wantedPath === "Bracket.SLDPRT" && s.outcome === "matches",
      ),
    );
  });

  test(`Copy files restores contents into destination spelling (${diskLabel})`, async () => {
    for (const [label, destPath, casePath, wantedSpell, diskSpell] of cases) {
      const vault = mem("Vault", diskMode),
        main = mem("Main", diskMode);
      const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
      await write(main, destPath, "one");
      await write(main, "other.txt", "o1");
      await initializeProjectVault(main, vault, "Capitals");
      const first = await captureRevision(main, vault, {
        branchId: MAIN,
        summary: "First",
        notes,
        workingFolders: folders,
      });
      const created = await createDesignBranch({
        vaultDir: vault,
        destinationParent: mem("Cases", diskMode),
        workingFolders: folders,
        sourceRevisionId: first.revision.manifest.revisionId,
        name: "Lighter",
        reason: "",
      });
      await replace(created.workingDir, destPath, casePath, "two");
      await write(created.workingDir, "other.txt", "o2");
      const saved = await captureRevision(created.workingDir, vault, {
        branchId: created.branch.branchId,
        summary: "Capitals",
        notes,
        workingFolders: { ...folders, [created.branch.branchId]: created.workingDir },
      });
      const prepared = prepareApplyPreview(
        await openExistingVault(vault),
        saved.revision.manifest.revisionId,
        MAIN,
      );
      if (prepared.status !== "available") throw new Error(prepared.reason);
      const choices = Object.fromEntries(
        prepared.context.rows
          .filter((row) => row.kind === "available")
          .map((row) => [row.path, { selected: true, decision: "use-source" as const }]),
      );
      const plan = buildApplyPreview(prepared.context, choices, "");
      assert.equal(plan.ready, true, `${diskLabel} / ${label}: ${plan.blockers.join(" ")}`);
      assert.ok(
        plan.keptSpellings.some((s) => s.diskPath === diskSpell && s.wantedPath === wantedSpell),
        `${diskLabel} / ${label}: ${JSON.stringify(plan.keptSpellings)}`,
      );
      const applied = await applyAndSave(vault, applicationReview(plan, choices), {
        workingFolders: { ...folders, [created.branch.branchId]: created.workingDir },
      });
      assert.equal(applied.status, "saved", `${diskLabel} / ${label}`);
      assert.equal(await main.readFileText(destPath.split("/")), "two");
      assert.equal(await main.readFileText(["other.txt"]), "o2");
      const inv = await readVerifiedInventory(main);
      assert.ok(inv.files.some((file) => file.path === destPath));
      assert.ok(!inv.files.some((file) => file.path === casePath));
    }
  });

  test(`Copy files adding a new file inside a differently-cased folder keeps disk folder and componentId (${diskLabel})`, async () => {
    const vault = mem("Vault", diskMode),
      main = mem("Main", diskMode);
    const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
    await write(main, "Parts/arm.prt", "one");
    await initializeProjectVault(main, vault, "Capitals");
    const first = await captureRevision(main, vault, {
      branchId: MAIN,
      summary: "First",
      notes,
      workingFolders: folders,
    });
    const created = await createDesignBranch({
      vaultDir: vault,
      destinationParent: mem("Cases", diskMode),
      workingFolders: folders,
      sourceRevisionId: first.revision.manifest.revisionId,
      name: "Lighter",
      reason: "",
    });
    await replace(created.workingDir, "Parts/arm.prt", "parts/arm.prt", "one");
    await write(created.workingDir, "parts/new.prt", "brand new");
    const caseSave = await captureRevision(created.workingDir, vault, {
      branchId: created.branch.branchId,
      summary: "Add inside parts",
      notes,
      workingFolders: { ...folders, [created.branch.branchId]: created.workingDir },
    });
    const prepared = prepareApplyPreview(
      await openExistingVault(vault),
      caseSave.revision.manifest.revisionId,
      MAIN,
    );
    if (prepared.status !== "available") throw new Error(prepared.reason);
    const choices = Object.fromEntries(
      prepared.context.rows
        .filter((row) => row.kind === "available")
        .map((row) => [row.path, { selected: true, decision: "use-source" as const }]),
    );
    const plan = buildApplyPreview(prepared.context, choices, "");
    assert.equal(plan.ready, true, plan.blockers.join(" "));
    assert.deepEqual(plan.folderActions, []);
    const applied = await applyAndSave(vault, applicationReview(plan, choices), {
      workingFolders: { ...folders, [created.branch.branchId]: created.workingDir },
    });
    assert.equal(applied.status, "saved");
    assert.equal(await main.readFileText(["Parts", "new.prt"]), "brand new");
    assert.deepEqual(
      (await main.listEntries()).map((e) => e.name),
      ["Parts"],
    );
    const state = await openExistingVault(vault);
    assert.equal(state.components?.status, "available");
    const srcComp = state.components!.revisions[caseSave.revision.manifest.revisionId].files.find(
      (x) => x.path === "parts/new.prt",
    )!.componentId;
    const dstComp = state.components!.revisions[applied.revision.manifest.revisionId].files.find(
      (x) => x.path === "Parts/new.prt",
    )!.componentId;
    assert.equal(dstComp, srcComp);
  });

  test(`Discard restores contents, keeps disk spelling, and handles Gap A honestly (${diskLabel})`, async () => {
    for (const [label, saved, onDisk, diskSpell, wantedSpell] of cases) {
      const f = await renamed("unrelated.txt", saved, {
        caseInsensitive: diskMode,
        newerText: "saved bytes",
      });
      await replace(f.main, saved, onDisk, "edited bytes");
      await write(f.main, "other.txt", "other edited");
      const state = await openExistingVault(f.vault);
      const baseline = getBranchBaseline(state, MAIN)!;
      const scan = await scanForReplace(f.main, MAIN, baseline);
      const paths = [
        ...new Set([
          ...scan.added.map((file) => file.path),
          ...scan.modified.map((m) => m.current.path),
          ...scan.deleted.map((file) => file.path),
          ...scan.addedDirectories,
          ...scan.deletedDirectories,
        ]),
      ];
      const plan = buildReplacePlan(state, scan, baseline.revisionId, paths);
      assert.equal(plan.ready, true, `${diskLabel} / ${label}: ${plan.blockers.join(" ")}`);
      assert.ok(
        plan.keptSpellings.some((s) => s.diskPath === diskSpell && s.wantedPath === wantedSpell),
        `${diskLabel} / ${label}: ${JSON.stringify(plan.keptSpellings)}`,
      );
      assert.deepEqual(plan.folderActions, [], `${diskLabel} / ${label}: no folder create/remove`);
      const res = await replaceWorkingFiles(f.vault, f.project, {
        mode: "discard",
        projectId: state.project.projectId,
        branchId: MAIN,
        targetRevisionId: baseline.revisionId,
        paths,
        expectedPlanHash: replacePlanHash(plan),
        workingFolders: f.folders,
      });
      assert.equal(res.operation.status, "done");
      assert.equal(await f.main.readFileText(onDisk.split("/")), "saved bytes", label);
      assert.equal(await f.main.readFileText(["other.txt"]), "o2", label);
      assert.ok(res.keptAs, label);
      const keptDir = await f.project.getDirectory(res.keptAs!.split("/"));
      assert.equal(await keptDir.readFileText(onDisk.split("/")), "edited bytes", label);

      // Gap A: rescan afterwards classifies the spelling difference separately,
      // with zero confusing Added/Deleted files or folders.
      const afterScan = await scanBranchChanges(f.main, MAIN, baseline);
      const classified = classifyScanCaseChanges(afterScan);
      assert.deepEqual(classified.added, [], `${diskLabel} / ${label}`);
      assert.deepEqual(classified.deleted, [], `${diskLabel} / ${label}`);
      assert.deepEqual(classified.modifiedWithSpelling, [], `${diskLabel} / ${label}`);
      assert.deepEqual(classified.addedDirectories, [], `${diskLabel} / ${label}`);
      assert.deepEqual(classified.deletedDirectories, [], `${diskLabel} / ${label}`);
      assert.equal(classified.spellingOnlyFiles.length, 1, `${diskLabel} / ${label}`);
      assert.equal(classified.spellingOnlyFiles[0].to, onDisk);
      assert.equal(classified.spellingOnlyFiles[0].from, saved);
    }
  });

  test(`Discard on spelling-only difference writes nothing and explains plainly (${diskLabel})`, async () => {
    const f = await renamed("unrelated.txt", "Bracket.SLDPRT", {
      caseInsensitive: diskMode,
      newerText: "saved bytes",
    });
    await replace(f.main, "Bracket.SLDPRT", "BRACKET.SLDPRT", "saved bytes");
    const state = await openExistingVault(f.vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    const scan = await scanForReplace(f.main, MAIN, baseline);
    const plan = buildReplacePlan(state, scan, baseline.revisionId, [
      "BRACKET.SLDPRT",
      "Bracket.SLDPRT",
    ]);
    assert.equal(plan.ready, false);
    assert.ok(plan.blockers.some((b) => /contents already match/i.test(b)));
    assert.ok(plan.blockers.some((b) => /file manager/i.test(b)));
    assert.ok(plan.keptSpellings.some((s) => s.diskPath === "BRACKET.SLDPRT" && s.wantedPath === "Bracket.SLDPRT" && s.outcome === "matches"));
  });

  test(`Get this version restores contents into disk spelling and keeps identity (${diskLabel})`, async () => {
    for (const [label, older, newer, diskSpell, wantedSpell] of cases) {
      const f = await renamed(older, newer, { caseInsensitive: diskMode });
      const state = await openExistingVault(f.vault);
      const scan = await scanForReplace(f.main, MAIN, getBranchBaseline(state, MAIN)!);
      const plan = buildReplacePlan(state, scan, f.v1, [older], "restore-file");
      assert.equal(plan.ready, true, `${diskLabel} / ${label}: ${plan.blockers.join(" ")}`);
      assert.ok(
        plan.keptSpellings.some((s) => s.diskPath === diskSpell && s.wantedPath === wantedSpell),
        `${diskLabel} / ${label}: ${JSON.stringify(plan.keptSpellings)}`,
      );
      const res = await replaceWorkingFiles(f.vault, f.project, {
        mode: "restore-file",
        projectId: state.project.projectId,
        branchId: MAIN,
        targetRevisionId: f.v1,
        paths: [older],
        expectedPlanHash: replacePlanHash(plan),
        workingFolders: f.folders,
      });
      assert.equal(res.operation.status, "done");
      assert.equal(await f.main.readFileText(newer.split("/")), "older bytes", label);
      const inv = await readVerifiedInventory(f.main);
      assert.ok(inv.files.some((file) => file.path === newer), label);
      assert.ok(!inv.files.some((file) => file.path === older), label);
    }
  });
}

test("cases that stay blocked: colliding entries on disk or in a saved version, and file/folder clash", async () => {
  // 1. Two entries on disk differing only in capitals (case-sensitive disk).
  const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT", { caseInsensitive: false });
  await write(f.main, "Bracket.SLDPRT", "both on disk");
  const state = await openExistingVault(f.vault);
  const scan = await scanForReplace(f.main, MAIN, getBranchBaseline(state, MAIN)!);
  const discardPlan = buildReplacePlan(state, scan, getBranchBaseline(state, MAIN)!.revisionId, [
    "Bracket.SLDPRT",
    "BRACKET.SLDPRT",
  ]);
  assert.equal(discardPlan.ready, false);
  assert.match(discardPlan.blockers.join(" "), /Both "BRACKET\.SLDPRT" and "Bracket\.SLDPRT"/);

  const getPlan = buildReplacePlan(state, scan, f.v1, ["Bracket.SLDPRT"], "restore-file");
  assert.equal(getPlan.ready, false);
  assert.match(getPlan.blockers.join(" "), /Both "BRACKET\.SLDPRT" and "Bracket\.SLDPRT"/);

  // 2. Two entries in one saved version (destination AND source) differing only in capitals.
  // captureRevision already refuses saving such a snapshot, so inject the colliding
  // manifest into the in-memory VaultState directly (as from an older/external snapshot).
  const state2 = await openExistingVault(f.vault);
  const v2Entry = state2.revisions.find((r) => r.manifest.revisionId === f.v2)!;
  const dupFile = { ...v2Entry.manifest.files.find((x) => x.path === "BRACKET.SLDPRT")!, path: "Bracket.SLDPRT" };
  const collidingState = {
    ...state2,
    revisions: state2.revisions.map((r) =>
      r.manifest.revisionId === f.v2
        ? {
            ...r,
            manifest: {
              ...r.manifest,
              files: [...r.manifest.files, dupFile],
            },
          }
        : r,
    ),
  };
  const prepared = prepareApplyPreview(collidingState, f.v1, MAIN, "revert");
  assert.equal(prepared.status, "available");
  const choices = Object.fromEntries(
    prepared.context.rows
      .filter((r) => r.kind === "available")
      .map((r) => [r.path, { selected: true, decision: "use-source" as const }]),
  );
  const applyPlan = buildApplyPreview(prepared.context, choices, "Bring back V1");
  assert.equal(applyPlan.ready, false);
  assert.match(applyPlan.blockers.join(" "), /Both "BRACKET\.SLDPRT" and "Bracket\.SLDPRT"/);

  // Also when the colliding saved version is the source of Get this version.
  await f.main.removeEntry(["Bracket.SLDPRT"]);
  const scanAfter = await scanForReplace(f.main, MAIN, getBranchBaseline(collidingState, MAIN)!);
  const getFromBoth = buildReplacePlan(collidingState, scanAfter, f.v2, ["Bracket.SLDPRT"], "restore-file");
  assert.equal(getFromBoth.ready, false);
  assert.match(getFromBoth.blockers.join(" "), /Both "BRACKET\.SLDPRT" and "Bracket\.SLDPRT"/);

  // 3. File/folder clash under folded name (disk has file `parts`, V1 wants `Parts/arm.prt`).
  const clash = await renamed("Parts/arm.prt", "parts", { caseInsensitive: false });
  const clashPrep = await clash.bringBack();
  assert.equal(clashPrep.plan.ready, false);
  assert.ok(clashPrep.plan.collisions.some((c) => /parts/i.test(c)));
});

test("path-limit check uses the real on-disk path", async () => {
  const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT", { caseInsensitive: true });
  const { context } = await f.bringBack();
  const choices = Object.fromEntries(
    context.rows
      .filter((r) => r.kind === "available")
      .map((r) => [r.path, { selected: true, decision: "use-source" as const }]),
  );
  // Short-root control: ready with no path-length blocker.
  const shortPlan = buildApplyPreview(context, choices, "", "C:/short");
  assert.equal(shortPlan.ready, true, shortPlan.blockers.join(" "));

  const tooLongRoot = "C:/" + "x".repeat(REAL_LIMITS.windows["file-write"] - 5);
  const plan = buildApplyPreview(context, choices, "", tooLongRoot);
  assert.equal(plan.ready, false);
  assert.ok(
    plan.blockers.some(
      (b) => b.includes("BRACKET.SLDPRT") && /\d+ characters, longer than the \d+/.test(b),
    ),
    plan.blockers.join(" | "),
  );
});

test("Gap B: hand rename differing only in capitals keeps componentId, history, and references", async () => {
  for (const [label, older, newer] of cases) {
    const f = await renamed(older, newer, { caseInsensitive: true });
    // Attach a reference to the component in V1 before checking continuity across V2.
    const state = await openExistingVault(f.vault);
    const v1Id = state.components!.revisions[f.v1].files.find((x) => x.path === older)!.componentId;
    const v2Id = state.components!.revisions[f.v2].files.find((x) => x.path === newer)!.componentId;
    assert.equal(v2Id, v1Id, `${label}: componentId preserved across hand rename`);
    const graph = layoutRevisions(state, MAIN);
    const fh = fileHistory(state, graph, older, MAIN, null, v1Id);
    const v2Record = fh.records.get(f.v2);
    assert.equal(v2Record?.status, "Renamed", `${label}: fileHistory records Renamed`);
    assert.equal(v2Record?.previousPath, older, label);
  }

  // Reference pinned to componentId follows the case-only hand rename.
  const project = mem("RefCapitals", true);
  const vault = await project.getDirectory(["vault"], { create: true });
  const main = await project.getDirectory(["working", "main"], { create: true });
  const folders = { [MAIN]: main };
  await write(main, "Parts/Pin.SLDPRT", "v1");
  await initializeProjectVault(main, vault, "Refs");
  const first = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "First",
    notes,
    workingFolders: folders,
  });
  const initState = await openExistingVault(vault);
  const importedState = await importReferenceAttachment(
    vault,
    initState.project.projectId,
    new File([new Uint8Array([1, 2, 3])], "spec.pdf", { type: "application/pdf" }),
    { title: "Spec", description: "", tags: [] },
  );
  const importedRef = importedState.references!.library[0];
  const importedVer = importedRef.versions[0];
  const pinId = importedState.components!.revisions[first.revision.manifest.revisionId].files.find(
    (x) => x.path === "Parts/Pin.SLDPRT",
  )!.componentId;
  const sc1 = await scanBranchChanges(main, MAIN, first.revision.manifest);
  const second = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "Attach spec",
    notes,
    workingFolders: folders,
    referenceReview: createReferenceReview(importedState, sc1, [
      {
        referenceId: importedRef.referenceId,
        versionId: importedVer.versionId,
        locator: "p.1",
        explanation: "Tolerance",
        component: { kind: "existing", componentId: pinId },
      },
    ]),
  });
  await replace(main, "Parts/Pin.SLDPRT", "parts/pin.sldprt", "v2");
  const third = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "Renamed folder and file case",
    notes,
    workingFolders: folders,
  });
  const finalState = await openExistingVault(vault);
  const link = finalState.references!.contexts[third.revision.manifest.revisionId].record!.links[0];
  assert.equal(link.componentId, pinId);
  assert.equal(link.componentPath, "parts/pin.sldprt");
  assert.equal(
    finalState.references!.contexts[second.revision.manifest.revisionId].record!.links[0].componentPath,
    "Parts/Pin.SLDPRT",
  );
});

/**
 * Records an operation written by the older cAdtree (before Option D), so we can
 * verify recovery still puts those interrupted operations back cleanly.
 */
async function unfinished(
  f: { vault: FileSystemDirectoryAdapter; main: FileSystemDirectoryAdapter },
  body: Pick<ApplicationRecord, "review" | "plan">,
  events: [ApplicationEventKind, string?][],
  readBefore: (path: string) => Promise<string> = (p) => f.main.readFileText(p.split("/")),
) {
  const now = new Date();
  const operationId = await createEventFolder(
    f.vault,
    () => now,
    (id) => applicationPath(MAIN, id),
    "application",
  );
  const record: ApplicationRecord = sealApplication({
    schemaVersion: 1 as const,
    kind: "cadtree-file-application" as const,
    operationId,
    createdAt: now.toISOString(),
    sourceBranchId: MAIN,
    ...body,
  });
  await f.vault.writeFileText(
    applicationPlanPath(MAIN, operationId),
    JSON.stringify(record, null, 2),
  );
  for (const [index, action] of changedActions(record).entries())
    if (action.before)
      await f.vault.writeFileText(
        applicationStagedPath(MAIN, operationId, "before", index),
        await readBefore(action.path),
      );
  const [op] = branchApplications(await openExistingVault(f.vault), MAIN);
  assert.ok(op?.record, op?.error);
  for (const [kind, path] of events)
    await appendApplicationEvent(f.vault, op, {
      kind,
      ...(path ? { path } : {}),
    });
  return operationId;
}

async function putBack(
  f: Awaited<ReturnType<typeof renamed>>,
  operationId: string,
) {
  const state = await openExistingVault(f.vault);
  const result = await recoverApplication(
    f.vault,
    state.project.projectId,
    MAIN,
    operationId,
    { workingFolders: f.folders },
  );
  const [op] = branchApplications(await openExistingVault(f.vault), MAIN);
  return { ...result, status: op.status };
}

function legacyFileBody(
  state: Awaited<ReturnType<typeof openExistingVault>>,
  v1: string,
  v2: string,
  oldDiskPath: string,
  newSourcePath: string,
): Pick<ApplicationRecord, "review" | "plan"> {
  const v2Entry = state.revisions.find((r) => r.manifest.revisionId === v2)!.manifest.files.find((x) => x.path === oldDiskPath)!;
  const v1Entry = state.revisions.find((r) => r.manifest.revisionId === v1)!.manifest.files.find((x) => x.path === newSourcePath)!;
  const actions = [
    {
      path: oldDiskPath,
      sourceChange: "deleted" as const,
      decision: "use-source" as const,
      operation: "delete" as const,
      base: v2Entry,
      source: null,
      before: v2Entry,
      after: null,
    },
    {
      path: newSourcePath,
      sourceChange: "added" as const,
      decision: "use-source" as const,
      operation: "add" as const,
      base: null,
      source: v1Entry,
      before: null,
      after: v1Entry,
    },
  ].sort((a, b) => a.path.localeCompare(b.path));
  const choices = Object.fromEntries(
    actions.map((a) => [a.path, { selected: true, decision: "use-source" as const }]),
  );
  return {
    review: {
      mode: "revert",
      projectId: state.project.projectId,
      sourceRevisionId: v1,
      destinationBranchId: MAIN,
      expectedPlanHash: hashString("legacy"),
      choices,
      reason: "Bring back V1",
    },
    plan: {
      mode: "revert",
      projectId: state.project.projectId,
      sourceRevisionId: v1,
      destinationRevisionId: v2,
      baseRevisionId: v2,
      destinationBranchId: MAIN,
      reason: "Bring back V1",
      actions,
      folderActions: [],
    },
  };
}

for (const diskMode of [true, false]) {
  const diskLabel = diskMode ? "case-insensitive" : "case-sensitive";

  test(`older-version Bring back stopped at the other spelling can be put back (${diskLabel})`, async () => {
    const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT", { caseInsensitive: diskMode });
    const clean = await inventory(f.main);
    const state = await openExistingVault(f.vault);
    const id = await unfinished(
      f,
      legacyFileBody(state, f.v1, f.v2, "BRACKET.SLDPRT", "Bracket.SLDPRT"),
      [["staged"], ["attempt", "Bracket.SLDPRT"]],
    );
    assert.deepEqual(await putBack(f, id), { manualPaths: [], status: "recovered" });
    assert.equal(await inventory(f.main), clean);
  });

  test(`older-version Bring back stopped after removing the old spelling can be put back (${diskLabel})`, async () => {
    for (const written of [false, true]) {
      const f = await renamed("BRACKET.SLDPRT", "bracket.sldprt", { caseInsensitive: diskMode });
      const clean = await inventory(f.main);
      const state = await openExistingVault(f.vault);
      const id = await unfinished(
        f,
        legacyFileBody(state, f.v1, f.v2, "bracket.sldprt", "BRACKET.SLDPRT"),
        [
          ["staged"],
          ["attempt", "bracket.sldprt"],
          ["written", "bracket.sldprt"],
          ["attempt", "BRACKET.SLDPRT"],
        ],
      );
      await f.main.removeEntry(["bracket.sldprt"]);
      if (written) await write(f.main, "BRACKET.SLDPRT", "older bytes");
      assert.deepEqual(
        await putBack(f, id),
        { manualPaths: [], status: "recovered" },
        String(written),
      );
      assert.equal(await inventory(f.main), clean, String(written));
    }
  });

  test(`older-version Discard stopped at a folder spelled with other capitals can be put back (${diskLabel})`, async () => {
    const f = await renamed("unrelated.txt", "Parts/Arm.prt", { caseInsensitive: diskMode });
    await replace(f.main, "Parts/Arm.prt", "parts/Arm.prt", "newer bytes");
    const clean = await inventory(f.main);
    const state = await openExistingVault(f.vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    const savedFile = baseline.files.find((x) => x.path === "Parts/Arm.prt")!;
    const workingFile = (await readVerifiedInventory(f.main)).files.find((x) => x.path === "parts/Arm.prt")!;
    const actions = [
      {
        path: "Parts/Arm.prt",
        sourceChange: "added" as const,
        decision: "use-source" as const,
        operation: "add" as const,
        base: null,
        source: savedFile,
        before: null,
        after: savedFile,
      },
      {
        path: "parts/Arm.prt",
        sourceChange: "deleted" as const,
        decision: "use-source" as const,
        operation: "delete" as const,
        base: workingFile,
        source: null,
        before: workingFile,
        after: null,
      },
    ];
    const folderActions = [
      { path: "Parts", operation: "create" as const, sourceChange: "added" as const },
      { path: "parts", operation: "remove" as const, sourceChange: "deleted" as const },
    ];
    const choices = Object.fromEntries(
      [...actions, ...folderActions].map((a) => [a.path, { selected: true, decision: "use-source" as const }]),
    );
    const id = await unfinished(
      f,
      {
        review: {
          mode: "discard",
          projectId: state.project.projectId,
          sourceRevisionId: baseline.revisionId,
          destinationBranchId: MAIN,
          expectedPlanHash: hashString("older"),
          choices,
          reason: "",
        },
        plan: {
          mode: "discard",
          projectId: state.project.projectId,
          sourceRevisionId: baseline.revisionId,
          destinationRevisionId: baseline.revisionId,
          baseRevisionId: baseline.revisionId,
          destinationBranchId: MAIN,
          reason: "",
          actions,
          folderActions,
        },
      },
      [["staged"], ["kept"], ["attempt", "Parts"]],
    );
    assert.deepEqual(await putBack(f, id), { manualPaths: [], status: "recovered" });
    assert.equal(await inventory(f.main), clean);
  });

  test(`older-version half-finished capitals-only folder rename is put back in one go (${diskLabel})`, async () => {
    const stops: [string, string[], (main: FileSystemDirectoryAdapter) => Promise<unknown>][] = [
      [
        "old file and folder removed",
        ["parts/arm.prt", "parts"],
        (main) => main.removeEntry(["parts"], { recursive: true }),
      ],
      [
        "new folder made",
        ["parts/arm.prt", "parts", "Parts"],
        async (main) => {
          await main.removeEntry(["parts"], { recursive: true });
          await main.getDirectory(["Parts"], { create: true });
        },
      ],
      [
        "new file written",
        ["parts/arm.prt", "parts", "Parts", "Parts/arm.prt"],
        (main) => replace(main, "parts/arm.prt", "Parts/arm.prt", "older bytes"),
      ],
    ];
    for (const [label, attempted, leave] of stops) {
      const f = await renamed("Parts/arm.prt", "parts/arm.prt", { caseInsensitive: diskMode });
      const clean = await inventory(f.main);
      const state = await openExistingVault(f.vault);
      const v1Entry = state.revisions.find((r) => r.manifest.revisionId === f.v1)!.manifest.files.find((x) => x.path === "Parts/arm.prt")!;
      const v2Entry = state.revisions.find((r) => r.manifest.revisionId === f.v2)!.manifest.files.find((x) => x.path === "parts/arm.prt")!;
      const actions = [
        { path: "Parts/arm.prt", sourceChange: "added" as const, decision: "use-source" as const, operation: "add" as const, base: null, source: v1Entry, before: null, after: v1Entry },
        { path: "parts/arm.prt", sourceChange: "deleted" as const, decision: "use-source" as const, operation: "delete" as const, base: v2Entry, source: null, before: v2Entry, after: null },
      ];
      const folderActions = [
        { path: "Parts", operation: "create" as const, sourceChange: "added" as const },
        { path: "parts", operation: "remove" as const, sourceChange: "deleted" as const },
      ];
      const choices = Object.fromEntries(
        [...actions, ...folderActions].map((a) => [a.path, { selected: true, decision: "use-source" as const }]),
      );
      const id = await unfinished(
        f,
        {
          review: {
            mode: "revert",
            projectId: state.project.projectId,
            sourceRevisionId: f.v1,
            destinationBranchId: MAIN,
            expectedPlanHash: hashString("legacy-folder"),
            choices,
            reason: "Bring back V1",
          },
          plan: {
            mode: "revert",
            projectId: state.project.projectId,
            sourceRevisionId: f.v1,
            destinationRevisionId: f.v2,
            baseRevisionId: f.v2,
            destinationBranchId: MAIN,
            reason: "Bring back V1",
            actions,
            folderActions,
          },
        },
        [
          ["staged"],
          ...attempted.map((path): [ApplicationEventKind, string] => ["attempt", path]),
        ],
      );
      await leave(f.main);
      assert.deepEqual(await putBack(f, id), { manualPaths: [], status: "recovered" }, label);
      assert.equal(await inventory(f.main), clean, label);
    }
  });
}

test("new Option D interrupted Bring back recovers into the kept disk spelling", async () => {
  const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT", { caseInsensitive: true });
  const clean = await inventory(f.main);
  const { plan, review } = await f.bringBack();
  assert.equal(plan.ready, true);
  assert.ok(plan.actions.some((a) => a.path === "BRACKET.SLDPRT" && a.operation === "replace"));
  const state = await openExistingVault(f.vault);
  const id = await unfinished(
    f,
    {
      review,
      plan: {
        mode: plan.mode,
        projectId: state.project.projectId,
        sourceRevisionId: plan.sourceRevisionId,
        destinationRevisionId: plan.destinationRevisionId,
        baseRevisionId: plan.baseRevisionId,
        destinationBranchId: plan.destinationBranchId,
        reason: plan.reason,
        actions: plan.actions,
        folderActions: plan.folderActions,
      },
    },
    [["staged"], ["attempt", "BRACKET.SLDPRT"]],
  );
  await write(f.main, "BRACKET.SLDPRT", "older bytes");
  assert.deepEqual(await putBack(f, id), { manualPaths: [], status: "recovered" });
  assert.equal(await inventory(f.main), clean);
});

test("ambiguous case-only matches are not merged by Gap B", async () => {
  const vault = mem("Vault", false),
    main = mem("Main", false);
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "Bracket.SLDPRT", "one");
  await write(main, "other.txt", "keep");
  await initializeProjectVault(main, vault, "Ambiguous");
  const v1 = (await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "V1",
    notes,
    workingFolders: folders,
  })).revision.manifest.revisionId;
  // Simulate a case-sensitive disk holding both spellings simultaneously.
  await write(main, "BRACKET.SLDPRT", "two");
  const scan = await scanBranchChanges(
    main,
    MAIN,
    (await openExistingVault(vault)).revisions.find((r) => r.manifest.revisionId === v1)!.manifest,
  );
  const classified = classifyScanCaseChanges(scan);
  assert.equal(classified.spellingOnlyFiles.length, 0);
  assert.equal(classified.modifiedWithSpelling.length, 0);
  assert.ok(classified.added.some((f) => f.path === "BRACKET.SLDPRT"));
  assert.ok(scan.errors.some((e) => e.path === "(case-collision)"));
  // Direct pairing check fails on main (no pairCaseOnlyRenames) and refuses ambiguous siblings here.
  const { pairCaseOnlyRenames } = await import("./case-paths");
  assert.equal(pairCaseOnlyRenames(["Bracket.SLDPRT"], ["Bracket.SLDPRT", "BRACKET.SLDPRT"]).size, 0);
  // Capture itself must also refuse to save or merge ambiguous siblings.
  await assert.rejects(
    captureRevision(main, vault, {
      branchId: MAIN,
      summary: "Should refuse",
      notes,
      workingFolders: folders,
    }),
    /Case-insensitive path collision/,
  );
});

test("applyReviewed keeps disk spelling when called directly", async () => {
  const f = await renamed("Parts/arm.prt", "parts/arm.prt", { caseInsensitive: true });
  const { plan, review } = await f.bringBack();
  assert.equal(plan.ready, true);
  await applyReviewed(f.vault, review, { workingFolders: f.folders });
  assert.equal(await f.main.readFileText(["parts", "arm.prt"]), "older bytes");
  assert.deepEqual((await f.main.listEntries()).map((e) => e.name), ["other.txt", "parts"]);
});

test("Copy files keptSpellings does not claim contents match when a file differs and is unticked, Keep mine, or unresolved", async () => {
  const vault = mem("Vault", true),
    main = mem("Main", true);
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "Bracket.SLDPRT", "base");
  await write(main, "other.txt", "o1");
  await initializeProjectVault(main, vault, "CopyChoices");
  const first = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "Base",
    notes,
    workingFolders: folders,
  });
  const created = await createDesignBranch({
    vaultDir: vault,
    destinationParent: mem("Cases", true),
    workingFolders: folders,
    sourceRevisionId: first.revision.manifest.revisionId,
    name: "Lighter",
    reason: "",
  });
  folders[created.branch.branchId] = created.workingDir;
  await replace(created.workingDir, "Bracket.SLDPRT", "BRACKET.SLDPRT", "case edit");
  await write(created.workingDir, "other.txt", "o2");
  const caseSave = await captureRevision(created.workingDir, vault, {
    branchId: created.branch.branchId,
    summary: "Case edit",
    notes,
    workingFolders: { ...folders, [created.branch.branchId]: created.workingDir },
  });

  // 1. Row unticked (source bytes differ from destination bytes).
  const prep1 = prepareApplyPreview(
    await openExistingVault(vault),
    caseSave.revision.manifest.revisionId,
    MAIN,
  );
  assert.equal(prep1.status, "available");
  const untickedPlan = buildApplyPreview(prep1.context, {
    "other.txt": { selected: true, decision: "use-source" },
  }, "");
  assert.equal(untickedPlan.ready, true);
  const untickedSpell = untickedPlan.keptSpellings.find((s) => s.diskPath === "Bracket.SLDPRT")!;
  assert.ok(untickedSpell);
  assert.equal(untickedSpell.outcome, "unselected");

  // 2. Conflict: unresolved, then Keep mine (bytes still differ from destination).
  await write(main, "Bracket.SLDPRT", "main edit");
  await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "Main edit",
    notes,
    workingFolders: folders,
  });
  const prep2 = prepareApplyPreview(
    await openExistingVault(vault),
    caseSave.revision.manifest.revisionId,
    MAIN,
  );
  assert.equal(prep2.status, "available");
  const unresolvedPlan = buildApplyPreview(prep2.context, {
    "Bracket.SLDPRT": { selected: true, decision: "unresolved" },
    "other.txt": { selected: true, decision: "use-source" },
  }, "");
  assert.equal(
    unresolvedPlan.keptSpellings.find((s) => s.diskPath === "Bracket.SLDPRT")?.outcome,
    "needs-decision",
  );
  const keepMinePlan = buildApplyPreview(prep2.context, {
    "Bracket.SLDPRT": { selected: true, decision: "keep-destination" },
    "other.txt": { selected: true, decision: "use-source" },
  }, "");
  assert.equal(keepMinePlan.ready, true);
  assert.equal(
    keepMinePlan.keptSpellings.find((s) => s.diskPath === "Bracket.SLDPRT")?.outcome,
    "unselected",
  );

  // 3. Only the destination changed (source stayed at base): bytes differ, nothing written.
  const case2 = await createDesignBranch({
    vaultDir: vault,
    destinationParent: mem("Cases2", true),
    workingFolders: folders,
    sourceRevisionId: first.revision.manifest.revisionId,
    name: "SpellingOnlyCase",
    reason: "",
  });
  folders[case2.branch.branchId] = case2.workingDir;
  await replace(case2.workingDir, "Bracket.SLDPRT", "BRACKET.SLDPRT", "base");
  await write(case2.workingDir, "other.txt", "o3");
  const case2Save = await captureRevision(case2.workingDir, vault, {
    branchId: case2.branch.branchId,
    summary: "Case spelling only",
    notes,
    workingFolders: { ...folders, [case2.branch.branchId]: case2.workingDir },
  });
  const prep3 = prepareApplyPreview(
    await openExistingVault(vault),
    case2Save.revision.manifest.revisionId,
    MAIN,
  );
  assert.equal(prep3.status, "available");
  const destOnlyPlan = buildApplyPreview(prep3.context, {
    "other.txt": { selected: true, decision: "use-source" },
  }, "");
  assert.equal(
    destOnlyPlan.keptSpellings.find((s) => s.diskPath === "Bracket.SLDPRT")?.outcome,
    "changed-here-only",
  );
});

test("Discard keptSpellings marks an unreadable case-only file as blocked, not matching", async () => {
  const f = await renamed("unrelated.txt", "Gone.txt", { caseInsensitive: true });
  await f.main.removeEntry(["Gone.txt"]);
  await f.main.writeFileText(["gone.txt"], "changed");
  (f.main as InMemoryFileSystemAdapter).markFileUnreadable(["gone.txt"], "locked");
  const state = await openExistingVault(f.vault);
  const baseline = getBranchBaseline(state, MAIN)!;
  const scan = await scanForReplace(f.main, MAIN, baseline);
  const plan = buildReplacePlan(state, scan, baseline.revisionId, ["Gone.txt"]);
  assert.equal(plan.ready, false);
  const spell = plan.keptSpellings.find((s) => s.diskPath === "gone.txt")!;
  assert.ok(spell);
  assert.equal(spell.outcome, "blocked");
});

test("prepareComponentRecord handles manual rename/replacement alongside auto case-only pairs and whole-folder case rename", async () => {
  const { createIdentityReview, prepareComponentRecord } = await import("./component-identity");
  const vault = mem("Vault", true),
    main = mem("Main", true);
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "Parts/a.prt", "a1");
  await write(main, "Parts/b.prt", "b1");
  await write(main, "Parts/sub/c.prt", "c1");
  await write(main, "Old.prt", "old");
  await write(main, "Keep.prt", "k1");
  await initializeProjectVault(main, vault, "FolderIdentity");
  const v1 = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "V1",
    notes,
    workingFolders: folders,
  });
  const s1 = await openExistingVault(vault);
  const idOf = (revId: string, path: string) =>
    s1.components!.revisions[revId].files.find((f) => f.path === path)!.componentId;
  const aId = idOf(v1.revision.manifest.revisionId, "Parts/a.prt");
  const bId = idOf(v1.revision.manifest.revisionId, "Parts/b.prt");
  const cId = idOf(v1.revision.manifest.revisionId, "Parts/sub/c.prt");
  const oldId = idOf(v1.revision.manifest.revisionId, "Old.prt");

  // Rename whole folder Parts/ -> parts/ (mixed same and edited bytes),
  // manually rename Old.prt -> old.prt (explicit duplicate decision) AND replace Keep.prt.
  await main.removeEntry(["Parts"], { recursive: true });
  await write(main, "parts/a.prt", "a1");
  await write(main, "parts/b.prt", "b2 edited");
  await write(main, "parts/sub/c.prt", "c1");
  await replace(main, "Old.prt", "old.prt", "old");
  await write(main, "Keep.prt", "k2 replaced");
  const scan = await scanBranchChanges(main, MAIN, v1.revision.manifest);
  const review = createIdentityReview(
    s1,
    scan,
    [{ from: "Old.prt", to: "old.prt" }],
    ["Keep.prt"],
  );
  const draft = prepareComponentRecord(s1, scan, review)!;
  assert.equal(draft.files.find((f) => f.path === "parts/a.prt")!.componentId, aId);
  assert.equal(draft.files.find((f) => f.path === "parts/b.prt")!.componentId, bId);
  assert.equal(draft.files.find((f) => f.path === "parts/sub/c.prt")!.componentId, cId);
  assert.equal(draft.files.find((f) => f.path === "old.prt")!.componentId, oldId);
  // Manual replacement still gets a fresh ID, and manual rename is not duplicated.
  assert.notEqual(
    draft.files.find((f) => f.path === "Keep.prt")!.componentId,
    idOf(v1.revision.manifest.revisionId, "Keep.prt"),
  );
  assert.equal(draft.renames.filter((r) => r.from === "Old.prt").length, 1);

  // Save and reopen to verify validation accepts the whole snapshot.
  const v2 = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "Folder rename + manual review",
    notes,
    workingFolders: folders,
    identityReview: review,
  });
  const reopened = await openExistingVault(vault);
  assert.equal(reopened.components?.status, "available");
  assert.equal(
    reopened.components!.revisions[v2.revision.manifest.revisionId].files.find((f) => f.path === "parts/a.prt")!.componentId,
    aId,
  );
  assert.equal(
    reopened.components!.revisions[v2.revision.manifest.revisionId].files.find((f) => f.path === "parts/b.prt")!.componentId,
    bId,
  );
  assert.equal(
    reopened.components!.revisions[v2.revision.manifest.revisionId].files.find((f) => f.path === "parts/sub/c.prt")!.componentId,
    cId,
  );
});

// ---- Fix round 2 tests (Findings 1-4) ----

function nodeDirectoryHandle(absDir: string): FileSystemDirectoryHandle {
  const toDomError = (err: unknown) => {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return new DOMException(String(err), "NotFoundError");
    if (code === "ENOTDIR" || code === "EISDIR") return new DOMException(String(err), "TypeMismatchError");
    return err;
  };
  const makeFileHandle = (full: string): FileSystemFileHandle => ({
    kind: "file",
    name: path.basename(full),
    isSameEntry: async (other: FileSystemHandle) => other.kind === "file" && path.basename(full) === other.name,
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    getFile: async () => {
      try {
        const buf = fs.readFileSync(full);
        const stat = fs.statSync(full);
        return new File([buf], path.basename(full), { lastModified: stat.mtimeMs });
      } catch (e) {
        throw toDomError(e);
      }
    },
    createWritable: async () => {
      const chunks: Uint8Array[] = [];
      return {
        write: async (data: BufferSource | string) => {
          chunks.push(typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data as ArrayBuffer));
        },
        close: async () => {
          const total = chunks.reduce((n, c) => n + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          fs.writeFileSync(full, merged);
        },
        abort: async () => {},
      } as unknown as FileSystemWritableFileStream;
    },
  } as unknown as FileSystemFileHandle);
  const handle: Record<string, unknown> = {
    kind: "directory",
    name: path.basename(absDir),
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    isSameEntry: async (other: FileSystemHandle) =>
      other.kind === "directory" && (other as unknown as { __abs?: string }).__abs === absDir,
    resolve: async (descendant: FileSystemHandle) => {
      const target = (descendant as unknown as { __abs?: string }).__abs;
      if (!target) return null;
      const rel = path.relative(absDir, target);
      if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
      return rel ? rel.split(path.sep) : [];
    },
    __abs: absDir,
    getDirectoryHandle: async (name: string, opts?: { create?: boolean }) => {
      const full = path.join(absDir, name);
      if (fs.existsSync(full)) {
        if (!fs.statSync(full).isDirectory()) throw new DOMException("Not a directory", "TypeMismatchError");
        return nodeDirectoryHandle(full);
      }
      if (!opts?.create) throw new DOMException(`Missing dir ${name}`, "NotFoundError");
      fs.mkdirSync(full);
      return nodeDirectoryHandle(full);
    },
    getFileHandle: async (name: string, opts?: { create?: boolean }) => {
      const full = path.join(absDir, name);
      if (fs.existsSync(full)) {
        if (!fs.statSync(full).isFile()) throw new DOMException("Not a file", "TypeMismatchError");
        return makeFileHandle(full);
      }
      if (!opts?.create) throw new DOMException(`Missing file ${name}`, "NotFoundError");
      fs.writeFileSync(full, new Uint8Array(0));
      return makeFileHandle(full);
    },
    removeEntry: async (name: string, opts?: { recursive?: boolean }) => {
      const full = path.join(absDir, name);
      if (!fs.existsSync(full)) throw new DOMException(`Missing ${name}`, "NotFoundError");
      fs.rmSync(full, { recursive: Boolean(opts?.recursive) });
    },
    [Symbol.asyncIterator]: async function* () {
      for (const dirent of fs.readdirSync(absDir, { withFileTypes: true })) {
        const full = path.join(absDir, dirent.name);
        yield [
          dirent.name,
          dirent.isDirectory() ? nodeDirectoryHandle(full) : makeFileHandle(full),
        ] as [string, FileSystemHandle];
      }
    },
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

test("Finding 1 & 2: real NTFS + RealFileSystemAdapter agrees with memory adapter for certain pairs and blocks hidden aliases", { skip: process.platform !== "win32" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cadtree-pr158-ntfs-"));
  try {
    const certainCases: [string, string, string][] = [
      ["ASCII", "Bracket.SLDPRT", "BRACKET.SLDPRT"],
      ["Latin-1", "Caf\u00c9.prt", "caf\u00e9.prt"],
      ["Greek-1to1", "\u0391\u0392.prt", "\u03b1\u03b2.prt"],
      ["Cyrillic-1to1", "\u0410\u0411.prt", "\u0430\u0431.prt"],
    ];
    for (const [label, older, newer] of certainCases) {
      const projDir = path.join(tmp, label.replace(/\s+/g, "-"));
      fs.mkdirSync(projDir);
      const projAdapter = new RealFileSystemAdapter(nodeDirectoryHandle(projDir));
      const vault = await projAdapter.getDirectory(["vault"], { create: true });
      const main = await projAdapter.getDirectory(["working", "main"], { create: true });
      const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
      await main.writeFileText([older], "V1 BYTES");
      await initializeProjectVault(main, vault, label);
      const v1 = (await captureRevision(main, vault, {
        branchId: MAIN,
        summary: "V1",
        notes,
        workingFolders: folders,
      })).revision.manifest.revisionId;
      await main.removeEntry([older]);
      await main.writeFileText([newer], "V2 BYTES");
      const v2 = (await captureRevision(main, vault, {
        branchId: MAIN,
        summary: "V2",
        notes,
        workingFolders: folders,
      })).revision.manifest.revisionId;

      const state = await openExistingVault(vault);
      assert.equal(
        state.components!.revisions[v2].files.find((x) => x.path === newer)!.componentId,
        state.components!.revisions[v1].files.find((x) => x.path === older)!.componentId,
        `${label}: componentId preserved`,
      );
      await main.writeFileText([newer], "UNSAVED");
      const scan = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
      const plan = buildReplacePlan(state, scan, v1, [older], "restore-file");
      assert.equal(plan.ready, true, `${label}: ${plan.blockers.join(" ")}`);
      assert.equal(plan.actions[0].operation, "replace", label);
      assert.equal(plan.actions[0].path, newer, label);
      const res = await replaceWorkingFiles(vault, projAdapter, {
        mode: "restore-file",
        projectId: state.project.projectId,
        branchId: MAIN,
        targetRevisionId: v1,
        paths: [older],
        expectedPlanHash: replacePlanHash(plan),
        workingFolders: folders,
      });
      assert.equal(res.operation.status, "done", label);
      assert.equal(await main.readFileText([newer]), "V1 BYTES", label);
      assert.ok(res.keptAs, `${label}: UNSAVED kept in Discarded/`);
      const kept = await projAdapter.getDirectory(res.keptAs!.split("/"));
      assert.equal(await kept.readFileText([newer]), "UNSAVED", label);

      const memDir = mem(`mem-${label}`, true);
      await memDir.writeFileText([older], "A");
      assert.equal(await memDir.hasFile([newer]), true, `${label}: memory adapter agrees with real NTFS`);
    }

    // Excluded pairs (Sigma, Kelvin, Turkish I-dot) stay distinct in planning & identity.
    // On real NTFS, writing Greek \u039f\u03a3 while \u03bf\u03c3 holds UNSAVED is stopped
    // by the direct non-creating disk lookup before staging or writing any byte.
    const excludedCases: [string, string, string, boolean][] = [
      ["Greek final sigma", "\u039f\u03a3", "\u03bf\u03c3", true],
      ["Kelvin", "K", "\u212a", false],
      ["Turkish I-dot", "\u0130", "i\u0307", false],
    ];
    for (const [label, older, newer, ntfsAliases] of excludedCases) {
      const projDir = path.join(tmp, `excl-${label.replace(/\s+/g, "-")}`);
      fs.mkdirSync(projDir);
      const projAdapter = new RealFileSystemAdapter(nodeDirectoryHandle(projDir));
      const vault = await projAdapter.getDirectory(["vault"], { create: true });
      const main = await projAdapter.getDirectory(["working", "main"], { create: true });
      const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
      await main.writeFileText([older], "V1 BYTES");
      await initializeProjectVault(main, vault, label);
      const v1 = (await captureRevision(main, vault, {
        branchId: MAIN,
        summary: "V1",
        notes,
        workingFolders: folders,
      })).revision.manifest.revisionId;
      await main.removeEntry([older]);
      await main.writeFileText([newer], "V2 BYTES");
      const v2 = (await captureRevision(main, vault, {
        branchId: MAIN,
        summary: "V2",
        notes,
        workingFolders: folders,
      })).revision.manifest.revisionId;

      const state = await openExistingVault(vault);
      assert.notEqual(
        state.components!.revisions[v2].files.find((x) => x.path === newer)!.componentId,
        state.components!.revisions[v1].files.find((x) => x.path === older)!.componentId,
        `${label}: excluded pair must keep separate componentIds`,
      );
      await main.writeFileText([newer], "UNSAVED");
      const scan = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
      const plan = buildReplacePlan(state, scan, v1, [older], "restore-file");
      assert.equal(plan.ready, true, `${label}: distinct name plans as add`);
      assert.equal(plan.actions[0].operation, "add", label);
      if (ntfsAliases) {
        await assert.rejects(
          replaceWorkingFiles(vault, projAdapter, {
            mode: "restore-file",
            projectId: state.project.projectId,
            branchId: MAIN,
            targetRevisionId: v1,
            paths: [older],
            expectedPlanHash: replacePlanHash(plan),
            workingFolders: folders,
          }),
          /already opens as|already exists on disk/,
        );
        assert.equal(await main.readFileText([newer]), "UNSAVED", `${label}: UNSAVED must be preserved`);
      } else {
        await replaceWorkingFiles(vault, projAdapter, {
          mode: "restore-file",
          projectId: state.project.projectId,
          branchId: MAIN,
          targetRevisionId: v1,
          paths: [older],
          expectedPlanHash: replacePlanHash(plan),
          workingFolders: folders,
        });
        assert.equal(await main.readFileText([newer]), "UNSAVED", `${label}: newer file untouched`);
        assert.equal(await main.readFileText([older]), "V1 BYTES", `${label}: older file restored`);
      }

      const memDir = mem(`mem-excl-${label}`, true);
      await memDir.writeFileText([older], "A");
      assert.equal(await memDir.hasFile([newer]), false, `${label}: memory adapter treats excluded pair as distinct`);
    }

    // Direct non-creating disk lookup stops an exclusive write even if listEntries hides the alias.
    const sneakyDir = path.join(tmp, "sneaky");
    fs.mkdirSync(sneakyDir);
    fs.writeFileSync(path.join(sneakyDir, "\u039f\u03a3"), "KEEP UNSAVED");
    const rawHandle = nodeDirectoryHandle(sneakyDir);
    const wrappedHandle = {
      ...rawHandle,
      [Symbol.asyncIterator]: async function* () {
        // Pretend the directory listing did not contain any matching entry.
        return;
      },
    } as unknown as FileSystemDirectoryHandle;
    const adapter = new RealFileSystemAdapter(wrappedHandle);
    await assert.rejects(
      adapter.writeFileText(["\u03bf\u03c3"], "OVERWRITE", { exclusive: true }),
      /already exists on disk/,
    );
    assert.equal(fs.readFileSync(path.join(sneakyDir, "\u039f\u03a3"), "utf8"), "KEEP UNSAVED");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Finding 3: Copy files uses source spelling when base file was deleted on destination", async () => {
  const vault = mem("Vault", true),
    main = mem("Main", true);
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "Bracket.SLDPRT", "base");
  await write(main, "other.txt", "o1");
  await initializeProjectVault(main, vault, "DeletedBase");
  const base = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "Base",
    notes,
    workingFolders: folders,
  });
  const branch = await createDesignBranch({
    vaultDir: vault,
    destinationParent: mem("Cases", true),
    workingFolders: folders,
    sourceRevisionId: base.revision.manifest.revisionId,
    name: "Lighter",
    reason: "",
  });
  folders[branch.branch.branchId] = branch.workingDir;
  await replace(branch.workingDir, "Bracket.SLDPRT", "BRACKET.SLDPRT", "case edit");
  const caseSave = await captureRevision(branch.workingDir, vault, {
    branchId: branch.branch.branchId,
    summary: "Case edit + caps",
    notes,
    workingFolders: folders,
  });
  // Delete Bracket.SLDPRT on Main and save.
  await main.removeEntry(["Bracket.SLDPRT"]);
  await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "Delete on main",
    notes,
    workingFolders: folders,
  });
  const prepared = prepareApplyPreview(
    await openExistingVault(vault),
    caseSave.revision.manifest.revisionId,
    MAIN,
  );
  assert.equal(prepared.status, "available");
  const plan = buildApplyPreview(
    prepared.context,
    { "BRACKET.SLDPRT": { selected: true, decision: "use-source" } },
    "",
  );
  assert.equal(plan.ready, true, plan.blockers.join(" "));
  assert.equal(plan.actions[0].path, "BRACKET.SLDPRT");
  assert.deepEqual(plan.keptSpellings, []);
});

test("Finding 4: Treat as a new file works for an edited capitals-only rename (file, parent folder, deeper folder)", async () => {
  const { createIdentityReview, prepareComponentRecord } = await import("./component-identity");
  for (const [label, older, newer] of [
    ["file", "Part.SLDPRT", "PART.SLDPRT"],
    ["parent folder", "Parts/a.prt", "parts/a.prt"],
    ["deeper folder", "x/Sub/a.prt", "x/sub/a.prt"],
  ] as const) {
    const vault = mem("Vault", true),
      main = mem("Main", true);
    const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
    await write(main, older, "v1");
    await initializeProjectVault(main, vault, `TreatNew-${label}`);
    const v1 = await captureRevision(main, vault, {
      branchId: MAIN,
      summary: "V1",
      notes,
      workingFolders: folders,
    });
    await replace(main, older, newer, "v2 edited");
    const s1 = await openExistingVault(vault);
    const scan = await scanBranchChanges(main, MAIN, v1.revision.manifest);
    const review = createIdentityReview(s1, scan, [], [newer]);
    const draft = prepareComponentRecord(s1, scan, review)!;
    assert.notEqual(
      draft.files.find((f) => f.path === newer)!.componentId,
      s1.components!.revisions[v1.revision.manifest.revisionId].files.find((f) => f.path === older)!.componentId,
      `${label}: fresh componentId assigned`,
    );
    const v2 = await captureRevision(main, vault, {
      branchId: MAIN,
      summary: "V2 as new",
      notes,
      workingFolders: folders,
      identityReview: review,
    });
    const reopened = await openExistingVault(vault);
    assert.equal(reopened.components?.status, "available", label);
    assert.notEqual(
      reopened.components!.revisions[v2.revision.manifest.revisionId].files.find((f) => f.path === newer)!.componentId,
      reopened.components!.revisions[v1.revision.manifest.revisionId].files.find((f) => f.path === older)!.componentId,
      label,
    );
  }
});

test("Fix3 Finding 1: file vs folder clash (empty folder, root/1/2 deep, both directions, exact & case-diff) blocks all four actions", async () => {
  const depths = [
    ["root", "Parts", "parts"],
    ["one level", "x/Parts", "x/parts"],
    ["two levels", "x/y/Parts", "x/y/parts"],
  ] as const;
  for (const diskCI of [true, false]) {
    const diskLabel = diskCI ? "insensitive" : "sensitive";
    for (const [depthLabel, folderPath, fileDiffPath] of depths) {
      for (const fileSamePath of [folderPath, fileDiffPath]) {
        const tag = `${diskLabel} ${depthLabel} folder=${folderPath} file=${fileSamePath}`;
        // Direction A: empty folder saved in V1, replaced by file in V2; Bring back V1 & Discard/Get.
        {
          const vault = mem("Vault", diskCI);
          const main = mem("Main", diskCI);
          const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
          await main.getDirectory(folderPath.split("/"), { create: true });
          await write(main, "keep.txt", "ok");
          await initializeProjectVault(main, vault, `F1A-${tag}`);
          const v1 = (await captureRevision(main, vault, {
            branchId: MAIN,
            summary: "V1 empty folder",
            notes,
            workingFolders: folders,
          })).revision.manifest.revisionId;
          await main.removeEntry(folderPath.split("/"), { recursive: true });
          await write(main, fileSamePath, "now a file");
          await captureRevision(main, vault, {
            branchId: MAIN,
            summary: "V2 file",
            notes,
            workingFolders: folders,
          });
          const state = await openExistingVault(vault);
          const prepared = prepareApplyPreview(state, v1, MAIN, "revert");
          assert.equal(prepared.status, "available", tag);
          const plan = buildApplyPreview(
            prepared.context,
            { [fileSamePath]: { selected: true, decision: "use-source" } },
            "",
          );
          assert.equal(plan.ready, false, `${tag} (Bring back V1 must block)`);
          assert.ok(plan.blockerItems?.some((b) => b.code === "file-folder-clash"), `${tag}: expected file-folder-clash blocker`);
          assert.ok(!plan.keptSpellings.some((s) => s.diskPath === fileSamePath && s.outcome === "folder-kept"), `${tag}: must not claim folder-kept`);

          // Discard: unsaved replacement of folder with file.
          await main.removeEntry(fileSamePath.split("/"));
          await main.getDirectory(folderPath.split("/"), { create: true });
          const scanD = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
          const dPlan = buildReplacePlan(state, scanD, getBranchBaseline(state, MAIN)!.revisionId, [folderPath], "discard");
          assert.equal(dPlan.ready, false, `${tag} (Discard folder over file must block)`);
          assert.ok(dPlan.blockerItems?.some((b) => b.code === "file-folder-clash"), `${tag}: Discard expected file-folder-clash`);
        }

        // Direction B: file saved in V1, replaced by empty folder in V2; Bring back V1 & Get V1.
        {
          const vault = mem("Vault", diskCI);
          const main = mem("Main", diskCI);
          const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
          await write(main, fileSamePath, "was a file");
          await write(main, "keep.txt", "ok");
          await initializeProjectVault(main, vault, `F1B-${tag}`);
          const v1 = (await captureRevision(main, vault, {
            branchId: MAIN,
            summary: "V1 file",
            notes,
            workingFolders: folders,
          })).revision.manifest.revisionId;
          await main.removeEntry(fileSamePath.split("/"));
          await main.getDirectory(folderPath.split("/"), { create: true });
          await captureRevision(main, vault, {
            branchId: MAIN,
            summary: "V2 empty folder",
            notes,
            workingFolders: folders,
          });
          const state = await openExistingVault(vault);
          const prepared = prepareApplyPreview(state, v1, MAIN, "revert");
          assert.equal(prepared.status, "available", tag);
          const plan = buildApplyPreview(
            prepared.context,
            { [fileSamePath]: { selected: true, decision: "use-source" } },
            "",
          );
          assert.equal(plan.ready, false, `${tag} (Bring back file over folder must block)`);
          assert.ok(plan.blockerItems?.some((b) => b.code === "file-folder-clash"), `${tag}: expected file-folder-clash`);

          const scanG = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
          const gPlan = buildReplacePlan(state, scanG, v1, [fileSamePath], "restore-file");
          assert.equal(gPlan.ready, false, `${tag} (Get file over folder must block)`);
          assert.ok(gPlan.blockerItems?.some((b) => b.code === "file-folder-clash"), `${tag}: Get expected file-folder-clash`);
        }

        // Copy: branch adds empty folder while Main has file (and vice versa).
        {
          const vault = mem("Vault", diskCI);
          const main = mem("Main", diskCI);
          const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
          await write(main, "keep.txt", "ok");
          await initializeProjectVault(main, vault, `F1C-${tag}`);
          const base = (await captureRevision(main, vault, {
            branchId: MAIN,
            summary: "Base",
            notes,
            workingFolders: folders,
          })).revision.manifest.revisionId;
          const branch = await createDesignBranch({
            vaultDir: vault,
            destinationParent: mem("Cases", diskCI),
            workingFolders: folders,
            sourceRevisionId: base,
            name: "Case1",
            reason: "",
          });
          folders[branch.branch.branchId] = branch.workingDir;
          await branch.workingDir.getDirectory(folderPath.split("/"), { create: true });
          const caseRev = (await captureRevision(branch.workingDir, vault, {
            branchId: branch.branch.branchId,
            summary: "Add empty folder",
            notes,
            workingFolders: folders,
          })).revision.manifest.revisionId;
          await write(main, fileSamePath, "main file");
          await captureRevision(main, vault, {
            branchId: MAIN,
            summary: "Add file on main",
            notes,
            workingFolders: folders,
          });
          const state = await openExistingVault(vault);
          const prepared = prepareApplyPreview(state, caseRev, MAIN, "merge");
          assert.equal(prepared.status, "available", tag);
          const plan = buildApplyPreview(
            prepared.context,
            { [folderPath]: { selected: true, decision: "use-source" } },
            "",
          );
          assert.equal(plan.ready, false, `${tag} (Copy folder over file must block)`);
          assert.ok(plan.blockerItems?.some((b) => b.code === "file-folder-clash"), `${tag}: Copy expected file-folder-clash`);
        }
      }
    }
  }
});

test("Fix3 Finding 2: non-table Unicode pairs stay distinct histories and never overwrite on real NTFS", { skip: process.platform !== "win32" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cadtree-fix3-f2-"));
  try {
    const distinctPairs: [string, string, string][] = [
      ["Georgian", "\u1c90", "\u10d0"],
      ["Cyrillic-1C89", "\u1c89", "\u1c8a"],
      ["Latin-A7CB", "\ua7cb", "\u0264"],
    ];
    for (const [label, older, newer] of distinctPairs) {
      const projDir = path.join(tmp, label);
      fs.mkdirSync(projDir);
      const projAdapter = new RealFileSystemAdapter(nodeDirectoryHandle(projDir));
      const vault = await projAdapter.getDirectory(["vault"], { create: true });
      const main = await projAdapter.getDirectory(["working", "main"], { create: true });
      const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
      await main.writeFileText([older], "V1 BYTES");
      await initializeProjectVault(main, vault, label);
      const v1 = (await captureRevision(main, vault, {
        branchId: MAIN,
        summary: "V1",
        notes,
        workingFolders: folders,
      })).revision.manifest.revisionId;
      await main.removeEntry([older]);
      await main.writeFileText([newer], "V2 BYTES");
      const v2 = (await captureRevision(main, vault, {
        branchId: MAIN,
        summary: "V2",
        notes,
        workingFolders: folders,
      })).revision.manifest.revisionId;
      const state = await openExistingVault(vault);
      assert.notEqual(
        state.components!.revisions[v2].files.find((f) => f.path === newer)!.componentId,
        state.components!.revisions[v1].files.find((f) => f.path === older)!.componentId,
        `${label}: must keep separate componentIds`,
      );
      await main.writeFileText([newer], "UNSAVED");
      const scan = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
      const plan = buildReplacePlan(state, scan, v1, [older], "restore-file");
      assert.equal(plan.ready, true, `${label}: distinct names plan as add`);
      assert.equal(plan.actions[0].operation, "add", label);
      // Wait: NTFS sees them as distinct, so Get V1 keeps UNSAVED untouched and adds older alongside newer.
      await replaceWorkingFiles(vault, projAdapter, {
        mode: "restore-file",
        projectId: state.project.projectId,
        branchId: MAIN,
        targetRevisionId: v1,
        paths: [older],
        expectedPlanHash: replacePlanHash(plan),
        workingFolders: folders,
      });
      assert.equal(await main.readFileText([newer]), "UNSAVED", `${label}: newer file must be untouched`);
      assert.equal(await main.readFileText([older]), "V1 BYTES", `${label}: older file restored cleanly`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Fix3 Finding 3: excluded sibling pairs (sharp s/SS, final sigma/Sigma, dotless i/I) save cleanly alongside unrelated edits", async () => {
  const siblingPairs: [string, string, string][] = [
    ["sharp-s", "\u00df", "SS"],
    ["final-sigma", "\u03c2", "\u03a3"],
    ["dotless-i", "\u0131", "I"],
  ];
  for (const [label, a, b] of siblingPairs) {
    const vault = mem("Vault", false);
    const main = mem("Main", false);
    const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
    await write(main, a, "alpha");
    await write(main, b, "beta");
    await write(main, "unrelated.txt", "u1");
    await initializeProjectVault(main, vault, `Sib-${label}`);
    const v1 = await captureRevision(main, vault, {
      branchId: MAIN,
      summary: "V1 siblings",
      notes,
      workingFolders: folders,
    });
    assert.ok(v1.revision.manifest.files.length === 3, `${label}: both siblings and unrelated saved`);
    await write(main, "unrelated.txt", "u2");
    const v2 = await captureRevision(main, vault, {
      branchId: MAIN,
      summary: "V2 unrelated edit",
      notes,
      workingFolders: folders,
    });
    assert.ok(v2.revision.manifest.displayNumber === 2, `${label}: unrelated edit saves`);
    // Discard on the unrelated file must not be blocked by the siblings either.
    const state = await openExistingVault(vault);
    await write(main, "unrelated.txt", "u3");
    const scan = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
    const dPlan = buildReplacePlan(state, scan, v2.revision.manifest.revisionId, ["unrelated.txt"], "discard");
    assert.equal(dPlan.ready, true, `${label}: unrelated Discard must stay ready`);
  }
});

test("Fix3 Finding 4: pairCaseOnlyRenames and classifyScanCaseChanges do linear work (no all-pairs loops)", async () => {
  const { pairCaseOnlyRenames } = await import("./case-paths");
  let reads = 0;
  const counted = (arr: string[]) =>
    new Proxy(arr, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
  const n = 1000;
  const before = Array.from({ length: n }, (_, i) => `Parts${Math.floor(i / 20)}/part${String(i).padStart(4, "0")}.prt`);
  const after = before.map((p) => p.replace("Parts", "parts").replace("part", "PART"));
  const pairs = pairCaseOnlyRenames(counted(before), counted(after));
  assert.equal(pairs.size, n);
  assert.ok(reads <= n * 6, `expected linear element reads <= ${n * 6}, got ${reads}`);
});

test("Fix3 Finding 5: Get this version blocked by separate identities returns blocked (never unselected) and states known facts", async () => {
  const vault = mem("Vault", true);
  const main = mem("Main", true);
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "Part.SLDPRT", "v1");
  await initializeProjectVault(main, vault, "F5Get");
  const v1 = await captureRevision(main, vault, { branchId: MAIN, summary: "V1", notes, workingFolders: folders });
  await replace(main, "Part.SLDPRT", "PART.SLDPRT", "v2");
  const s1 = await openExistingVault(vault);
  const scan1 = await scanBranchChanges(main, MAIN, v1.revision.manifest);
  const { createIdentityReview } = await import("./component-identity");
  await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "V2 new ID",
    notes,
    workingFolders: folders,
    identityReview: createIdentityReview(s1, scan1, [], ["PART.SLDPRT"]),
  });
  const state = await openExistingVault(vault);
  const scan2 = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
  const plan = buildReplacePlan(state, scan2, v1.revision.manifest.revisionId, ["Part.SLDPRT"], "restore-file");
  assert.equal(plan.ready, false);
  assert.ok(plan.blockerItems?.some((b) => b.code === "identity"));
  assert.doesNotMatch(plan.blockers.join(" "), /older version of cAdtree/i);
  assert.match(plan.blockers.join(" "), /tracked as two different files/i);
  assert.equal(plan.keptSpellings.length, 1);
  assert.equal(plan.keptSpellings[0].outcome, "blocked");
});

test("Fix3 Finding 6: classifyScanCaseChanges distinguishes empty-folder and unreadable changes from file changes", async () => {
  const vault = mem("Vault", true);
  const main = mem("Main", true);
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "Parts/a.prt", "same");
  await initializeProjectVault(main, vault, "F6Empty");
  const v1 = await captureRevision(main, vault, { branchId: MAIN, summary: "V1", notes, workingFolders: folders });
  await main.removeEntry(["Parts"], { recursive: true });
  await write(main, "parts/a.prt", "same");
  await main.getDirectory(["parts", "EmptySub"], { create: true });
  const scan = await scanBranchChanges(main, MAIN, v1.revision.manifest);
  const classified = classifyScanCaseChanges(scan);
  assert.equal(classified.spellingOnlyDirectories.length, 1);
  assert.equal(classified.spellingOnlyDirectories[0].contentsMatch, false);
  assert.equal(classified.spellingOnlyDirectories[0].hasFileChanges, false);
  assert.equal(classified.spellingOnlyDirectories[0].hasFolderChanges, true);
  assert.equal(classified.spellingOnlyDirectories[0].hasUnreadable, false);
});

test("Fix3 Finding 7: folder named 'contents already match' produces typed file-folder-clash blocker", async () => {
  const vault = mem("Vault", true);
  const main = mem("Main", true);
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  const weirdFolder = "Parts contents already match";
  const weirdFile = "parts contents already match";
  await main.getDirectory([weirdFolder], { create: true });
  await write(main, "keep.txt", "ok");
  await initializeProjectVault(main, vault, "F7Weird");
  await captureRevision(main, vault, { branchId: MAIN, summary: "V1", notes, workingFolders: folders });
  await main.removeEntry([weirdFolder], { recursive: true });
  await write(main, weirdFile, "replaced");
  const state = await openExistingVault(vault);
  const scan = await scanForReplace(main, MAIN, getBranchBaseline(state, MAIN)!);
  const plan = buildReplacePlan(state, scan, getBranchBaseline(state, MAIN)!.revisionId, [weirdFolder, weirdFile], "discard");
  assert.equal(plan.ready, false);
  assert.ok(plan.blockerItems?.some((b) => b.code === "file-folder-clash"));
  assert.ok(!plan.blockerItems?.every((b) => b.code === "spelling-only"));
});
