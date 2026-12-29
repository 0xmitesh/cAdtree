import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryFileSystemAdapter, type FileSystemDirectoryAdapter } from "./fs-adapter";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import { enableComponentTracking } from "./component-identity";
import { getBranchBaseline } from "./branch-state";
import { scanBranchChanges } from "./scanner";
import {
  buildApplyPreview,
  buildReplacePlan,
  findAsciiFilePairs,
  prepareApplyPreview,
  replacePlanHash,
} from "./apply-preview";
import { replaceWorkingFiles, scanForReplace } from "./application-service";
import { branchApplications } from "./application-records";
import { scenarioState } from "../../tests/history-data";
import { createDesignBranch } from "./branch-service";

const notes = { problem: "", modification: "Saved", observations: "" };
const MAIN = "branch-main";
const write = (dir: FileSystemDirectoryAdapter, rel: string, text: string) =>
  dir.writeFileText(rel.split("/"), text);

async function makeProject() {
  const project = new InMemoryFileSystemAdapter("Project");
  const main = await project.getDirectory(["working", "main"], { create: true });
  const vault = await project.getDirectory(["vault"], { create: true });
  return { project, main, vault, folders: { [MAIN]: main } };
}

test("F1: second Get over an unsaved restored file with a different ID is refused", async () => {
  const f = await makeProject();
  await write(f.main, "Part", "v1");
  await write(f.main, "keep.txt", "k");
  await initializeProjectVault(f.main, f.vault, "F1");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Part"]);
  await write(f.main, "PART", "v2");
  const v2 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["PART"]);
  await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V3", notes, workingFolders: f.folders });

  // First Get restores V2 PART into working folder (unsaved)
  const s1 = await openExistingVault(f.vault);
  const b1 = getBranchBaseline(s1, MAIN)!;
  const sc1 = await scanForReplace(f.main, MAIN, b1);
  const p1 = buildReplacePlan(s1, sc1, v2, ["PART"], "restore-file");
  assert.equal(p1.ready, true, p1.blockers.join(" "));
  await replaceWorkingFiles(f.vault, f.project, {
    mode: "restore-file",
    projectId: s1.project.projectId,
    branchId: MAIN,
    targetRevisionId: v2,
    paths: ["PART"],
    expectedPlanHash: replacePlanHash(p1),
    workingFolders: f.folders,
  });

  // Second Get tries to overwrite PART with V1 Part (different component ID)
  const s2 = await openExistingVault(f.vault);
  const b2 = getBranchBaseline(s2, MAIN)!;
  const sc2 = await scanForReplace(f.main, MAIN, b2);
  const p2 = buildReplacePlan(s2, sc2, v1, ["Part"], "restore-file");
  assert.equal(p2.ready, false, "second Get with different ID must be refused");
  assert.match(p2.blockers.join(" "), /different file|already back/i);
});

test("F2: paired Get is refused when disk path is absent from baseline (would lose ID on save)", async () => {
  const f = await makeProject();
  await write(f.main, "Part", "v1");
  await write(f.main, "keep.txt", "k");
  await initializeProjectVault(f.main, f.vault, "F2");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Part"]);
  await write(f.main, "other.txt", "o");
  await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: f.folders });

  await write(f.main, "PART", "unsaved");
  const state = await openExistingVault(f.vault);
  const baseline = getBranchBaseline(state, MAIN)!;
  const scan = await scanForReplace(f.main, MAIN, baseline);
  const plan = buildReplacePlan(state, scan, v1, ["Part"], "restore-file");
  assert.equal(plan.ready, false, "paired Get with disk path missing from baseline must be refused");
  assert.match(plan.blockers.join(" "), /tracking|not in the latest saved version/i);
});

test("F3: Get refuses an exact file/folder clash before starting any operation", async () => {
  const f = await makeProject();
  await write(f.main, "Part", "v1");
  await initializeProjectVault(f.main, f.vault, "F3");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Part"]);
  await f.main.getDirectory(["Part"], { create: true });

  const state = await openExistingVault(f.vault);
  const baseline = getBranchBaseline(state, MAIN)!;
  const scan = await scanForReplace(f.main, MAIN, baseline);
  const plan = buildReplacePlan(state, scan, v1, ["Part"], "restore-file");
  assert.equal(plan.ready, false, "exact file/folder clash must be refused at plan time");
  assert.match(plan.blockers.join(" "), /File\/folder clash/);
  assert.equal(branchApplications(state, MAIN).length, 0);
});

