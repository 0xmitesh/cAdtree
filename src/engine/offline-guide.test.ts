import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryFileSystemAdapter, type FileSystemDirectoryAdapter } from './fs-adapter';
import { openExistingVault } from './vault-service';
import { captureRevision } from './revision-service';
import { copyVerifiedTree } from './copy-service';
import { createManagedBranch, createProject, createWorkspace, openWorkspace, type ManagedProject } from './workspace-service';
import { caseLifecycle } from './case-lifecycle';
import { changeCaseLifecycle } from './case-lifecycle-service';
import { createReferenceReview } from './references';
import { scanBranchChanges } from './scanner';
import {
  OFFLINE_GUIDE_FORMAT_VERSION, buildFileHistoryCsv, buildProjectMap, buildRevisionListing, fileHistoryPath, projectMapPath,
  refreshProjectGuide, versionChanges, versionFileNames, versionFilePath, versionGraphLines,
} from './offline-guide';
import { INTERNAL_PATH_TEMPLATES, internalReserve } from './path-budget';
import type { VaultState } from './types';

const noNotes = { problem: '', modification: '', observations: '' };
const notes = { problem: 'Grip too heavy', modification: 'Lighter collar', observations: 'Synthetic only\nsecond line   ' };
const GENERATED = '2026-11-16T09:30:00.000Z';
const MAP = '_MAP cAdtree.txt';
const RESTORE = '_RESTORE cAdtree.html';
const bytes = (text: string) => new Uint8Array(new TextEncoder().encode(text));

interface Fixture {
  root: InMemoryFileSystemAdapter;
  containerPath: string;
  project: ManagedProject;
  revisionIds: string[];
  caseId: string;
  writes: string[];
}

/** Workspace, project, two captures on Main (the second with notes, file notes and a reference), a design case, archived. */
async function fixture(options: { archive?: boolean } = {}): Promise<Fixture> {
  const root = new InMemoryFileSystemAdapter('Workspace');
  const writes: string[] = [];
  root.setHooks({ onBeforeWrite: (full) => { writes.push(full); } });
  await createWorkspace(root);
  const project = await createProject(root, 'Packaging Gripper');
  const containerPath = project.record.containerPath;
  const vault = project.vaultDir;
  const main = project.workingFolders['branch-main']!;
  await main.writeFileBytes(['Parts', 'Collar.SLDPRT'], bytes('base collar'));
  await main.writeFileBytes(['Assembly.SLDASM'], bytes('assembly'));
  await main.getDirectory(['Empty folder'], { create: true });
  const first = await captureRevision(main, vault, { branchId: 'branch-main', summary: 'Base', notes: noNotes, workingFolders: project.workingFolders });
  await main.writeFileBytes(['Parts', 'Collar.SLDPRT'], bytes('collar v2'));
  const scan = await scanBranchChanges(main, 'branch-main', first.revision.manifest);
  const second = await captureRevision(main, vault, {
    branchId: 'branch-main',
    summary: 'Lighter collar with a very long summary that goes on and on and on past the eighty character limit',
    notes,
    fileNotes: [{ path: 'Parts/Collar.SLDPRT', problem: 'Too thick', modification: 'Thinner wall', observations: '' }],
    workingFolders: project.workingFolders,
    reviewedChangesSignature: scan.changesSignature,
    referenceReview: createReferenceReview(first.vaultState, scan),
    referenceAuthor: { id: 'a', displayName: 'Asha' },
    referenceAttachments: [{ source: new File([new Uint8Array([1, 2, 3])], 'Load requirement.pdf'), explanation: 'Max load 40 N' }],
  });
  const withCase = await createManagedBranch(root, containerPath, {
    sourceRevisionId: first.revision.manifest.revisionId, name: 'Lighter collar', reason: 'Reduce mass',
  });
  const caseId = withCase.createdBranchId;
  if (options.archive !== false) {
    const state = await openExistingVault(vault);
    await changeCaseLifecycle(vault, {
      projectId: project.record.projectId, branchId: caseId, activeBranchId: 'branch-main', status: 'archived',
      expectedVersion: caseLifecycle(state, caseId).version,
    }, { workingFolders: withCase.workingFolders });
  }
  const opened = (await openWorkspace(root)).projects[0]!.project!;
  return {
    root, containerPath, project: opened, caseId, writes,
    revisionIds: [first.revision.manifest.revisionId, second.revision.manifest.revisionId],
  };
}

const readText = async (f: Fixture, path: string[]) => (await f.root.getDirectory(f.containerPath.split('/'))).readFileText(path);
const VERSIONS = '_VERSIONS cAdtree';
const HISTORY = '_FILE HISTORY cAdtree.csv';
/** The version file of V<n>, relative to the project folder. */
const versionFile = (n: number) => `${VERSIONS}/V${n}.txt`;
const guideWrites = (f: Fixture) =>
  f.writes.filter((w) => w.includes(`/${VERSIONS}/`) || w.endsWith(MAP) || w.endsWith(RESTORE) || w.endsWith(HISTORY));

function listing(f: Fixture, state: VaultState, index: number) {
  return buildRevisionListing({
    projectName: 'Packaging Gripper', state, revision: state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[index])!,
  });
}

/** Runs `fn` with console.warn captured. */
async function warnings<T>(fn: () => Promise<T>): Promise<{ value: T; warned: string[] }> {
  const original = console.warn;
  const warned: string[] = [];
  console.warn = (...args: unknown[]) => { warned.push(args.join(' ')); };
  try {
    return { value: await fn(), warned };
  } finally {
    console.warn = original;
  }
}

