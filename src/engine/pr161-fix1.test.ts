import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryFileSystemAdapter, type FileSystemDirectoryAdapter } from "./fs-adapter";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import { createIdentityReview, enableComponentTracking, possibleRenames } from "./component-identity";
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
  assert.match(p2.blockers.join(" "), /not in the latest saved version|different file|already back/i);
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

test("guard: Size-answer P1/P2: ordinary same-name Gets match main behavior and message ordering", async () => {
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

  // Tracked folder clash (P2-B: must advise confirming the renamed files inside it first, then saving)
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
  assert.match(dp.blockers.join(" "), /confirm the renamed files inside it in Changes first/i);
  assert.match(dp.blockers.join(" "), /Match to a new file/i);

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

test("Fix2 P2-A: Get refusal drops 'or save first', names Match to a new file, and following every route works", async () => {
  // Route 1: unsaved hand rename + edit (Part -> PART), tracked project
  const f = await makeProject();
  await write(f.main, "Part", "v1");
  await initializeProjectVault(f.main, f.vault, "P2A");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Part"]);
  await write(f.main, "PART", "edited");
  const st = await openExistingVault(f.vault);
  const bl = getBranchBaseline(st, MAIN)!;
  const sc = await scanForReplace(f.main, MAIN, bl);
  const blocked = buildReplacePlan(st, sc, v1, ["Part"], "restore-file");
  assert.equal(blocked.ready, false);
  const msg = blocked.blockers.join(" ");
  assert.doesNotMatch(msg, /or save first/i);
  assert.match(msg, /Match to a new file/);
  assert.match(msg, /get that version again/);
  assert.match(msg, /Rename "PART" back to "Part"/);

  // Follow route A: rename PART back to Part -> Get succeeds
  await f.main.removeEntry(["PART"]);
  await write(f.main, "Part", "edited");
  const scBack = await scanForReplace(f.main, MAIN, bl);
  const backPlan = buildReplacePlan(st, scBack, v1, ["Part"], "restore-file");
  assert.equal(backPlan.ready, true, backPlan.blockers.join(" "));

  // Follow route B: confirm rename (manual match because bytes changed), save V2 -> Get succeeds and keeps ID
  await f.main.removeEntry(["Part"]);
  await write(f.main, "PART", "edited");
  const sScan = await scanBranchChanges(f.main, MAIN, bl);
  assert.deepEqual(possibleRenames(sScan), [{ from: "Part", candidates: [] }]);
  const idBefore = st.components!.revisions[v1].files.find((x) => x.path === "Part")!.componentId;
  const rev = createIdentityReview(st, sScan, [{ from: "Part", to: "PART" }], []);
  const v2 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: f.folders, identityReview: rev })).revision.manifest.revisionId;
  const st2 = await openExistingVault(f.vault);
  assert.equal(st2.components!.revisions[v2].files.find((x) => x.path === "PART")!.componentId, idBefore);
  const sc2 = await scanForReplace(f.main, MAIN, getBranchBaseline(st2, MAIN)!);
  const getAfter = buildReplacePlan(st2, sc2, v1, ["Part"], "restore-file");
  assert.equal(getAfter.ready, true, getAfter.blockers.join(" "));

  // Route 2: latest save has neither spelling -> must NOT promise Confirm rename
  const g = await makeProject();
  await write(g.main, "Part", "v1");
  await initializeProjectVault(g.main, g.vault, "P2A-deleted");
  const gv1 = (await captureRevision(g.main, g.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: g.folders })).revision.manifest.revisionId;
  await g.main.removeEntry(["Part"]);
  await write(g.main, "other.txt", "o");
  await captureRevision(g.main, g.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: g.folders });
  await write(g.main, "PART", "unsaved");
  const gst = await openExistingVault(g.vault);
  const gbl = getBranchBaseline(gst, MAIN)!;
  const gsc = await scanForReplace(g.main, MAIN, gbl);
  const gBlocked = buildReplacePlan(gst, gsc, gv1, ["Part"], "restore-file");
  assert.equal(gBlocked.ready, false);
  assert.doesNotMatch(gBlocked.blockers.join(" "), /confirm the rename/i);
  assert.doesNotMatch(gBlocked.blockers.join(" "), /or save first/i);
  assert.match(gBlocked.blockers.join(" "), /Rename "PART" back to "Part"/);
  // Follow advice: rename back to Part -> Get succeeds
  await g.main.removeEntry(["PART"]);
  await write(g.main, "Part", "unsaved");
  const gscBack = await scanForReplace(g.main, MAIN, gbl);
  assert.equal(buildReplacePlan(gst, gscBack, gv1, ["Part"], "restore-file").ready, true);

  // Legacy project: Get is ready directly
  const lg = await makeProject();
  await write(lg.main, "Part", "v1");
  await initializeProjectVault(lg.main, lg.vault, "P2A-legacy");
  await lg.vault.removeEntry(["components"], { recursive: true });
  const lv1 = (await captureRevision(lg.main, lg.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: lg.folders })).revision.manifest.revisionId;
  await lg.main.removeEntry(["Part"]);
  await write(lg.main, "PART", "edited");
  const lst = await openExistingVault(lg.vault);
  const lsc = await scanForReplace(lg.main, MAIN, getBranchBaseline(lst, MAIN)!);
  assert.equal(buildReplacePlan(lst, lsc, lv1, ["Part"], "restore-file").ready, true);
});

