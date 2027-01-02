import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  InMemoryFileSystemAdapter,
  RealFileSystemAdapter,
  type FileSystemDirectoryAdapter,
} from "./fs-adapter";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import { createDesignBranch } from "./branch-service";
import {
  buildApplyPreview,
  buildReplacePlan,
  findAsciiFilePairs,
  prepareApplyPreview,
  replacePlanHash,
} from "./apply-preview";
import {
  applyAndSave,
  applicationReview,
  applyUnderLock,
  recoverApplication,
  replaceWorkingFiles,
  scanForReplace,
} from "./application-service";
import { branchApplications } from "./application-records";
import { getBranchBaseline } from "./branch-state";
import { createIdentityReview, possibleRenames } from "./component-identity";
import { withProjectWriterLock } from "./locks";
import { scanBranchChanges } from "./scanner";
import { createHome, createHomeWorkspace, openHome } from "./home-service";
import { importProject } from "./workspace-service";
import { InMemoryDriveAdapter } from "../backup/drive-adapter";
import { backupHomeToDrive, listDriveHomeBackups, restoreHomeFromDrive } from "../backup/drive-backup-service";
import { discardAllPaths } from "../app/useDiscardActions";

const notes = { problem: "", modification: "Saved", observations: "" };
const MAIN = "branch-main";

const write = (dir: FileSystemDirectoryAdapter, rel: string, text: string) =>
  dir.writeFileText(rel.split("/"), text);

async function replaceRename(
  dir: FileSystemDirectoryAdapter,
  from: string,
  to: string,
  text: string,
) {
  await dir.removeEntry(from.split("/"));
  await write(dir, to, text);
}

/** Minimal Node-backed FileSystemDirectoryHandle for real disposable NTFS testing. */
function nodeDirHandle(dirPath: string): FileSystemDirectoryHandle {
  const fileHandle = (full: string, name: string): FileSystemFileHandle =>
    ({
      kind: "file",
      name,
      isSameEntry: async (other: FileSystemHandle) =>
        other.kind === "file" &&
        path.resolve(full).toLowerCase() === path.resolve((other as any)._full ?? "").toLowerCase(),
      getFile: async () => {
        const data = await fsp.readFile(full);
        const st = await fsp.stat(full);
        return new File([data], name, { lastModified: st.mtimeMs });
      },
      createWritable: async () => {
        const tmp = `${full}.crswap`;
        const chunks: Uint8Array[] = [];
        return {
          write: async (chunk: any) => {
            if (chunk instanceof Uint8Array) chunks.push(chunk);
            else if (chunk instanceof ArrayBuffer) chunks.push(new Uint8Array(chunk));
            else if (typeof chunk === "string") chunks.push(new TextEncoder().encode(chunk));
            else if (ArrayBuffer.isView(chunk))
              chunks.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
            else throw new Error("Unsupported chunk");
          },
          close: async () => {
            await fsp.writeFile(tmp, Buffer.concat(chunks));
            await fsp.rename(tmp, full);
          },
          abort: async () => {
            await fsp.rm(tmp, { force: true });
          },
        } as unknown as FileSystemWritableFileStream;
      },
      _full: full,
    }) as unknown as FileSystemFileHandle;

  const handle: any = {
    kind: "directory",
    name: path.basename(dirPath),
    _full: dirPath,
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
    isSameEntry: async (other: any) =>
      other?.kind === "directory" &&
      path.resolve(dirPath).toLowerCase() === path.resolve(other._full ?? "").toLowerCase(),
    resolve: async (desc: any) => {
      const target = path.resolve(desc?._full ?? "");
      const base = path.resolve(dirPath);
      if (target.toLowerCase() === base.toLowerCase()) return [];
      const rel = path.relative(base, target);
      if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
      return rel.split(path.sep);
    },
    getDirectoryHandle: async (name: string, opts?: { create?: boolean }) => {
      const child = path.join(dirPath, name);
      if (opts?.create) await fsp.mkdir(child, { recursive: true });
      const st = await fsp.stat(child);
      if (!st.isDirectory()) throw new DOMException("Not a directory", "TypeMismatchError");
      return nodeDirHandle(child);
    },
    getFileHandle: async (name: string, opts?: { create?: boolean }) => {
      const child = path.join(dirPath, name);
      if (opts?.create && !fs.existsSync(child)) await fsp.writeFile(child, Buffer.alloc(0));
      const st = await fsp.stat(child);
      if (!st.isFile()) throw new DOMException("Not a file", "TypeMismatchError");
      return fileHandle(child, name);
    },
    removeEntry: async (name: string, opts?: { recursive?: boolean }) => {
      await fsp.rm(path.join(dirPath, name), { recursive: Boolean(opts?.recursive), force: false });
    },
    async *[Symbol.asyncIterator]() {
      const entries = await fsp.readdir(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dirPath, entry.name);
        yield [entry.name, entry.isDirectory() ? nodeDirHandle(full) : fileHandle(full, entry.name)];
      }
    },
  };
  return handle as FileSystemDirectoryHandle;
}