function assertPlainText(text: string) {
  assert.ok(text.endsWith('\r\n') && !text.endsWith('\r\n\r\n'), 'ends with a single CRLF');
  assert.ok(!text.includes('﻿'), 'no BOM');
  assert.ok(!/(?<!\r)\n/.test(text), 'no lone LF');
  assert.ok(!/\r(?!\n)/.test(text), 'no lone CR');
  for (const line of text.split('\r\n')) assert.equal(line, line.replace(/[ \t]+$/, ''), `trailing whitespace: "${line}"`);
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

test('version file: title box, summary fields, contents, numbered sections, changed files with notes, every file and rebuild steps', async () => {
  const f = await fixture();
  const state = f.project.vaultState;
  const text = listing(f, state, 1);
  const lines = text.split('\r\n');
  const manifest = state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[1])!.manifest;
  const first = state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[0])!.manifest;
  const short = (iso: string) => iso.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}).*$/, '$1 $2 UTC');
  assert.deepEqual(lines.slice(0, 3), ['#'.repeat(80), '#  cAdtree VERSION V2  |  Packaging Gripper', '#'.repeat(80)]);
  assert.ok(lines.includes('Version:          V2: Lighter collar with a very long summary that goes on and on and on past the'));
  assert.ok(lines.includes('                  eighty character limit'), 'a long value wraps under the value column');
  assert.ok(lines.includes('Case:             Main'));
  assert.ok(lines.includes(`Saved:            ${short(manifest.captureCompletedAt)}`));
  assert.ok(lines.includes(`Came after:       V1 (Main), saved ${short(first.captureCompletedAt)}`));
  assert.ok(lines.includes('Files:            2 files in 2 folders; 1 changed'));
  assert.ok(lines.includes(`Version ID:       ${f.revisionIds[1]}`));
  assert.ok(lines.includes(`Guide format:     ${OFFLINE_GUIDE_FORMAT_VERSION}`));
  assert.equal(OFFLINE_GUIDE_FORMAT_VERSION, 3);
  assert.ok(!/Generated|Written/.test(text), 'a version file carries no generation time');
  assertPlainText(text);
  // Contents, then the five numbered sections in that order, each in a box.
  const contents = lines.indexOf('CONTENTS');
  assert.deepEqual(lines.slice(contents + 1, contents + 6), [
    '  1. What changed and why', '  2. Changed files', '  3. Reference documents', '  4. Every folder and file', '  5. Rebuild this version',
  ]);
  const titles = [' 1. WHAT CHANGED AND WHY', ' 2. CHANGED FILES (COMPARED WITH V1)', ' 3. REFERENCE DOCUMENTS', ' 4. EVERY FOLDER AND FILE (2 FILES, 2 FOLDERS)', ' 5. REBUILD THIS VERSION'];
  const at = titles.map((title) => lines.indexOf(title));
  assert.ok(at.every((index, i) => index > 0 && (i === 0 || index > at[i - 1]!)), JSON.stringify(at));
  for (const index of at) assert.ok(lines[index - 1] === '='.repeat(80) && lines[index + 1] === '='.repeat(80));
  // 1: summary and every note field, empty ones as (none).
  assert.ok(lines.includes('  Description:      Lighter collar'));
  assert.ok(lines.includes('  Why:              Grip too heavy'));
  assert.ok(lines.includes('  What you noticed: Synthetic only'));
  assert.ok(lines.includes('                    second line'));
  // 2: changed files compared with the parent, each with its own note; empty note fields are left out.
  assert.ok(lines.includes('  changed   Parts/Collar.SLDPRT'));
  assert.ok(lines.includes('            Note: Thinner wall'));
  assert.ok(lines.includes('            Why: Too thick'));
  assert.ok(!lines.some((l) => l.includes('Assembly.SLDASM') && l.startsWith('  changed')), 'unchanged files are not listed as changed');
  // 3: references.
  const refText = lines.slice(at[2]).join('\n');
  assert.match(refText, /1\. Load requirement\.pdf \(version 1\), added for this version/);
  assert.match(refText, /File "Load requirement\.pdf", stored as:\n {7}vault\/objects\/[0-9a-f]{2}\/[0-9a-f]{64}\.bin/);
  assert.match(refText, /Explanation: Max load 40 N/);
  // 4: every folder (ending in /) and file, in path order, each file with its object.
  const collar = manifest.files.find((file) => file.path === 'Parts/Collar.SLDPRT')!;
  const all = lines.slice(at[3]);
  const pos = (line: string) => all.indexOf(line);
  assert.ok(pos('  Empty folder/') > 0 && pos('  Parts/') > pos('  Empty folder/'));
  assert.ok(pos(`  Parts/Collar.SLDPRT   (${collar.size} bytes)`) > pos('  Parts/'));
  assert.equal(all[pos(`  Parts/Collar.SLDPRT   (${collar.size} bytes)`) + 1], `      vault/objects/${collar.sha256.slice(0, 2)}/${collar.sha256}.bin`);
  // 5: the restore page first, then the manual steps, which begin with the Windows file name extension tip.
  const rebuild = text.slice(text.indexOf(' 5. REBUILD THIS VERSION'));
  assert.ok(rebuild.indexOf('Easiest: open _RESTORE cAdtree.html') >= 0 && rebuild.indexOf('Easiest') < rebuild.indexOf('By hand:'));
  assert.match(rebuild, /pick V2\./);
  assert.ok(rebuild.indexOf('1. On Windows, turn on View > Show > File name extensions') < rebuild.indexOf('2. Make a new, empty folder'));
  assert.match(rebuild, /certutil -hashfile "<file>" SHA256/);
  assert.match(rebuild, /shasum -a 256 "<file>"/);
  assert.match(rebuild, /whole tree/);
  assert.doesNotMatch(text, /geometry|convert/i);
  assert.ok(lines.every((l) => l.length <= 100), 'no line is wider than 100 characters');
});