test("Fix2 P2-B: tracked folder Discard advice route preserves file IDs; legacy has no Confirm rename", async () => {
  // Tracked: Parts/a.txt -> parts/a.txt
  const f = await makeProject();
  await write(f.main, "Parts/a.txt", "1");
  await initializeProjectVault(f.main, f.vault, "P2B-tracked");
  const v1 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders })).revision.manifest.revisionId;
  await f.main.removeEntry(["Parts"], { recursive: true });
  await write(f.main, "parts/a.txt", "1");
  const st = await openExistingVault(f.vault);
  const bl = getBranchBaseline(st, MAIN)!;
  const sc = await scanForReplace(f.main, MAIN, bl);
  const dp = buildReplacePlan(st, sc, bl.revisionId, ["Parts", "parts", "Parts/a.txt", "parts/a.txt"]);
  assert.equal(dp.ready, false);
  assert.match(dp.blockers.join(" "), /confirm the renamed files inside it in Changes first/i);
  const idBefore = st.components!.revisions[v1].files.find((x) => x.path === "Parts/a.txt")!.componentId;
  const sScan = await scanBranchChanges(f.main, MAIN, bl);
  const rev = createIdentityReview(st, sScan, [{ from: "Parts/a.txt", to: "parts/a.txt" }], []);
  const v2 = (await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: f.folders, identityReview: rev })).revision.manifest.revisionId;
  const st2 = await openExistingVault(f.vault);
  assert.equal(st2.components!.revisions[v2].files.find((x) => x.path === "parts/a.txt")!.componentId, idBefore);

  // Legacy: Parts/a.txt -> parts/a.txt (no Confirm rename advice, saving works cleanly)
  const lg = await makeProject();
  await write(lg.main, "Parts/a.txt", "1");
  await initializeProjectVault(lg.main, lg.vault, "P2B-legacy");
  await lg.vault.removeEntry(["components"], { recursive: true });
  await captureRevision(lg.main, lg.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: lg.folders });
  await lg.main.removeEntry(["Parts"], { recursive: true });
  await write(lg.main, "parts/a.txt", "1");
  const lst = await openExistingVault(lg.vault);
  const lbl = getBranchBaseline(lst, MAIN)!;
  const lsc = await scanForReplace(lg.main, MAIN, lbl);
  const ldp = buildReplacePlan(lst, lsc, lbl.revisionId, ["Parts", "parts", "Parts/a.txt", "parts/a.txt"]);
  assert.equal(ldp.ready, false);
  assert.doesNotMatch(ldp.blockers.join(" "), /confirm the rename/i);
  assert.match(ldp.blockers.join(" "), /To keep the new spelling, save a version/);
  await captureRevision(lg.main, lg.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: lg.folders });
  const lst2 = await openExistingVault(lg.vault);
  const lsc2 = await scanForReplace(lg.main, MAIN, getBranchBaseline(lst2, MAIN)!);
  assert.equal(lsc2.hasChanges, false);
});