async function setupProject(
  makeDir: (name: string) => Promise<FileSystemDirectoryAdapter>,
  older: string,
  newer: string,
  options: { confirmRename?: boolean; sameBytes?: boolean } = {},
) {
  const project = await makeDir("Project");
  const workingRoot = await project.getDirectory(["working"], { create: true });
  const main = await workingRoot.getDirectory(["main"], { create: true });
  const vault = await project.getDirectory(["vault"], { create: true });
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, older, "older bytes");
  await write(main, "other.txt", "o1");
  await initializeProjectVault(main, vault, "LetterCase");
  const v1 = (
    await captureRevision(main, vault, {
      branchId: MAIN,
      summary: "V1",
      notes,
      workingFolders: folders,
    })
  ).revision.manifest.revisionId;
  const v2Bytes = options.sameBytes ? "older bytes" : "newer bytes";
  await replaceRename(main, older, newer, v2Bytes);
  await write(main, "other.txt", "o2");
  let identityReview;
  if (options.confirmRename) {
    const state = await openExistingVault(vault);
    const scan = await scanBranchChanges(main, MAIN, state.revisions[0].manifest);
    identityReview = createIdentityReview(state, scan, [{ from: older, to: newer }], []);
  }
  const v2 = (
    await captureRevision(main, vault, {
      branchId: MAIN,
      summary: "V2",
      notes,
      workingFolders: folders,
      ...(identityReview ? { identityReview } : {}),
    })
  ).revision.manifest.revisionId;
  return { project, workingRoot, main, vault, folders, v1, v2 };
}

function makeAllChoices(context: { rows: { path: string; kind: string }[] }) {
  return Object.fromEntries(
    context.rows
      .filter((row) => row.kind === "available")
      .map((row) => [row.path, { selected: true, decision: "use-source" as const }]),
  );
}

const memMaker = async (name: string): Promise<FileSystemDirectoryAdapter> =>
  new InMemoryFileSystemAdapter(name);