test('version file: a first version says every file is new; empty notes and no references say so', async () => {
  const f = await fixture();
  const text = listing(f, f.project.vaultState, 0);
  const lines = text.split('\r\n');
  assert.ok(lines.includes('Came after:       nothing: this is the first version of the project'));
  assert.ok(lines.includes('Files:            2 files in 2 folders; 2 new'));
  assert.ok(lines.includes('  What changed:     Base'));
  assert.ok(lines.includes('  Why:              (none)'));
  assert.ok(lines.includes(' 2. CHANGED FILES'));
  assert.ok(lines.includes('  First version: all 2 files in section 4 are new.'));
  assert.ok(lines.includes('  None for this version.'));
  assertPlainText(text);
});

test('version changes: new, changed and removed by path; a missing parent is unknown', async () => {
  const f = await fixture();
  const state = structuredClone(f.project.vaultState);
  const second = state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[1])!;
  second.manifest.files = [
    ...second.manifest.files.filter((file) => file.path !== 'Assembly.SLDASM'),
    { path: 'Parts/Jaw.SLDPRT', size: 3, sha256: 'b'.repeat(64), lastModified: 0 },
  ];
  const changes = versionChanges(state, second);
  assert.deepEqual(changes.changes!.map((c) => `${c.kind} ${c.path}`), ['removed Assembly.SLDASM', 'changed Parts/Collar.SLDPRT', 'new Parts/Jaw.SLDPRT']);
  const text = buildRevisionListing({ projectName: 'P', state, revision: second });
  assert.ok(text.includes('\r\n  removed   Assembly.SLDASM\r\n'));
  assert.ok(text.includes('\r\n  new       Parts/Jaw.SLDPRT\r\n'));
  assert.ok(text.includes('Files:            2 files in 2 folders; 1 changed, 1 new, 1 removed\r\n'));
  second.manifest.parentRevisionId = '20200101-000000-zzzzzz';
  assert.deepEqual(versionChanges(state, second), { parentMissing: true });
  const orphan = buildRevisionListing({ projectName: 'P', state, revision: second });
  assert.match(orphan, /Came after: {7}version 20200101-000000-zzzzzz \(not found in the vault\)\r\n/);
  assert.match(orphan, /Not known: the earlier version is not in the vault\./);
  // Its file notes still appear.
  assert.match(orphan, /Notes on files:\r\n {4}Parts\/Collar\.SLDPRT\r\n {8}Note: Thinner wall/);
});

test('builders are deterministic and normalise line endings, BOMs and trailing spaces in user text', async () => {
  const f = await fixture();
  const state = structuredClone(f.project.vaultState);
  assert.equal(listing(f, state, 1), listing(f, state, 1));
  const revision = state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[1])!;
  revision.manifest.summary = '﻿First  \r\nsecond\rthird\n  ';
  revision.manifest.notes.problem = 'a\r\n\r\nb\t';
  const text = buildRevisionListing({ projectName: 'P', state, revision });
  assertPlainText(text);
  assert.ok(text.includes('Version:          V2: First second third\r\n'));
  assert.ok(text.includes('  What changed:     First\r\n                    second\r\n                    third\r\n'));
  assert.ok(text.includes('  Why:              a\r\n\r\n                    b\r\n'));
  assert.equal(
    buildProjectMap({ generatedAt: GENERATED, projectName: 'P', projectFolder: 'P', state, workingLeaves: {} }),
    buildProjectMap({ generatedAt: GENERATED, projectName: 'P', projectFolder: 'P', state, workingLeaves: {} }),
  );
  assert.equal(buildFileHistoryCsv({ state }), buildFileHistoryCsv({ state }));
});

const MAP_TITLES = [
  ' 1. YOUR LATEST FILES', ' 2. VERSION GRAPH', ' 3. DESIGN CASES (2)', ' 4. VERSIONS, NEWEST FIRST (2)', ' 5. FILE HISTORY (2 FILES)',
  ' 6. REFERENCE DOCUMENTS (1)', ' 7. PROBLEMS FOUND', ' 8. GET YOUR FILES BACK WITHOUT cAdtree',
];