test("Fix2 P3-1: Discard file-against-folder clash does not advise renaming it back", async () => {
  // Saved folder Parts, file parts on disk
  const f = await makeProject();
  await f.main.getDirectory(["Parts"], { create: true });
  await initializeProjectVault(f.main, f.vault, "P3-1-a");
  await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders });
  await f.main.removeEntry(["Parts"]);
  await write(f.main, "parts", "file");
  const st = await openExistingVault(f.vault);
  const bl = getBranchBaseline(st, MAIN)!;
  const sc = await scanForReplace(f.main, MAIN, bl);
  const dp = buildReplacePlan(st, sc, bl.revisionId, ["Parts", "parts"]);
  assert.equal(dp.ready, false);
  assert.doesNotMatch(dp.blockers.join(" "), /rename it back/i);
  assert.doesNotMatch(dp.blockers.join(" "), /confirm the rename/i);
  assert.match(dp.blockers.join(" "), /One is a file and the other is a folder/i);

  // Reverse: saved file Parts, folder parts on disk
  const g = await makeProject();
  await write(g.main, "Parts", "file");
  await initializeProjectVault(g.main, g.vault, "P3-1-b");
  await captureRevision(g.main, g.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: g.folders });
  await g.main.removeEntry(["Parts"]);
  await g.main.getDirectory(["parts"], { create: true });
  const gst = await openExistingVault(g.vault);
  const gbl = getBranchBaseline(gst, MAIN)!;
  const gsc = await scanForReplace(g.main, MAIN, gbl);
  const gdp = buildReplacePlan(gst, gsc, gbl.revisionId, ["Parts", "parts"]);
  assert.equal(gdp.ready, false);
  assert.doesNotMatch(gdp.blockers.join(" "), /rename it back/i);
  assert.doesNotMatch(gdp.blockers.join(" "), /confirm the rename/i);
  assert.match(gdp.blockers.join(" "), /One is a file and the other is a folder/i);
});

test("Fix3 P2-1: Get state A and state B report true reason with Export-only advice (no dead-end routes)", async () => {
  // State A (tracked): save Part (V1), delete and save (V2), new Part saved (V3), rename to PART (unsaved), Get V1 Part
  const a = await makeProject();
  await write(a.main, "Part", "v1");
  await initializeProjectVault(a.main, a.vault, "Fix3-A");
  const v1 = (await captureRevision(a.main, a.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: a.folders })).revision.manifest.revisionId;
  await a.main.removeEntry(["Part"]);
  await write(a.main, "keep.txt", "k");
  await captureRevision(a.main, a.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: a.folders });
  await write(a.main, "Part", "v3-new");
  await captureRevision(a.main, a.vault, { branchId: MAIN, summary: "V3", notes, workingFolders: a.folders });
  await a.main.removeEntry(["Part"]);
  await write(a.main, "PART", "v3-unsaved");
  const ast = await openExistingVault(a.vault);
  const abl = getBranchBaseline(ast, MAIN)!;
  const asc = await scanForReplace(a.main, MAIN, abl);
  const ap = buildReplacePlan(ast, asc, v1, ["Part"], "restore-file");
  assert.equal(ap.ready, false);
  const amsg = ap.blockers.join(" ");
  assert.match(amsg, /different file/i);
  assert.match(amsg, /Export/);
  assert.doesNotMatch(amsg, /Rename "PART" back/i);
  assert.doesNotMatch(amsg, /confirm the rename/i);

  // State B (tracked): save Part (V1), rename to Other and confirm (V2), create PART (unsaved), Get V1 Part
  const b = await makeProject();
  await write(b.main, "Part", "v1");
  await initializeProjectVault(b.main, b.vault, "Fix3-B");
  const bv1 = (await captureRevision(b.main, b.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: b.folders })).revision.manifest.revisionId;
  await b.main.removeEntry(["Part"]);
  await write(b.main, "Other", "v1");
  const bst1 = await openExistingVault(b.vault);
  const bbl1 = getBranchBaseline(bst1, MAIN)!;
  const bsc1 = await scanBranchChanges(b.main, MAIN, bbl1);
  const brev = createIdentityReview(bst1, bsc1, [{ from: "Part", to: "Other" }], []);
  await captureRevision(b.main, b.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: b.folders, identityReview: brev });
  await write(b.main, "PART", "new-unsaved");
  const bst2 = await openExistingVault(b.vault);
  const bbl2 = getBranchBaseline(bst2, MAIN)!;
  const bsc2 = await scanForReplace(b.main, MAIN, bbl2);
  const bp = buildReplacePlan(bst2, bsc2, bv1, ["Part"], "restore-file");
  assert.equal(bp.ready, false);
  const bmsg = bp.blockers.join(" ");
  assert.match(bmsg, /renamed since that version/i);
  assert.match(bmsg, /Export/);
  assert.doesNotMatch(bmsg, /Rename "PART" back/i);
  assert.doesNotMatch(bmsg, /confirm the rename/i);
});