for (const [older, newer, label] of [
  ["Bracket.SLDPRT", "BRACKET.SLDPRT", "root"],
  ["Parts/Sub/Arm.prt", "Parts/Sub/arm.prt", "deep folder"],
]) {
  test(`Bring back allows confirmed A-Z pair (${label}), writes into disk name, skips same bytes`, async () => {
    // Different bytes
    const f = await setupProject(memMaker, older, newer, { confirmRename: true, sameBytes: false });
    const prep = prepareApplyPreview(await openExistingVault(f.vault), f.v1, MAIN, "revert");
    assert.equal(prep.status, "available");
    const choices = makeAllChoices(prep.context);
    const plan = buildApplyPreview(prep.context, choices, "revert");
    assert.equal(plan.ready, true, plan.blockers.join(" "));
    assert.deepEqual(plan.keptSpellings, [{ onDisk: newer, wanted: older, sameBytes: false }]);
    assert.deepEqual(plan.actions.map((a) => a.path).sort(), [newer, "other.txt"].sort());
    const saved = await applyAndSave(f.vault, applicationReview(plan, choices), {
      workingFolders: f.folders,
    });
    assert.equal(saved.status, "saved");
    assert.equal(await f.main.readFileText(newer.split("/")), "older bytes");
    assert.equal(await f.main.readFileText(["other.txt"]), "o1");
    const entries = await f.main.getDirectory(newer.split("/").slice(0, -1)).then((d) => d.listEntries());
    assert.ok(entries.some((e) => e.name === newer.split("/").at(-1)));
    assert.ok(!entries.some((e) => e.name === older.split("/").at(-1)));

    // Same bytes: writes nothing for the paired file
    const s = await setupProject(memMaker, older, newer, { confirmRename: true, sameBytes: true });
    const sPrep = prepareApplyPreview(await openExistingVault(s.vault), s.v1, MAIN, "revert");
    assert.equal(sPrep.status, "available");
    const sPlan = buildApplyPreview(sPrep.context, makeAllChoices(sPrep.context), "revert");
    assert.equal(sPlan.ready, true, sPlan.blockers.join(" "));
    assert.deepEqual(sPlan.keptSpellings, [{ onDisk: newer, wanted: older, sameBytes: true }]);
    assert.deepEqual(sPlan.actions.map((a) => a.path), ["other.txt"]);
  });

  test(`Discard allows unsaved A-Z pair (${label}): different bytes writes disk name, same bytes writes nothing`, async () => {
    const f = await setupProject(memMaker, older, older, { sameBytes: true });
    await write(f.main, "other.txt", "o2");
    await replaceRename(f.main, older, newer, "edited bytes");
    const state = await openExistingVault(f.vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    const scan = await scanForReplace(f.main, MAIN, baseline);
    const plan = buildReplacePlan(state, scan, baseline.revisionId, discardAllPaths(scan, baseline));
    assert.equal(plan.ready, true, plan.blockers.join(" "));
    assert.deepEqual(plan.keptSpellings, [{ onDisk: newer, wanted: older, sameBytes: false }]);
    assert.deepEqual(plan.actions.map((a) => a.path), [newer]);
    const res = await replaceWorkingFiles(f.vault, f.project, {
      mode: "discard",
      projectId: state.project.projectId,
      branchId: MAIN,
      targetRevisionId: baseline.revisionId,
      paths: discardAllPaths(scan, baseline),
      expectedPlanHash: replacePlanHash(plan),
      workingFolders: f.folders,
    });
    assert.ok(res.keptAs);
    assert.equal(await f.main.readFileText(newer.split("/")), "older bytes");

    // Same bytes -> nothing written, plain message
    await replaceRename(f.main, newer, newer, "older bytes");
    const scan2 = await scanForReplace(f.main, MAIN, baseline);
    const plan2 = buildReplacePlan(state, scan2, baseline.revisionId, discardAllPaths(scan2, baseline));
    assert.equal(plan2.ready, false);
    assert.equal(plan2.actions.length, 0);
    assert.deepEqual(plan2.keptSpellings, [{ onDisk: newer, wanted: older, sameBytes: true }]);
    assert.match(plan2.blockers[0], /Only A-Z capital letters differ/);
    assert.match(plan2.blockers[0], /contents match/);
  });

  test(`Get this version allows confirmed A-Z pair (${label}) and keeps disk spelling`, async () => {
    const f = await setupProject(memMaker, older, newer, { confirmRename: true, sameBytes: false });
    const state = await openExistingVault(f.vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    const scan = await scanForReplace(f.main, MAIN, baseline);
    const plan = buildReplacePlan(state, scan, f.v1, [older], "restore-file");
    assert.equal(plan.ready, true, plan.blockers.join(" "));
    assert.deepEqual(plan.keptSpellings, [{ onDisk: newer, wanted: older, sameBytes: false }]);
    assert.deepEqual(plan.actions.map((a) => a.path), [newer]);
    await replaceWorkingFiles(f.vault, f.project, {
      mode: "restore-file",
      projectId: state.project.projectId,
      branchId: MAIN,
      targetRevisionId: f.v1,
      paths: [older],
      expectedPlanHash: replacePlanHash(plan),
      workingFolders: f.folders,
    });
    assert.equal(await f.main.readFileText(newer.split("/")), "older bytes");
  });
}

test("Copy files allows confirmed A-Z pair, respects unticked subset, keeps Main spelling", async () => {
  const f = await setupProject(memMaker, "Bracket.SLDPRT", "Bracket.SLDPRT", { sameBytes: true });
  const side = await createDesignBranch({
    vaultDir: f.vault,
    destinationParent: new InMemoryFileSystemAdapter("Cases"),
    workingFolders: f.folders,
    sourceRevisionId: f.v1,
    name: "Side",
    reason: "",
  });
  await replaceRename(side.workingDir, "Bracket.SLDPRT", "BRACKET.SLDPRT", "side bytes");
  await write(side.workingDir, "other.txt", "side other");
  const sState = await openExistingVault(f.vault);
  const sScan = await scanBranchChanges(side.workingDir, side.branch.branchId, sState.revisions[0].manifest);
  const sideRev = await captureRevision(side.workingDir, f.vault, {
    branchId: side.branch.branchId,
    summary: "Side rename",
    notes,
    identityReview: createIdentityReview(sState, sScan, [{ from: "Bracket.SLDPRT", to: "BRACKET.SLDPRT" }], []),
    workingFolders: { ...f.folders, [side.branch.branchId]: side.workingDir },
  });
  const prep = prepareApplyPreview(await openExistingVault(f.vault), sideRev.revision.manifest.revisionId, MAIN, "merge");
  assert.equal(prep.status, "available");
  // Untick other.txt -> copy only the paired file
  const choices = { "Bracket.SLDPRT": { selected: true, decision: "use-source" as const } };
  const plan = buildApplyPreview(prep.context, choices, "copy pair");
  assert.equal(plan.ready, true, plan.blockers.join(" "));
  assert.deepEqual(plan.actions.map((a) => a.path), ["Bracket.SLDPRT"]);
  assert.deepEqual(plan.keptSpellings, [{ onDisk: "Bracket.SLDPRT", wanted: "BRACKET.SLDPRT", sameBytes: false }]);
  await applyAndSave(f.vault, applicationReview(plan, choices), {
    workingFolders: { ...f.folders, [side.branch.branchId]: side.workingDir },
  });
  assert.equal(await f.main.readFileText(["Bracket.SLDPRT"]), "side bytes");
  assert.equal(await f.main.readFileText(["other.txt"]), "o2");
});

test("Copy files allows confirmed A-Z pair in a deep folder and skips same-byte pair", async () => {
  const f = await setupProject(memMaker, "Parts/Sub/Bracket.SLDPRT", "Parts/Sub/Bracket.SLDPRT", { sameBytes: true });
  const side = await createDesignBranch({
    vaultDir: f.vault,
    destinationParent: new InMemoryFileSystemAdapter("Cases"),
    workingFolders: f.folders,
    sourceRevisionId: f.v1,
    name: "DeepSide",
    reason: "",
  });
  await replaceRename(side.workingDir, "Parts/Sub/Bracket.SLDPRT", "Parts/Sub/BRACKET.SLDPRT", "older bytes");
  await write(side.workingDir, "other.txt", "side other");
  const sState = await openExistingVault(f.vault);
  const sScan = await scanBranchChanges(side.workingDir, side.branch.branchId, sState.revisions[0].manifest);
  const sideRev = await captureRevision(side.workingDir, f.vault, {
    branchId: side.branch.branchId,
    summary: "Deep same-byte rename",
    notes,
    identityReview: createIdentityReview(sState, sScan, [{ from: "Parts/Sub/Bracket.SLDPRT", to: "Parts/Sub/BRACKET.SLDPRT" }], []),
    workingFolders: { ...f.folders, [side.branch.branchId]: side.workingDir },
  });
  const prep = prepareApplyPreview(await openExistingVault(f.vault), sideRev.revision.manifest.revisionId, MAIN, "merge");
  assert.equal(prep.status, "available");
  const row = prep.context.rows.find((r) => r.path === "Parts/Sub/Bracket.SLDPRT");
  assert.ok(row?.keptSpelling);
  assert.equal(row.keptSpelling.sameBytes, true);
  assert.equal(row.kind, "no-source-change");
  const choices = { "other.txt": { selected: true, decision: "use-source" as const } };
  const plan = buildApplyPreview(prep.context, choices, "copy other only");
  assert.equal(plan.ready, true, plan.blockers.join(" "));
  assert.deepEqual(plan.actions.map((a) => a.path), ["other.txt"]);
  await applyAndSave(f.vault, applicationReview(plan, choices), {
    workingFolders: { ...f.folders, [side.branch.branchId]: side.workingDir },
  });
  assert.equal(await f.main.readFileText(["Parts", "Sub", "Bracket.SLDPRT"]), "older bytes");
  assert.equal(await f.main.readFileText(["other.txt"]), "side other");
});

test("guard: unrelated clash elsewhere stays blocked while allowed pair is paired", () => {
  const pairs = findAsciiFilePairs({
    onDiskFiles: ["BRACKET.SLDPRT", "parts/x.txt"],
    wantedFiles: ["Bracket.SLDPRT", "Parts/x.txt"],
    directories: ["parts", "Parts"],
  });
  assert.deepEqual(pairs, [{ onDisk: "BRACKET.SLDPRT", wanted: "Bracket.SLDPRT" }]);
});

test("still refused with clear reasons: folder, file in folder, duplicates, non-ASCII, mixed, file/folder, unreadable", async () => {
  // Helper assertions on findAsciiFilePairs
  assert.deepEqual(findAsciiFilePairs({ onDiskFiles: ["parts/a.txt"], wantedFiles: ["Parts/a.txt"], directories: ["parts", "Parts"] }), []);
  assert.deepEqual(findAsciiFilePairs({ onDiskFiles: ["A.txt", "a.txt"], wantedFiles: ["A.TXT"] }), []);
  assert.deepEqual(findAsciiFilePairs({ onDiskFiles: ["a.txt"], wantedFiles: ["A.txt", "A.TXT"] }), []);
  assert.deepEqual(findAsciiFilePairs({ onDiskFiles: ["\u0141.prt"], wantedFiles: ["\u0142.prt"] }), []);
  assert.deepEqual(findAsciiFilePairs({ onDiskFiles: ["A\u0141.prt"], wantedFiles: ["a\u0142.prt"] }), []);
  assert.deepEqual(findAsciiFilePairs({ onDiskFiles: ["Parts"], wantedFiles: ["parts"], directories: ["parts"] }), []);
  assert.deepEqual(findAsciiFilePairs({ onDiskFiles: ["a.txt"], wantedFiles: ["A.txt"], unreadable: ["a.txt"] }), []);

  // End-to-end blocker messages in buildReplacePlan
  const checkDiscardBlock = async (
    setup: (m: FileSystemDirectoryAdapter) => Promise<void>,
    mutate: (m: FileSystemDirectoryAdapter) => Promise<void>,
    paths: string[],
    pattern: RegExp,
    label: string,
  ) => {
    const project = new InMemoryFileSystemAdapter("P");
    const main = await project.getDirectory(["working", "main"], { create: true });
    const vault = await project.getDirectory(["vault"], { create: true });
    await setup(main);
    await initializeProjectVault(main, vault, "Blocked");
    await captureRevision(main, vault, { branchId: MAIN, summary: "V1", notes, workingFolders: { [MAIN]: main } });
    await mutate(main);
    const state = await openExistingVault(vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    const scan = await scanForReplace(main, MAIN, baseline);
    const plan = buildReplacePlan(state, scan, baseline.revisionId, paths);
    assert.equal(plan.ready, false, label);
    assert.match(plan.blockers.join(" "), pattern, `${label}: ${plan.blockers.join(" ")}`);
  };

  await checkDiscardBlock(
    (m) => write(m, "Parts/a.txt", "1"),
    async (m) => { await m.removeEntry(["Parts"], { recursive: true }); await write(m, "parts/a.txt", "1"); },
    ["Parts", "parts", "Parts/a.txt", "parts/a.txt"],
    /not folders/,
    "folder differs in capitals",
  );
  await checkDiscardBlock(
    (m) => write(m, "\u0141.prt", "1"),
    async (m) => replaceRename(m, "\u0141.prt", "\u0142.prt", "1"),
    ["\u0141.prt", "\u0142.prt"],
    /not other alphabets/,
    "non-ASCII U+0141/U+0142",
  );
  await checkDiscardBlock(
    (m) => write(m, "A\u0141.prt", "1"),
    async (m) => replaceRename(m, "A\u0141.prt", "a\u0142.prt", "1"),
    ["A\u0141.prt", "a\u0142.prt"],
    /not other alphabets/,
    "mixed A-Z and U+0141/U+0142",
  );
  await checkDiscardBlock(
    (m) => write(m, "Parts", "1"),
    async (m) => { await m.removeEntry(["Parts"]); await m.getDirectory(["parts"], { create: true }); },
    ["Parts", "parts"],
    /not folders/,
    "file against folder",
  );

  // Unreadable paired file
  const f = await setupProject(memMaker, "Bracket.SLDPRT", "Bracket.SLDPRT", { sameBytes: true });
  await replaceRename(f.main, "Bracket.SLDPRT", "BRACKET.SLDPRT", "edited");
  (f.main as InMemoryFileSystemAdapter).markFileUnreadable(["BRACKET.SLDPRT"], "locked");
  const uState = await openExistingVault(f.vault);
  const uBase = getBranchBaseline(uState, MAIN)!;
  const uScan = await scanForReplace(f.main, MAIN, uBase);
  const uPlan = buildReplacePlan(uState, uScan, uBase.revisionId, ["BRACKET.SLDPRT", "Bracket.SLDPRT"]);
  assert.equal(uPlan.ready, false);
  assert.equal(uPlan.unread, true);
  assert.match(uPlan.blockers.join(" "), /Can't read/);
});

test("guard: importProject refuses U+0141 and U+0142 folders before Drive backup; healthy home restores", async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "cadtree-drive-guard-"));
  try {
    const home = new InMemoryFileSystemAdapter("Home");
    await createHome(home);
    const ws = (await createHomeWorkspace(home, "WS")).workspace;
    const src = new InMemoryFileSystemAdapter("Src");
    await write(src, "\u0141/a.txt", "a");
    await write(src, "\u0142/b.txt", "b");
    await assert.rejects(importProject(ws.root, src, "Polish"), /collision|capital/i);

    // Also prove a Drive backup of a healthy home restores normally without touching backup code
    const cleanSrc = new InMemoryFileSystemAdapter("Clean");
    await write(cleanSrc, "ok.txt", "ok");
    const proj = await importProject(ws.root, cleanSrc, "Clean");
    await captureRevision(proj.workingFolders[MAIN]!, proj.vaultDir, { branchId: MAIN, summary: "V1", notes });
    const drive = new InMemoryDriveAdapter();
    await backupHomeToDrive({ homeRoot: home, drive });
    const backups = await listDriveHomeBackups(drive);
    const restoreDir = new RealFileSystemAdapter(nodeDirHandle(tmp));
    const restored = await restoreHomeFromDrive({ drive, backup: backups[0], destinationRoot: restoreDir });
    assert.equal(restored.projectsRestored, 1);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("interrupted operation and recovery for an allowed A-Z pair restores previous bytes after write begins", async () => {
  const g = await setupProject(memMaker, "Bracket.SLDPRT", "BRACKET.SLDPRT", { confirmRename: true, sameBytes: false });
  const gPrep = prepareApplyPreview(await openExistingVault(g.vault), g.v1, MAIN, "revert");
  assert.equal(gPrep.status, "available");
  const gChoices = makeAllChoices(gPrep.context);
  const gPlan = buildApplyPreview(gPrep.context, gChoices, "recover");
  assert.equal(gPlan.ready, true);
  let wroteBracket = false;
  (g.main as InMemoryFileSystemAdapter).setHooks({
    onAfterWrite: (fullPath) => {
      if (fullPath.endsWith("BRACKET.SLDPRT")) {
        wroteBracket = true;
        throw new Error("Simulated crash right after writing BRACKET.SLDPRT");
      }
    },
  });
  await assert.rejects(
    withProjectWriterLock(gPlan.projectId, (lock) =>
      applyUnderLock(g.vault, applicationReview(gPlan, gChoices), { workingFolders: g.folders }, lock),
    ),
    /Simulated crash/,
  );
  assert.equal(wroteBracket, true, "test must stop after BRACKET.SLDPRT was written");
  (g.main as InMemoryFileSystemAdapter).setHooks({ onAfterWrite: undefined });
  assert.equal(await g.main.readFileText(["BRACKET.SLDPRT"]), "older bytes");

  await write(g.main, "unsaved.txt", "keep me");
  const [pending] = branchApplications(await openExistingVault(g.vault), MAIN);
  assert.equal(pending.status, "unresolved");
  const recovered = await recoverApplication(g.vault, gPlan.projectId, MAIN, pending.operationId, {
    workingFolders: g.folders,
  });
  assert.deepEqual(recovered.manualPaths, []);
  assert.equal(await g.main.readFileText(["BRACKET.SLDPRT"]), "newer bytes");
  assert.equal(await g.main.readFileText(["unsaved.txt"]), "keep me");
});

test("guard: hand rename: possibleRenames matches same-bytes A-Z rename and skips modified bytes", async () => {
  const f = await setupProject(memMaker, "Bracket.SLDPRT", "Bracket.SLDPRT", { sameBytes: true });
  const state = await openExistingVault(f.vault);
  const baseline = getBranchBaseline(state, MAIN)!;
  await replaceRename(f.main, "Bracket.SLDPRT", "BRACKET.SLDPRT", "older bytes");
  const sameScan = await scanBranchChanges(f.main, MAIN, baseline);
  assert.deepEqual(possibleRenames(sameScan), [
    { from: "Bracket.SLDPRT", candidates: ["BRACKET.SLDPRT"] },
  ]);

  await write(f.main, "BRACKET.SLDPRT", "different bytes");
  const diffScan = await scanBranchChanges(f.main, MAIN, baseline);
  assert.deepEqual(possibleRenames(diffScan), [{ from: "Bracket.SLDPRT", candidates: [] }]);
});

test("real disposable NTFS folder: Bring back, Discard, and Get this version keep disk spelling", async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "cadtree-ntfs-case-"));
  try {
    const ntfsMaker = async (name: string): Promise<FileSystemDirectoryAdapter> => {
      const dir = path.join(tmp, name);
      await fsp.mkdir(dir, { recursive: true });
      return new RealFileSystemAdapter(nodeDirHandle(dir));
    };
    const f = await setupProject(ntfsMaker, "Bracket.SLDPRT", "BRACKET.SLDPRT", {
      confirmRename: true,
      sameBytes: false,
    });
    // Bring back
    const prep = prepareApplyPreview(await openExistingVault(f.vault), f.v1, MAIN, "revert");
    assert.equal(prep.status, "available");
    const choices = makeAllChoices(prep.context);
    const plan = buildApplyPreview(prep.context, choices, "ntfs bring back");
    assert.equal(plan.ready, true, plan.blockers.join(" "));
    const res = await applyAndSave(f.vault, applicationReview(plan, choices), {
      workingFolders: f.folders,
    });
    assert.equal(res.status, "saved");
    const diskNames = await fsp.readdir(path.join(tmp, "Project", "working", "main"));
    assert.ok(diskNames.includes("BRACKET.SLDPRT"), diskNames.join(", "));
    assert.equal(await fsp.readFile(path.join(tmp, "Project", "working", "main", "BRACKET.SLDPRT"), "utf8"), "older bytes");

    // Get this version with an ACTUAL A-Z pair: V1 has Bracket.SLDPRT, V3 has BRACKET.SLDPRT
    const state = await openExistingVault(f.vault);
    await write(f.main, "BRACKET.SLDPRT", "edited on disk");
    const scan = await scanForReplace(f.main, MAIN, getBranchBaseline(state, MAIN)!);
    const getPlan = buildReplacePlan(state, scan, f.v1, ["Bracket.SLDPRT"], "restore-file");
    assert.equal(getPlan.ready, true, getPlan.blockers.join(" "));
    assert.deepEqual(getPlan.keptSpellings, [{ onDisk: "BRACKET.SLDPRT", wanted: "Bracket.SLDPRT", sameBytes: false }]);
    await replaceWorkingFiles(f.vault, f.project, {
      mode: "restore-file",
      projectId: state.project.projectId,
      branchId: MAIN,
      targetRevisionId: f.v1,
      paths: ["Bracket.SLDPRT"],
      expectedPlanHash: replacePlanHash(getPlan),
      workingFolders: f.folders,
    });
    assert.equal(await f.main.readFileText(["BRACKET.SLDPRT"]), "older bytes");

    // Discard with an ACTUAL A-Z pair on NTFS: disk has bracket.sldprt (unsaved rename + edit), V3 has BRACKET.SLDPRT
    await replaceRename(f.main, "BRACKET.SLDPRT", "bracket.sldprt", "unsaved ntfs edit");
    const dScan = await scanForReplace(f.main, MAIN, getBranchBaseline(state, MAIN)!);
    const dPlan = buildReplacePlan(state, dScan, getBranchBaseline(state, MAIN)!.revisionId, discardAllPaths(dScan, getBranchBaseline(state, MAIN)!));
    assert.equal(dPlan.ready, true, dPlan.blockers.join(" "));
    assert.deepEqual(dPlan.keptSpellings, [{ onDisk: "bracket.sldprt", wanted: "BRACKET.SLDPRT", sameBytes: false }]);
    await replaceWorkingFiles(f.vault, f.project, {
      mode: "discard",
      projectId: state.project.projectId,
      branchId: MAIN,
      targetRevisionId: getBranchBaseline(state, MAIN)!.revisionId,
      paths: discardAllPaths(dScan, getBranchBaseline(state, MAIN)!),
      expectedPlanHash: replacePlanHash(dPlan),
      workingFolders: f.folders,
    });
    const finalNames = await fsp.readdir(path.join(tmp, "Project", "working", "main"));
    assert.ok(finalNames.includes("bracket.sldprt"), finalNames.join(", "));
    assert.equal(await fsp.readFile(path.join(tmp, "Project", "working", "main", "bracket.sldprt"), "utf8"), "older bytes");
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