test("F4: paired Get across tracking boundary (legacy target, tracked baseline) is refused", async () => {
  const f = await makeProject();
  await write(f.main, "Part", "v1");
  await initializeProjectVault(f.main, f.vault, "F4");
  // Remove components/ so V1 and V2 are captured as truly legacy versions
  await f.vault.removeEntry(["components"], { recursive: true });
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Part"]);
  await write(f.main, "PART", "v2");
  await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: f.folders });

  await enableComponentTracking(f.vault);
  const state = await openExistingVault(f.vault);
  const baseline = getBranchBaseline(state, MAIN)!;
  const scan = await scanForReplace(f.main, MAIN, baseline);
  const plan = buildReplacePlan(state, scan, v1, ["Part"], "restore-file");
  assert.equal(plan.ready, false, "paired Get across tracking start must be refused");
  assert.match(plan.blockers.join(" "), /File records are unavailable/);
});

test("F8: prepareApplyPreview indexes endpoint files by path instead of scanning per pair", () => {
  const state = scenarioState("branches");
  const v1 = state.revisions[0], v6 = state.revisions[5];
  const n = 200;
  const f1 = [], f6 = [], c1 = [], c6 = [];
  for (let i = 0; i < n; i++) {
    const id = `component-${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
    f1.push({ path: `part${i}.prt`, sha256: "a".repeat(64), size: 1, lastModified: 0 });
    f6.push({ path: `PART${i}.prt`, sha256: "b".repeat(64), size: 2, lastModified: 0 });
    c1.push({ path: `part${i}.prt`, componentId: id });
    c6.push({ path: `PART${i}.prt`, componentId: id });
  }
  v1.manifest.files = f1;
  v6.manifest.files = f6;
  let reads = 0;
  const countReads = <T,>(arr: T[]) =>
    new Proxy(arr, {
      get(target, prop, receiver) {
        if (prop === "find") reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
  state.components = {
    status: "available",
    revisions: {
      [v1.manifest.revisionId]: { files: countReads(c1), renames: [], payloadSha256: "x" },
      [v6.manifest.revisionId]: { files: countReads(c6), renames: [], payloadSha256: "y" },
    },
  };
  const prep = prepareApplyPreview(state, v1.manifest.revisionId, MAIN, "revert");
  assert.equal(prep.status, "available");
  assert.equal(prep.context.rows.length, n);
  assert.equal(reads, 0, `expected 0 .find() calls across endpoint files, got ${reads}`);
});

test("F10: endpoint holding both spellings is ambiguous and never paired", () => {
  assert.deepEqual(
    findAsciiFilePairs({
      onDiskFiles: ["PART"],
      wantedFiles: ["Part"],
      otherFiles: ["Part", "PART"],
    }),
    [],
  );
  const state = scenarioState("branches");
  const base = state.revisions[1], source = state.revisions[6], dest = state.revisions[5];
  state.components = { status: "legacy", revisions: {} };
  base.manifest.files = [
    { path: "Part", sha256: "1".repeat(64), size: 1, lastModified: 0 },
    { path: "PART", sha256: "2".repeat(64), size: 1, lastModified: 0 },
  ];
  source.manifest.files = [{ path: "Part", sha256: "3".repeat(64), size: 1, lastModified: 0 }];
  dest.manifest.files = [{ path: "PART", sha256: "4".repeat(64), size: 1, lastModified: 0 }];
  const prep = prepareApplyPreview(state, source.manifest.revisionId, MAIN, "merge");
  assert.equal(prep.status, "available");
  assert.equal(prep.context.rows.filter((r) => r.keptSpelling).length, 0);
  assert.equal(prep.context.rows.filter((r) => r.path === "Part" || r.path === "PART").length, 2);
});

test("F11: Get this version file-against-folder clash offers Export, not rename-and-retry", async () => {
  const f = await makeProject();
  await write(f.main, "Parts", "v1");
  await initializeProjectVault(f.main, f.vault, "F11");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Parts"]);
  await f.main.getDirectory(["parts"], { create: true });

  const state = await openExistingVault(f.vault);
  const baseline = getBranchBaseline(state, MAIN)!;
  const scan = await scanForReplace(f.main, MAIN, baseline);
  const plan = buildReplacePlan(state, scan, v1, ["Parts"], "restore-file");
  assert.equal(plan.ready, false);
  const msg = plan.blockers.join(" ");
  assert.match(msg, /Export a copy/);
  assert.doesNotMatch(msg, /Rename "parts" to "Parts"/);
});

test("Size-answer P1/P2: ordinary same-name Gets match main behavior and message ordering", async () => {
  const f = await makeProject();
  await write(f.main, "Part", "v1");
  await write(f.main, "keep.txt", "k");
  await initializeProjectVault(f.main, f.vault, "PlainGet");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Part"]);
  await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: f.folders });
  await write(f.main, "Part", "v3-new-id");
  const v3 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V3", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Part"]);
  await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V4", notes, workingFolders: f.folders });

  const s1 = await openExistingVault(f.vault);
  const b1 = getBranchBaseline(s1, MAIN)!;
  const sc1 = await scanForReplace(f.main, MAIN, b1);
  const p1 = buildReplacePlan(s1, sc1, v3, ["Part"], "restore-file");
  assert.equal(p1.ready, true, p1.blockers.join(" "));
  await replaceWorkingFiles(f.vault, f.project, {
    mode: "restore-file",
    projectId: s1.project.projectId,
    branchId: MAIN,
    targetRevisionId: v3,
    paths: ["Part"],
    expectedPlanHash: replacePlanHash(p1),
    workingFolders: f.folders,
  });

  // Same exact name "Part" (no letter-case pair): behaves identically to main
  const s2 = await openExistingVault(f.vault);
  const b2 = getBranchBaseline(s2, MAIN)!;
  const sc2 = await scanForReplace(f.main, MAIN, b2);
  const p2 = buildReplacePlan(s2, sc2, v1, ["Part"], "restore-file");
  assert.equal(p2.ready, true, "ordinary same-name second Get matches main");
  assert.equal(p2.keptSpellings, undefined);
});

test("Size-answer P3: Discard clash blocker names Confirm rename for tracked files, not folders or legacy", async () => {
  // Tracked file clash (non-ASCII)
  const f = await makeProject();
  await write(f.main, "\u0141.prt", "v1");
  await initializeProjectVault(f.main, f.vault, "TrackedFile");
  await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders });
  await f.main.removeEntry(["\u0141.prt"]);
  await write(f.main, "\u0142.prt", "v2");
  const st = await openExistingVault(f.vault);
  const bl = getBranchBaseline(st, MAIN)!;
  const sc = await scanForReplace(f.main, MAIN, bl);
  const fp = buildReplacePlan(st, sc, bl.revisionId, ["\u0141.prt", "\u0142.prt"]);
  assert.equal(fp.ready, false);
  assert.match(fp.blockers.join(" "), /confirm the rename in Changes first/i);

  // Tracked folder clash
  const d = await makeProject();
  await write(d.main, "Parts/a.txt", "1");
  await initializeProjectVault(d.main, d.vault, "TrackedFolder");
  await captureRevision(d.main, d.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: d.folders });
  await d.main.removeEntry(["Parts"], { recursive: true });
  await write(d.main, "parts/a.txt", "1");
  const dst = await openExistingVault(d.vault);
  const dbl = getBranchBaseline(dst, MAIN)!;
  const dsc = await scanForReplace(d.main, MAIN, dbl);
  const dp = buildReplacePlan(dst, dsc, dbl.revisionId, ["Parts", "parts", "Parts/a.txt", "parts/a.txt"]);
  assert.equal(dp.ready, false);
  assert.doesNotMatch(dp.blockers.join(" "), /confirm the rename/i);

  // Legacy file clash
  const l = await makeProject();
  await write(l.main, "\u0141.prt", "v1");
  await initializeProjectVault(l.main, l.vault, "LegacyFile");
  await l.vault.removeEntry(["components"], { recursive: true });
  await captureRevision(l.main, l.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: l.folders });
  await l.main.removeEntry(["\u0141.prt"]);
  await write(l.main, "\u0142.prt", "v2");
  const lst = await openExistingVault(l.vault);
  const lbl = getBranchBaseline(lst, MAIN)!;
  const lsc = await scanForReplace(l.main, MAIN, lbl);
  const lp = buildReplacePlan(lst, lsc, lbl.revisionId, ["\u0141.prt", "\u0142.prt"]);
  assert.equal(lp.ready, false);
  assert.doesNotMatch(lp.blockers.join(" "), /confirm the rename/i);
});

test("Size-answer P4: reverse file-on-disk vs folder-in-target clash offers Export only", async () => {
  const f = await makeProject();
  await write(f.main, "Parts/child.txt", "v1");
  await initializeProjectVault(f.main, f.vault, "ReverseClash");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Parts"], { recursive: true });
  await write(f.main, "parts", "file blocking folder");
  const st = await openExistingVault(f.vault);
  const bl = getBranchBaseline(st, MAIN)!;
  const sc = await scanForReplace(f.main, MAIN, bl);
  const plan = buildReplacePlan(st, sc, v1, ["Parts/child.txt"], "restore-file");
  assert.equal(plan.ready, false);
  const msg = plan.blockers.join(" ");
  assert.match(msg, /Export a copy/);
  assert.doesNotMatch(msg, /Rename "parts" to "Parts"/);
});