test("Fix3 P2-2: Discard file-against-folder never says remove or blocks saving; both routes keep bytes", async () => {
  for (const [label, savedFile, tracked] of [
    ["saved file Parts vs unsaved folder parts (tracked)", true, true],
    ["saved folder Parts vs unsaved file parts (tracked)", false, true],
    ["saved file Parts vs unsaved folder parts (legacy)", true, false],
    ["saved folder Parts vs unsaved file parts (legacy)", false, false],
  ] as const) {
    const f = await makeProject();
    if (savedFile) await write(f.main, "Parts", "saved-file-bytes");
    else await f.main.getDirectory(["Parts"], { create: true });
    await initializeProjectVault(f.main, f.vault, `Fix3-P2-2-${label}`);
    if (!tracked) await f.vault.removeEntry(["components"], { recursive: true });
    await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders });
    await f.main.removeEntry(["Parts"], { recursive: true });
    if (savedFile) await write(f.main, "parts/only-copy.txt", "precious");
    else await write(f.main, "parts", "precious");

    const st = await openExistingVault(f.vault);
    const bl = getBranchBaseline(st, MAIN)!;
    const sc = await scanForReplace(f.main, MAIN, bl);
    const dp = buildReplacePlan(st, sc, bl.revisionId, ["Parts", "parts"]);
    assert.equal(dp.ready, false, label);
    const msg = dp.blockers.join(" ");
    assert.doesNotMatch(msg, /remove|delete/i, label);
    assert.doesNotMatch(msg, /before .*saving/i, label);
    assert.match(msg, /unsaved work/i, label);
    assert.match(msg, /save a version/i, label);
    assert.match(msg, /move it out of the working folder/i, label);

    // Route 1: move out of working folder, then discard -> bytes kept outside, Discard succeeds
    const outside = new InMemoryFileSystemAdapter("Outside");
    if (savedFile) await write(outside, "only-copy.txt", await f.main.readFileText(["parts", "only-copy.txt"]));
    else await write(outside, "parts", await f.main.readFileText(["parts"]));
    await f.main.removeEntry(["parts"], { recursive: true });
    const scMoved = await scanForReplace(f.main, MAIN, bl);
    const dpMoved = buildReplacePlan(st, scMoved, bl.revisionId, ["Parts"]);
    assert.equal(dpMoved.ready, true, `${label}: ${dpMoved.blockers.join(" ")}`);
    await replaceWorkingFiles(f.vault, f.project, {
      mode: "discard",
      projectId: st.project.projectId,
      branchId: MAIN,
      targetRevisionId: bl.revisionId,
      paths: ["Parts"],
      expectedPlanHash: replacePlanHash(dpMoved),
      workingFolders: f.folders,
    });
    assert.equal(
      await outside.readFileText(savedFile ? ["only-copy.txt"] : ["parts"]),
      "precious",
      label,
    );

    // Route 2: put unsaved work back and save a version -> succeeds and keeps bytes
    if (savedFile) {
      await f.main.removeEntry(["Parts"]);
      await write(f.main, "parts/only-copy.txt", "precious");
    } else {
      await f.main.removeEntry(["Parts"], { recursive: true });
      await write(f.main, "parts", "precious");
    }
    await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "Keep unsaved", notes, workingFolders: f.folders });
    assert.equal(
      await f.main.readFileText(savedFile ? ["parts", "only-copy.txt"] : ["parts"]),
      "precious",
      label,
    );
  }
});

test("Fix3 P3-1: empty folder or folder with only new files does not say confirm renamed files", async () => {
  for (const [label, withNewFile] of [
    ["empty folder", false],
    ["only new file", true],
  ] as const) {
    const f = await makeProject();
    await f.main.getDirectory(["Parts"], { create: true });
    await initializeProjectVault(f.main, f.vault, `Fix3-P3-1-${label}`);
    await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V1", notes, workingFolders: f.folders });
    await f.main.removeEntry(["Parts"]);
    if (withNewFile) await write(f.main, "parts/new.txt", "new");
    else await f.main.getDirectory(["parts"], { create: true });
    const st = await openExistingVault(f.vault);
    const bl = getBranchBaseline(st, MAIN)!;
    const sc = await scanForReplace(f.main, MAIN, bl);
    const dp = buildReplacePlan(st, sc, bl.revisionId, withNewFile ? ["Parts", "parts", "parts/new.txt"] : ["Parts", "parts"]);
    assert.equal(dp.ready, false, label);
    const msg = dp.blockers.join(" ");
    assert.doesNotMatch(msg, /confirm the renamed files/i, label);
    assert.match(msg, /save a version/i, label);
    // Following advice works cleanly
    await captureRevision(f.main, f.vault, { branchId: MAIN, summary: "V2", notes, workingFolders: f.folders });
    const st2 = await openExistingVault(f.vault);
    const sc2 = await scanForReplace(f.main, MAIN, getBranchBaseline(st2, MAIN)!);
    assert.equal(sc2.hasChanges, false, label);
  }
});