test('project map: title, summary fields, at a glance, contents and eight numbered sections in order', async () => {
  const f = await fixture();
  const state = f.project.vaultState;
  const leaves = Object.fromEntries(Object.entries(f.project.workingPaths).map(([id, path]) => [id, path.split('/').pop()!]));
  const text = buildProjectMap({ generatedAt: GENERATED, projectName: 'Packaging Gripper', projectFolder: 'Packaging Gripper', state, workingLeaves: leaves });
  assertPlainText(text);
  const lines = text.split('\r\n');
  const latest = state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[1])!.manifest;
  const short = (iso: string) => iso.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}).*$/, '$1 $2 UTC');
  assert.deepEqual(lines.slice(0, 3), ['#'.repeat(80), '#  cAdtree PROJECT MAP  |  Packaging Gripper', '#'.repeat(80)]);
  assert.ok(lines.includes('Project:          Packaging Gripper'));
  assert.ok(lines.includes('Project folder:   Packaging Gripper'));
  assert.ok(lines.includes(`Project ID:       ${f.project.record.projectId}`));
  assert.ok(lines.includes('Written:          2026-11-16 09:30 UTC (cAdtree rewrites it after every save and case change)'));
  assert.ok(lines.includes(`Covers up to:     V2, saved ${short(latest.captureCompletedAt)}`));
  assert.ok(lines.includes(`Guide format:     ${OFFLINE_GUIDE_FORMAT_VERSION}`));
  // At a glance.
  const glance = lines.indexOf('AT A GLANCE');
  assert.deepEqual(lines.slice(glance + 1, glance + 7), [
    '  Versions saved:   2 (newest V2)',
    '  Design cases:     2 (1 hidden): Main, Lighter collar',
    '  Files tracked:    2',
    '  Reference docs:   1',
    '  Problems found:   none',
    '  No cAdtree?:      see section 8',
  ]);
  // Contents lists the eight sections, which follow in order, each in a box.
  const contents = lines.indexOf('CONTENTS');
  assert.equal(lines[contents + 1], '  1. Your latest files');
  assert.equal(lines[contents + 8], '  8. Get your files back without cAdtree');
  const at = MAP_TITLES.map((title) => lines.indexOf(title));
  assert.ok(at.every((index, i) => index > 0 && (i === 0 || index > at[i - 1]!)), JSON.stringify(at));
  for (const index of at) assert.ok(lines[index - 1] === '='.repeat(80) && lines[index + 1] === '='.repeat(80));
  // 1: latest files, Main first; the hidden case is marked.
  assert.ok(lines.includes('  Main             working/main'));
  assert.ok(lines.includes('  Lighter collar   working/Lighter collar   [hidden]'));
  // 3: one block per case.
  const cases = lines.slice(at[2], at[3]);
  assert.ok(cases.includes('  Main (the main design)'));
  assert.ok(cases.includes('  Versions:         V1 > V2  (2 versions)'));
  assert.ok(cases.includes('  Lighter collar'));
  assert.ok(cases.includes('  Status:           hidden'));
  assert.ok(cases.includes('  Started from:     V1 (Main)'));
  assert.ok(cases.includes('  Why:              Reduce mass'));
  assert.ok(cases.includes('  Versions:         none saved yet'));
  assert.ok(cases.includes(`  Case ID:          ${f.caseId}`));
  // 4: one block per version, newest first, with the full summary, notes, changed files and its version file.
  const versions = lines.slice(at[3], at[4]);
  const v2 = versions.findIndex((l) => l.startsWith('  V2  |  Main  |  '));
  const v1 = versions.findIndex((l) => l.startsWith('  V1  |  Main  |  '));
  assert.ok(v2 > 0 && v1 > v2);
  assert.equal(versions[v2], `  V2  |  Main  |  ${short(latest.captureCompletedAt)}`);
  assert.ok(versions.includes('  What changed:     Lighter collar with a very long summary that goes on and on and on past the'));
  assert.ok(versions.includes('                    eighty character limit'));
  assert.ok(versions.includes('  Why:              Grip too heavy'));
  assert.ok(versions.includes('  Came after:       V1 (Main)'));
  assert.ok(versions.includes('  Files changed:    1 changed'));
  assert.ok(versions.includes('                    changed   Parts/Collar.SLDPRT'));
  assert.ok(versions.includes('  Version file:     _VERSIONS cAdtree/V2.txt'));
  assert.ok(versions.includes(`  Version ID:       ${f.revisionIds[1]}`));
  assert.ok(versions.includes('  Came after:       nothing (first version)'));
  assert.ok(versions.includes('  Files changed:    2 new'));
  // 5: file history.
  assert.ok(lines.includes('  Assembly.SLDASM       V1 new'));
  assert.ok(lines.includes('  Parts/Collar.SLDPRT   V1 new, V2 changed'));
  assert.ok(lines.includes('  The same list as a spreadsheet: _FILE HISTORY cAdtree.csv'));
  // 6: references.
  assert.match(text, /REFERENCE DOCUMENTS \(1\)\r\n=+\r\n\r\n {2}Load requirement\.pdf\r\n {6}version 1, \d{4}-\d{2}-\d{2}, "Load requirement\.pdf"\r\n {8}vault\/objects\/[0-9a-f]{2}\/[0-9a-f]{64}\.bin/);
  // 7 and 8.
  assert.equal(lines[at[6] + 3], '  None found when this file was written.');
  const recover = text.slice(text.indexOf(' 8. GET YOUR FILES BACK WITHOUT cAdtree'));
  assert.match(recover, /_RESTORE cAdtree\.html \(next to this file\) in Chrome or Edge/);
  assert.match(recover, /_DISCARDED cAdtree\.txt/);
  assert.match(recover, /_FILE HISTORY cAdtree\.csv/);
  assert.match(recover, /_README cAdtree\.txt/);
  assert.ok(lines.every((l) => l.length <= 100), 'no line is wider than 100 characters');
});

test('project map: an empty project, unfinished attempts, a damaged or unwritten version are described plainly', async () => {
  const root = new InMemoryFileSystemAdapter('Workspace');
  await createWorkspace(root);
  const project = await createProject(root, 'New design');
  const empty = buildProjectMap({ generatedAt: GENERATED, projectName: 'New design', projectFolder: 'New design', state: project.vaultState, workingLeaves: { 'branch-main': 'main' } });
  assert.match(empty, /Covers up to: {5}no saved versions yet/);
  assert.match(empty, /Versions saved: {3}none yet/);
  assert.match(empty, / 4\. VERSIONS, NEWEST FIRST \(0\)\r\n=+\r\n\r\n {2}No saved versions yet\./);
  assert.match(empty, / 2\. VERSION GRAPH\r\n=+\r\n\r\n {2}No saved versions yet\./);
  assert.match(empty, / 5\. FILE HISTORY \(0 FILES\)\r\n=+\r\n\r\n {2}\(none\)/);
  assert.match(empty, /Versions: {9}none saved yet/);

  const f = await fixture();
  const state = structuredClone(f.project.vaultState);
  state.incompleteAttempts.push({ id: 'a', kind: 'staging_artifact', path: 'staging/a', detail: 'Interrupted write' });
  state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[0])!.integrityStatus = 'corrupted';
  const text = buildProjectMap({ generatedAt: GENERATED, projectName: 'P', projectFolder: 'P', state, workingLeaves: {}, failedListings: [f.revisionIds[1]!] });
  assert.match(text, /Problems found: {3}3, see section 7/);
  assert.match(text, /Unfinished attempt \(an interrupted save or case; nothing in it is a version\): staging\/a\r\n {6}Detail: Interrupted write/);
  assert.match(text, new RegExp(`V1 \\(${f.revisionIds[0]}\\): its record is damaged, so it has no version file\\.`));
  assert.match(text, /V2 \(Main\): its version file could not be written this time\./);
  assert.match(text, /Version file: {5}none: this version record is damaged \(see section 7\)/);
  assert.match(text, /Version file: {5}_VERSIONS cAdtree\/V2\.txt \(could not be written this time\)/);
  assert.match(text, /Working folder: {3}not found/);
});

test('version graph: one column per case, newest at the top, a design case joins the version it started from', async () => {
  const f = await fixture();
  const state = structuredClone(f.project.vaultState);
  const revisions = [...state.revisions].sort((a, b) => a.manifest.captureCompletedAt.localeCompare(b.manifest.captureCompletedAt));
  const first = versionGraphLines(state, revisions);
  assert.deepEqual(first.slice(0, 3), ['Main', '|  Lighter collar [hidden]', '|  |']);
  assert.match(first[3]!, /^\*  \|   V2   Lighter collar with a very/);
  assert.ok(first[3]!.endsWith('…') && first[3]!.length <= 98, first[3]);
  assert.equal(first[4], "*--'   V1   Base");

  // A third case also started from V1: both join V1 on the same row.
  const second = structuredClone(revisions[1]!);
  Object.assign(second.manifest, {
    revisionId: '20991231-000000-zzzzzz', branchId: '20991231-000000-yyyyyy', displayNumber: 3, summary: 'Wider jaw',
    parentRevisionId: f.revisionIds[0], captureCompletedAt: '2099-12-31T00:00:00.000Z',
  });
  state.revisions.push(second);
  state.branches.push({ ...state.branches.find((b) => b.branchId === f.caseId)!, branchId: '20991231-000000-yyyyyy', name: 'Wider jaw', startingRevisionId: f.revisionIds[0]!, createdAt: '2099-12-30T00:00:00.000Z' });
  const lines = versionGraphLines(state, [...revisions, second]);
  assert.deepEqual(lines.slice(0, 4), ['Main', '|  Lighter collar [hidden]', '|  |  Wider jaw', '|  |  |']);
  assert.equal(lines[4], '|  |  *   V3   Wider jaw');
  assert.match(lines[5]!, /^\*  \|  \|   V2   /);
  assert.equal(lines[6], "*--'--'   V1   Base");
  // In the Map, the graph is section 2, before the cases.
  const map = buildProjectMap({ generatedAt: GENERATED, projectName: 'P', projectFolder: 'P', state, workingLeaves: {} });
  assert.ok(map.indexOf(' 2. VERSION GRAPH') > 0 && map.indexOf(' 2. VERSION GRAPH') < map.indexOf(' 3. DESIGN CASES'));
  assert.ok(map.includes("\r\n  *--'--'   V1   Base\r\n"));
  assert.ok(map.split('\r\n').every((l) => l.length <= 100));
  // Started from V2 instead, its fork crosses the hidden case's line.
  state.branches.at(-1)!.startingRevisionId = f.revisionIds[1]!;
  second.manifest.parentRevisionId = f.revisionIds[1]!;
  const crossing = versionGraphLines(state, [...revisions, second]);
  assert.match(crossing[5]!, /^\*--\+--'   V2   /);
  assert.equal(crossing[6], "*--'      V1   Base");
});

test('version file names: V<number>.txt, a clash gets (2), damaged records get none', async () => {
  const f = await fixture();
  const state = structuredClone(f.project.vaultState);
  assert.deepEqual([...versionFileNames(state).values()], [versionFile(1), versionFile(2)]);
  state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[1])!.manifest.displayNumber = 1;
  assert.deepEqual([...versionFileNames(state).values()], [versionFile(1), `${VERSIONS}/V1 (2).txt`]);
  const map = buildProjectMap({ generatedAt: GENERATED, projectName: 'P', projectFolder: 'P', state, workingLeaves: {} });
  assert.match(map, /Version file: {5}_VERSIONS cAdtree\/V1 \(2\)\.txt \(another version has the same number\)/);
  state.revisions[0]!.integrityStatus = 'corrupted';
  assert.equal(versionFileNames(state).size, 1);
});

test('file history CSV: BOM, quoted header, one row per change ordered by path, removed rows and formula guard', async () => {
  const f = await fixture();
  const state = structuredClone(f.project.vaultState);
  const csv = buildFileHistoryCsv({ state });
  assert.ok(csv.startsWith('\uFEFF"path","change","version","case","saved_utc","after_version","size_bytes","sha256","object_file","version_file","summary","version_id"\r\n'));
  assert.ok(csv.endsWith('\r\n') && !/(?<!\r)\n/.test(csv));
  const rows = csv.slice(1).trimEnd().split('\r\n').slice(1);
  assert.deepEqual(rows.map((row) => row.split(',').slice(0, 3).join(',')), [
    '"Assembly.SLDASM","new","V1"', '"Parts/Collar.SLDPRT","new","V1"', '"Parts/Collar.SLDPRT","changed","V2"',
  ]);
  const collar = state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[1])!.manifest.files.find((file) => file.path === 'Parts/Collar.SLDPRT')!;
  assert.ok(rows[2]!.includes(`"${collar.size}","${collar.sha256}","vault/objects/${collar.sha256.slice(0, 2)}/${collar.sha256}.bin","${versionFile(2)}"`));
  assert.ok(rows[2]!.endsWith(`,"${f.revisionIds[1]}"`));
  // A removed file has no size, checksum or object; text that a spreadsheet would run gets a leading '.
  const second = state.revisions.find((r) => r.manifest.revisionId === f.revisionIds[1])!;
  second.manifest.files = second.manifest.files.filter((file) => file.path !== 'Assembly.SLDASM');
  second.manifest.summary = '=HYPERLINK("x") "quoted"';
  const changed = buildFileHistoryCsv({ state });
  const removed = changed.split('\r\n').find((row) => row.startsWith('"Assembly.SLDASM","removed"'))!;
  assert.match(removed, /^"Assembly\.SLDASM","removed","V2","Main","[^"]+","V1","","","","_VERSIONS cAdtree\/V2\.txt","'=HYPERLINK\(""x""\) ""quoted""",/);
});

test('path builders and internal path templates', () => {
  assert.deepEqual(projectMapPath(), [MAP]);
  assert.deepEqual(fileHistoryPath(), [HISTORY]);
  assert.deepEqual(versionFilePath(3), [VERSIONS, 'V3.txt']);
  assert.deepEqual(versionFilePath(3, 2), [VERSIONS, 'V3 (2).txt']);
  const map = INTERNAL_PATH_TEMPLATES.find((t) => t.label === 'project offline map')!;
  const versionTemplate = INTERNAL_PATH_TEMPLATES.find((t) => t.label === 'project offline version file')!;
  const historyTemplate = INTERNAL_PATH_TEMPLATES.find((t) => t.label === 'project offline file history')!;
  assert.equal(map.shape, MAP);
  assert.equal(map.reserveLength, MAP.length + 7);
  assert.equal(versionTemplate.relativeLength, `${VERSIONS}/V999999 (9).txt`.length);
  assert.equal(historyTemplate.relativeLength, HISTORY.length);
  assert.ok(!INTERNAL_PATH_TEMPLATES.some((t) => t.shape === 'vault/revisions/{rev}.txt'), 'format 2 listings are no longer written');
  assert.equal(internalReserve(), 110);
});

// ---------------------------------------------------------------------------
// refreshProjectGuide
// ---------------------------------------------------------------------------

test('refresh writes the Map, one file per version and the file history; a second refresh rewrites only the Map', async () => {
  const f = await fixture();
  const fixedNow = () => new Date('2026-11-16T10:00:00.000Z');
  f.writes.length = 0;
  const first = await refreshProjectGuide(f.root, f.containerPath, { now: fixedNow });
  assert.equal(first.status, 'written');
  assert.deepEqual(first.failed, []);
  assert.deepEqual([...first.written].sort(), [MAP, RESTORE, HISTORY, versionFile(1), versionFile(2)].sort());
  const map = await readText(f, [MAP]);
  assert.match(map, /Written: {10}2026-11-16 10:00 UTC/);
  assert.match(map, /Status: {11}hidden/);
  assert.match(map, /Lighter collar {3}working\/Lighter collar {3}\[hidden\]/);
  for (const [index, id] of f.revisionIds.entries()) {
    const text = await readText(f, [VERSIONS, `V${index + 1}.txt`]);
    assert.match(text, new RegExp(`Version ID: {7}${id}\r\n`));
    assert.match(text, /\r\n 4\. EVERY FOLDER AND FILE \(/);
    assertPlainText(text);
  }
  // The CSV is stored with its BOM.
  const container = await f.root.getDirectory(f.containerPath.split('/'));
  assert.deepEqual([...(await container.readFileBytes([HISTORY])).slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assertPlainText(map);
  assert.equal(guideWrites(f).length, 5);
  // Format 3 writes nothing next to the manifests.
  assert.ok(!f.writes.some((w) => /\/vault\/revisions\/[^/]+\.txt$/.test(w)));

  f.writes.length = 0;
  const second = await refreshProjectGuide(f.root, f.containerPath, { now: () => new Date('2026-11-16T11:00:00.000Z') });
  assert.equal(second.status, 'written');
  // Neither the version files, the file history nor the restore page are rewritten for a new time alone.
  assert.deepEqual(second.written, [MAP]);
  assert.deepEqual(guideWrites(f).map((w) => w.split('/').pop()), [MAP]);
  assert.match(await readText(f, [MAP]), /Written: {10}2026-11-16 11:00 UTC/);
});

test('refresh never writes outside the Map, the restore page, the file history and _VERSIONS cAdtree', async () => {
  const f = await fixture();
  f.writes.length = 0;
  await refreshProjectGuide(f.root, f.containerPath);
  assert.equal(f.writes.length, 5);
  for (const write of f.writes) {
    const relative = write.slice(`Workspace/${f.containerPath}/`.length);
    assert.ok([MAP, RESTORE, HISTORY].includes(relative) || /^_VERSIONS cAdtree\/V\d+\.txt$/.test(relative), relative);
  }
});

test('a hand-edited or deleted version file is restored; a correct one is left alone', async () => {
  const f = await fixture();
  await refreshProjectGuide(f.root, f.containerPath);
  const container = await f.root.getDirectory(f.containerPath.split('/'));
  const original = await readText(f, [VERSIONS, 'V1.txt']);
  await container.writeFileText([VERSIONS, 'V1.txt'], 'edited by hand\r\n');
  await container.removeEntry([VERSIONS, 'V2.txt']);
  await container.writeFileText([HISTORY], 'edited\r\n');
  f.writes.length = 0;
  const result = await refreshProjectGuide(f.root, f.containerPath);
  assert.equal(result.status, 'written');
  assert.deepEqual([...result.written].sort(), [MAP, HISTORY, versionFile(1), versionFile(2)].sort());
  assert.equal(await readText(f, [VERSIONS, 'V1.txt']), original);
  assert.equal(guideWrites(f).length, 4);
});

test('opening the vault with the guide present yields the same state and no new problems', async () => {
  const f = await fixture();
  const before = await openExistingVault(f.project.vaultDir);
  await refreshProjectGuide(f.root, f.containerPath);
  const container = await f.root.getDirectory(f.containerPath.split('/'));
  assert.equal((await (await container.getDirectory([VERSIONS])).listEntries()).length, 2);
  const after = await openExistingVault(f.project.vaultDir);
  assert.deepEqual(after.corruptedRecords, before.corruptedRecords);
  assert.deepEqual(after.incompleteAttempts, before.incompleteAttempts);
  assert.deepEqual(after.revisions, before.revisions);
  assert.deepEqual(after.branches, before.branches);
  assert.deepEqual(after.branchHeads, before.branchHeads);
  assert.equal(JSON.stringify(after), JSON.stringify(before));
  const reopened = (await openWorkspace(f.root)).projects[0]!;
  assert.equal(reopened.status, 'ready');
  assert.deepEqual(reopened.issues, []);
});

test('a failing write yields partial, never throws, and the other files are still written', async () => {
  const f = await fixture();
  f.root.setHooks({
    onBeforeWrite: (full) => { if (full.endsWith(`/${VERSIONS}/V1.txt`)) throw new Error('disk full'); },
  });
  const warned: unknown[][] = [];
  const realWarn = console.warn;
  console.warn = (...args: unknown[]) => { warned.push(args); };
  let result;
  try {
    result = await refreshProjectGuide(f.root, f.containerPath);
  } finally {
    console.warn = realWarn;
  }
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.failed.map((item) => item.path), [versionFile(1)]);
  assert.match(result.failed[0]!.error, /disk full/);
  assert.ok(result.written.includes(MAP));
  assert.ok(result.written.includes(versionFile(2)));
  assert.ok(result.written.includes(HISTORY));
  assert.equal(warned.length, 1);
  const container = await f.root.getDirectory(f.containerPath.split('/'));
  assert.equal(await container.hasFile([VERSIONS, 'V1.txt']), false);
  // The Map says so next to the version whose file is missing, and only there.
  const map = await readText(f, [MAP]);
  assert.ok(map.includes(`Version file:     ${versionFile(1)} (could not be written this time)`));
  assert.ok(map.includes('V1 (Main): its version file could not be written this time.'));
  assert.ok(!map.includes(`${versionFile(2)} (could not be written`));
  // The project still opens identically.
  const state = await openExistingVault(f.project.vaultDir);
  assert.deepEqual(state.corruptedRecords, []);
  assert.equal((await openWorkspace(f.root)).projects[0]!.status, 'ready');
});

test('a read-back mismatch is a failure, and a Map failure is reported', async () => {
  const f = await fixture();
  // Simulate a path failure on the Map using the adapter's own fault injection.
  f.root.setAddress('/ws');
  f.root.simulateFailureAt(`/ws/${f.containerPath}/${MAP}`, new DOMException('too long', 'InvalidStateError'));
  const originalWarn = console.warn;
  console.warn = () => {};
  let result;
  try {
    result = await refreshProjectGuide(f.root, f.containerPath);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.failed.map((item) => item.path), [MAP]);
  assert.deepEqual([...result.written].sort(), [RESTORE, HISTORY, versionFile(1), versionFile(2)].sort());
});

test('a duplicated project is skipped without any write, and the skip is logged', async () => {
  const f = await fixture();
  const original = await f.root.getDirectory(f.containerPath.split('/'));
  const copy = await f.root.getDirectory(['projects', 'explicit-duplicate'], { create: true });
  await copyVerifiedTree(original, copy);
  f.writes.length = 0;
  for (const path of [f.containerPath, 'projects/explicit-duplicate']) {
    const { value: result, warned } = await warnings(() => refreshProjectGuide(f.root, path));
    assert.equal(result.status, 'skipped');
    assert.match(result.reason ?? '', /more than one location/);
    assert.deepEqual(result.written, []);
    assert.equal(warned.length, 1);
    assert.match(warned[0]!, /skipped .*more than one location/);
  }
  assert.deepEqual(f.writes, []);
});

test('a copy that does not open cleanly is not a duplicate: the app rule decides, so the original is still written', async () => {
  const f = await fixture();
  const original = await f.root.getDirectory(f.containerPath.split('/'));
  const copy = await f.root.getDirectory(['projects', 'half-copy'], { create: true });
  await copyVerifiedTree(original, copy);
  // The copy's record no longer validates, so the workspace scan can't read its identity.
  await copy.writeFileText(['.cadtree', 'project.json'], '{ "broken": true }');
  const scan = await openWorkspace(f.root);
  assert.deepEqual(scan.projects.map((p) => p.status).sort(), ['damaged', 'ready']);
  const ok = await refreshProjectGuide(f.root, f.containerPath);
  assert.equal(ok.status, 'written');
  const { value: broken, warned } = await warnings(() => refreshProjectGuide(f.root, 'projects/half-copy'));
  assert.equal(broken.status, 'skipped');
  assert.match(broken.reason ?? '', /read-only \(damaged\)/);
  assert.equal(warned.length, 1);
});

test('a read-only, damaged or missing project, or a read-only workspace, is skipped without any write', async () => {
  const f = await fixture();
  f.writes.length = 0;
  // Damaged: the project's ready marker disappears.
  const container = await f.root.getDirectory(f.containerPath.split('/'));
  await container.removeEntry(['.cadtree', 'ready.json']);
  const { value: damaged, warned } = await warnings(() => refreshProjectGuide(f.root, f.containerPath));
  assert.equal(damaged.status, 'skipped');
  assert.match(damaged.reason ?? '', /read-only/);
  assert.equal(warned.length, 1);
  // Missing: a container that doesn't exist. Never throws.
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const missing = await refreshProjectGuide(f.root, 'projects/Nothing here');
    assert.equal(missing.status, 'skipped');
    assert.deepEqual(missing.written, []);
  } finally {
    console.warn = originalWarn;
  }
  // Read-only workspace.
  f.root.setHooks({ writePermission: 'denied' });
  const { value: denied } = await warnings(() => refreshProjectGuide(f.root, f.containerPath));
  assert.equal(denied.status, 'skipped');
  assert.match(denied.reason ?? '', /not writable/);
  assert.deepEqual(f.writes, []);
});

test('a project with corrupted history is skipped', async () => {
  const f = await fixture();
  const secondId = f.revisionIds[1]!;
  await f.project.vaultDir.writeFileText(['revisions', `${secondId}.manifest.json`], '{ not json');
  f.writes.length = 0;
  const { value: result } = await warnings(() => refreshProjectGuide(f.root, f.containerPath));
  assert.equal(result.status, 'skipped');
  assert.deepEqual(f.writes, []);
});

test('the guide stays out of strict vault folders and simultaneous refreshes are serialised', async () => {
  const f = await fixture();
  const results = await Promise.all([
    refreshProjectGuide(f.root, f.containerPath),
    refreshProjectGuide(f.root, f.containerPath),
  ]);
  assert.deepEqual(results.map((r) => r.status), ['written', 'written']);
  for (const strict of ['staging', 'components', 'references', 'case-lifecycle', 'applications']) {
    const hits = f.writes.filter((w) => w.includes(`/vault/${strict}/`) && w.endsWith('.txt'));
    assert.deepEqual(hits, [], strict);
  }
  const state: VaultState = await openExistingVault(f.project.vaultDir);
  assert.deepEqual(state.corruptedRecords, []);
});

test('workspace discovery is unaffected by the Map in the project folder', async () => {
  const f = await fixture();
  await refreshProjectGuide(f.root, f.containerPath);
  const state = await openWorkspace(f.root);
  assert.equal(state.projects.length, 1);
  assert.equal(state.projects[0]!.status, 'ready');
  const entries = (await (await f.root.getDirectory(f.containerPath.split('/'))).listEntries()).map((e: { name: string }) => e.name);
  assert.ok(entries.includes(MAP));
});

test('an unexpected error is reported as an error, never thrown; a normal skip carries no error', async () => {
  const broken = { queryPermission: async () => { throw new Error('boom'); } } as unknown as FileSystemDirectoryAdapter;
  const realWarn = console.warn;
  console.warn = () => {};
  try {
    const result = await refreshProjectGuide(broken, 'projects/X');
    assert.equal(result.status, 'skipped');
    assert.equal(result.error, 'boom');
    const readOnly = { queryPermission: async () => 'prompt' } as unknown as FileSystemDirectoryAdapter;
    const quiet = await refreshProjectGuide(readOnly, 'projects/X');
    assert.equal(quiet.status, 'skipped');
    assert.equal(quiet.error, undefined);
  } finally {
    console.warn = realWarn;
  }
});
