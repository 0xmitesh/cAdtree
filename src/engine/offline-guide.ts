/**
 * Offline guide (project parts): plain-text files that let a person find and recover their files with only a
 * file browser and a text editor, even without cAdtree.
 *
 *   _README cAdtree.txt                     (home root) how to find and recover files without cAdtree
 *   _INDEX cAdtree.txt                      (home root) the home's workspaces and projects and their folders
 *   projects/<P>/_MAP cAdtree.txt           the project's Map: latest files, cases, versions, file history, references
 *   projects/<P>/_VERSIONS cAdtree/V3.txt   one version in full: what changed, notes, every file and its vault object
 *   projects/<P>/_FILE HISTORY cAdtree.csv  one row per file change, for a spreadsheet or a script
 *   projects/<P>/_RESTORE cAdtree.html      a self-contained page that restores files or a whole revision (offline-restore-page.ts)
 *
 * Guide format 2 wrote version listings to vault/revisions/<id>.txt. Format 3 no longer writes them and leaves
 * any that exist in place (they are harmless and still correct).
 *
 * Derived, never authoritative: cAdtree never reads these files to decide anything, and they can be deleted
 * and rebuilt at any time. The builders are pure (no I/O, no clock): the same inputs give the same text.
 * refreshProjectGuide() and refreshHomeGuide() are the only writers. They are best-effort and never throw, so a failed guide write
 * can't fail an operation (AGENTS.md §3: nothing here touches staging/, components/, references/,
 * case-lifecycle/ or applications/).
 *
 * Text format: UTF-8, no BOM (the CSV has one, for Excel), CRLF line endings, no trailing whitespace, ends with a single CRLF.
 * Never claims that geometry changed and never mentions format conversion.
 */
import { DISCARDED_NOTE_FILENAME } from './discarded-paths';
import type { FileSystemDirectoryAdapter } from './fs-adapter';
import { withProjectWriterLock } from './locks';
import { getObjectPathSegments } from './object-store';
import { caseLifecycle } from './case-lifecycle';
import { capturedReferenceLibrary, type ProjectReference, type ReferenceVersion } from './references';
import type { FileEntry, ReconstructedRevision, VaultState } from './types';
import { MAIN_BRANCH_ID } from './types';
import { formatRevisionNumber } from './vault-service';
import { openWorkspace, resolveManagedProject, type ManagedProject } from './workspace-service';
import { openHome, type HomeWorkspaceEntry } from './home-service';
import {
  HOME_README_FILENAME, OFFLINE_GUIDE_FORMAT_VERSION, PROJECT_FILE_HISTORY_FILENAME, PROJECT_MAP_FILENAME, PROJECT_RESTORE_PAGE_FILENAME,
  PROJECT_VERSIONS_FOLDER, VERSION_FILE_MAX_CLASH, VERSION_FILE_MAX_NUMBER, fileHistoryPath, homeIndexPath, homeReadmePath, projectMapPath,
  restorePagePath, versionFilePath,
} from './offline-guide-paths';
import { buildRestorePage, restorePageWithoutGenerated } from './offline-restore-page';

export { OFFLINE_GUIDE_FORMAT_VERSION, fileHistoryPath, homeIndexPath, homeReadmePath, projectMapPath, restorePagePath, versionFilePath };

const EOL = '\r\n';
/** Prose is wrapped at this many columns. */
const WRAP = 100;
const NONE = '(none)';

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/** Removes what a UTF-8 text file can't round-trip: BOM, lone surrogates and control characters (except tab and line breaks). */
function clean(value: string): string {
  return String(value ?? '')
    .replace(/﻿/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

const splitLines = (value: string): string[] => clean(value).split(/\r\n|\r|\n/);

/** One line: runs of whitespace collapse to a single space. */
const oneLine = (value: string): string => clean(value).replace(/\s+/g, ' ').trim();

/** At most `limit` characters (counted in code points), ending in an ellipsis when cut. */
function truncate(value: string, limit: number): string {
  const chars = Array.from(oneLine(value));
  return chars.length <= limit ? chars.join('') : `${chars.slice(0, limit - 1).join('')}…`;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

class Doc {
  private readonly lines: string[] = [];

  line(text = '', indent = 0): this {
    this.lines.push(`${' '.repeat(indent)}${clean(text)}`);
    return this;
  }

  /** `key: value`; a multi-line value continues on indented lines; an empty value reads "(none)". */
  kv(key: string, value: string, indent = 0): this {
    const parts = splitLines(value);
    const empty = parts.every((part) => !part.trim());
    const [first, ...rest] = empty ? [NONE] : parts;
    this.line(`${key}: ${first}`, indent);
    for (const part of rest) this.line(part, indent + 4);
    return this;
  }

  /** Prose wrapped at WRAP columns. `marker` (e.g. "1. ") starts the first line; later lines align under the text. */
  para(text: string, indent = 0, marker = ''): this {
    const pad = ' '.repeat(marker.length);
    let current = '';
    let first = true;
    const flush = () => {
      this.line(`${first ? marker : pad}${current}`, indent);
      first = false;
      current = '';
    };
    for (const word of oneLine(text).split(' ').filter(Boolean)) {
      if (current && indent + marker.length + current.length + 1 + word.length > WRAP) flush();
      current = current ? `${current} ${word}` : word;
    }
    if (current) flush();
    return this;
  }

  /** A blank line, the title, then an underline of `rule` characters. */
  heading(title: string, rule = '='): this {
    return this.line().line(title).line(rule.repeat(title.length));
  }

  /** Lines with a trailing blank line before the next section. */
  section(title: string): this {
    return this.line('').line(title);
  }

  text(): string {
    // Trailing whitespace is removed per line, then the document ends with exactly one CRLF.
    const out = this.lines.map((line) => line.replace(/[ \t]+$/g, ''));
    while (out.length && out[out.length - 1] === '') out.pop();
    return out.join(EOL) + EOL;
  }
}

/** Shared header. The home Readme passes no time line: it is stable text that changes only with the guide format. */
function header(kind: string, timeLine?: string): Doc {
  const doc = new Doc().line(`cAdtree offline guide — ${kind}`);
  if (timeLine !== undefined) doc.line(timeLine);
  return doc
    .line(`Guide format: ${OFFLINE_GUIDE_FORMAT_VERSION}`)
    .line()
    .line('This file is a guide generated by cAdtree. If it disagrees with the vault records, the vault is correct.')
    .line('Do not edit files inside the vault folder. Copy them elsewhere first.');
}

/** Object file of a content hash, relative to the project folder ("/"-separated). */
const objectPath = (sha256: string): string => ['vault', ...getObjectPathSegments(sha256)].join('/');

const byTimeThenId = (a: ReconstructedRevision, b: ReconstructedRevision): number =>
  compare(a.manifest.captureCompletedAt, b.manifest.captureCompletedAt) || compare(a.manifest.revisionId, b.manifest.revisionId);

/** Completed revisions, oldest first (completion time, then ID). */
function orderedRevisions(state: VaultState): ReconstructedRevision[] {
  return [...state.revisions].sort(byTimeThenId);
}

function versionNumber(reference: ProjectReference, version: ReferenceVersion): number {
  return reference.versions.findIndex((candidate) => candidate.versionId === version.versionId) + 1;
}

// ---------------------------------------------------------------------------
// Revision listing (one version's file: _VERSIONS cAdtree/V3.txt)
// ---------------------------------------------------------------------------

/** "2026-12-30 13:41 UTC" from an ISO time; anything else is shown as it is. */
function shortTime(iso: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?Z$/.exec(iso ?? '');
  return match ? `${match[1]} ${match[2]} UTC` : oneLine(iso);
}

const shortDate = (iso: string): string => /^\d{4}-\d{2}-\d{2}/.exec(iso ?? '')?.[0] ?? oneLine(iso);

/** "1,234,567 bytes". */
const sizeText = (size: number): string => `${Math.max(0, Math.trunc(size)).toLocaleString('en-US')} ${size === 1 ? 'byte' : 'bytes'}`;

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** `text` padded to `width` columns (code points); cut with an ellipsis when longer. */
function fit(text: string, width: number): string {
  const chars = Array.from(oneLine(text));
  if (chars.length > width) return `${chars.slice(0, Math.max(1, width - 1)).join('')}…`;
  return chars.join('') + ' '.repeat(width - chars.length);
}

const widthOf = (text: string): number => Array.from(text).length;

export type FileChangeKind = 'new' | 'changed' | 'removed';

export interface FileChange {
  path: string;
  kind: FileChangeKind;
  /** The file as saved in this version; for a removed file, as it was in the parent. */
  file: FileEntry;
}

/** What one version changed compared with its parent, by path. A renamed file shows as removed plus new. */
export interface VersionChanges {
  /** Undefined for the first version, or when the parent is not in the vault (then `changes` is undefined too). */
  parent?: ReconstructedRevision;
  parentMissing: boolean;
  changes?: FileChange[];
}

export function versionChanges(state: VaultState, revision: ReconstructedRevision): VersionChanges {
  const parentId = revision.manifest.parentRevisionId;
  const files = revision.manifest.files;
  if (!parentId) return { parentMissing: false, changes: files.map((file) => ({ path: file.path, kind: 'new' as const, file })) };
  const parent = state.revisions.find((candidate) => candidate.manifest.revisionId === parentId);
  if (!parent) return { parentMissing: true };
  const before = new Map(parent.manifest.files.map((file) => [file.path, file]));
  const now = new Set(files.map((file) => file.path));
  const changes: FileChange[] = [];
  for (const file of files) {
    const old = before.get(file.path);
    if (!old) changes.push({ path: file.path, kind: 'new', file });
    else if (old.sha256 !== file.sha256) changes.push({ path: file.path, kind: 'changed', file });
  }
  for (const file of parent.manifest.files) if (!now.has(file.path)) changes.push({ path: file.path, kind: 'removed', file });
  changes.sort((a, b) => compare(a.path, b.path));
  return { parent, parentMissing: false, changes };
}

/** "1 changed, 2 new", "no file changes", "unknown (earlier version not found)". */
function changeCounts(changes: VersionChanges): string {
  if (!changes.changes) return 'unknown';
  const counts = (['changed', 'new', 'removed'] as const)
    .map((kind) => [kind, changes.changes!.filter((change) => change.kind === kind).length] as const)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`);
  return counts.length ? counts.join(', ') : 'no file changes';
}

const caseTitle = (state: VaultState, branchId: string): string => {
  const branch = state.branches.find((candidate) => candidate.branchId === branchId);
  return branch ? oneLine(branch.name) : 'Unknown case';
};

const versionName = (revision: ReconstructedRevision): string => formatRevisionNumber(revision.manifest.displayNumber);

/**
 * Where each completed, undamaged version's file goes, relative to the project folder ("/"-separated). Same
 * number twice (only after a damaged save was put back) → "V3 (2).txt" for the later one. Versions whose
 * file name would not fit the path-budget template are left out.
 */
export function versionFileNames(state: VaultState): Map<string, string> {
  const names = new Map<string, string>();
  const seen = new Map<number, number>();
  for (const revision of orderedRevisions(state)) {
    if (revision.integrityStatus === 'corrupted') continue;
    const number = revision.manifest.displayNumber;
    const clash = (seen.get(number) ?? 0) + 1;
    seen.set(number, clash);
    if (!Number.isInteger(number) || number < 1 || number > VERSION_FILE_MAX_NUMBER || clash > VERSION_FILE_MAX_CLASH) continue;
    names.set(revision.manifest.revisionId, versionFilePath(number, clash).join('/'));
  }
  return names;
}

const READ_ONLY_NOTE = 'The vault is the true record: if this file ever disagrees with it, the vault is right.';
/** Width of the section rules; narrower than WRAP so the boxes fit a default Notepad window. */
const RULE = 80;
/** Labels of key/value lines in the guide are padded to this width, so the values line up. */
const LABEL = 18;

/** A field: `Label:` padded, then the value; multi-line values continue under the value column. */
function field(doc: Doc, label: string, value: string, indent = 2): void {
  const parts = splitLines(value);
  const empty = parts.every((part) => !part.trim());
  const room = WRAP - indent - LABEL;
  // Each line of the value is wrapped at word boundaries to fit beside the label column.
  const wrapped = (empty ? [NONE] : parts).flatMap((part) => {
    const out: string[] = [];
    let current = '';
    for (const word of part.split(' ')) {
      if (current && widthOf(current) + 1 + widthOf(word) > room) {
        out.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    out.push(current);
    return out;
  });
  const [first, ...rest] = wrapped;
  doc.line(`${`${label}:`.padEnd(LABEL)}${first}`, indent);
  for (const part of rest) doc.line(part, indent + LABEL);
}

/** A numbered section: a blank line, a rule of `=`, the title, another rule. */
function sectionBox(doc: Doc, title: string): void {
  const shown = title.toUpperCase().replace(/CADTREE/g, 'cAdtree');
  doc.line().line('='.repeat(RULE)).line(` ${shown}`).line('='.repeat(RULE));
}

/** One entry inside a section (a version, a case): a blank line, the title, a rule of `-`. */
function entryHeading(doc: Doc, title: string): void {
  doc.line().line(title, 2).line('-'.repeat(Math.min(RULE - 2, Math.max(20, widthOf(title)))), 2);
}

/** The big title box at the top of a guide file. */
function titleBox(doc: Doc, title: string): void {
  doc.line('#'.repeat(RULE)).line(`#  ${title}`).line('#'.repeat(RULE));
}

/** The contents list under the title, so the reader sees every section before scrolling. */
function contents(doc: Doc, titles: string[]): void {
  doc.line().line('CONTENTS');
  titles.forEach((title, index) => doc.line(`${index + 1}. ${title}`, 2));
}

const CHANGE_LIST_LIMIT = 12;

/** Changed files as `changed   path` lines, at most CHANGE_LIST_LIMIT, then how many more. */
function changeList(doc: Doc, changes: FileChange[], indent: number, more: string): void {
  for (const change of changes.slice(0, CHANGE_LIST_LIMIT)) doc.line(`${change.kind.padEnd(10)}${change.path}`, indent);
  if (changes.length > CHANGE_LIST_LIMIT) doc.line(`... and ${changes.length - CHANGE_LIST_LIMIT} more: ${more}`, indent);
}

export interface RevisionListingInput {
  projectName: string;
  state: VaultState;
  revision: ReconstructedRevision;
}

const VERSION_FILE_SECTIONS = ['What changed and why', 'Changed files', 'Reference documents', 'Every folder and file', 'Rebuild this version'];

/** Text of `_VERSIONS cAdtree/V<n>.txt`. Pure and deterministic; it depends only on the saved records, so it never changes. */
export function buildRevisionListing(input: RevisionListingInput): string {
  const { state, revision } = input;
  const manifest = revision.manifest;
  const changes = versionChanges(state, revision);
  const parentText = !manifest.parentRevisionId
    ? 'nothing: this is the first version of the project'
    : changes.parent
      ? `${versionName(changes.parent)} (${caseTitle(state, changes.parent.manifest.branchId)}), saved ${shortTime(changes.parent.manifest.captureCompletedAt)}`
      : `version ${manifest.parentRevisionId} (not found in the vault)`;

  const doc = new Doc();
  titleBox(doc, `cAdtree VERSION ${versionName(revision)}  |  ${oneLine(input.projectName)}`);
  doc.line();
  field(doc, 'Version', `${versionName(revision)}: ${oneLine(manifest.summary) || NONE}`, 0);
  field(doc, 'Case', caseTitle(state, manifest.branchId), 0);
  field(doc, 'Saved', shortTime(manifest.captureCompletedAt), 0);
  field(doc, 'Came after', parentText, 0);
  field(doc, 'Files', `${plural(manifest.files.length, 'file')} in ${plural(manifest.directories.length, 'folder')}; ${changeCounts(changes)}`, 0);
  field(doc, 'Version ID', manifest.revisionId, 0);
  field(doc, 'Guide format', String(OFFLINE_GUIDE_FORMAT_VERSION), 0);
  doc.line();
  doc.line(READ_ONLY_NOTE);
  doc.line(`Paths are relative to the project folder (the folder that holds ${PROJECT_VERSIONS_FOLDER}).`);
  contents(doc, VERSION_FILE_SECTIONS);

  sectionBox(doc, `1. ${VERSION_FILE_SECTIONS[0]}`);
  doc.line();
  field(doc, 'What changed', manifest.summary);
  field(doc, 'Description', manifest.notes.modification);
  field(doc, 'Why', manifest.notes.problem);
  field(doc, 'What you noticed', manifest.notes.observations);

  const fileNotes = new Map((manifest.fileNotes ?? []).map((note) => [note.path, note]));
  const noteLines = (path: string, indent: number) => {
    const note = fileNotes.get(path);
    if (!note) return;
    for (const [label, value] of [['Note', note.modification], ['Why', note.problem], ['What you noticed', note.observations]] as const) {
      if (value?.trim()) doc.kv(label, value, indent);
    }
  };

  sectionBox(doc, `2. ${VERSION_FILE_SECTIONS[1]}${changes.parent ? ` (compared with ${versionName(changes.parent)})` : ''}`);
  doc.line();
  const listed = new Set<string>();
  if (!manifest.parentRevisionId) {
    doc.line(`First version: all ${plural(manifest.files.length, 'file')} in section 4 are new.`, 2);
  } else if (!changes.changes) {
    doc.line('Not known: the earlier version is not in the vault. Every file is listed in section 4.', 2);
  } else {
    if (!changes.changes.length) doc.line('No file changes.', 2);
    for (const change of changes.changes) {
      doc.line(`${change.kind.padEnd(10)}${change.path}`, 2);
      if (change.kind !== 'removed') {
        noteLines(change.path, 12);
        listed.add(change.path);
      }
    }
  }
  // Notes on files not listed above (every note of a first version, or a note on an unchanged file).
  const otherNotes = [...fileNotes.keys()].filter((path) => !listed.has(path)).sort(compare);
  if (otherNotes.length) {
    doc.line().line(listed.size ? 'Notes on other files:' : 'Notes on files:', 2);
    for (const path of otherNotes) {
      doc.line(path, 4);
      noteLines(path, 8);
    }
  }

  sectionBox(doc, `3. ${VERSION_FILE_SECTIONS[2]}`);
  doc.line();
  referenceLines(doc, state, manifest.revisionId);

  sectionBox(doc, `4. ${VERSION_FILE_SECTIONS[3]} (${plural(manifest.files.length, 'file')}, ${plural(manifest.directories.length, 'folder')})`);
  doc.line();
  doc.para("Folders end in /. Under each file is the vault object that holds its bytes; the object's name is the file's SHA-256 checksum.", 2);
  doc.line();
  const entries = [
    ...manifest.directories.map((path) => ({ path, file: undefined as FileEntry | undefined })),
    ...manifest.files.map((file) => ({ path: file.path, file })),
  ].sort((a, b) => compare(a.path, b.path));
  if (!entries.length) doc.line(NONE, 2);
  for (const entry of entries) {
    if (!entry.file) {
      doc.line(`${entry.path}/`, 2);
      continue;
    }
    doc.line(`${entry.path}   (${sizeText(entry.file.size)})`, 2);
    doc.line(objectPath(entry.file.sha256), 6);
  }

  sectionBox(doc, `5. ${VERSION_FILE_SECTIONS[4]}`);
  doc.line();
  doc.para(
    `Easiest: open ${PROJECT_RESTORE_PAGE_FILENAME} in the project folder with Google Chrome or Microsoft Edge, choose ` +
      `"Rebuild a whole version" and pick ${versionName(revision)}. It rebuilds every folder and file and checks each one.`,
    2,
  );
  doc.line();
  doc.line('By hand:', 2);
  doc.line('1. On Windows, turn on View > Show > File name extensions in File Explorer.', 2);
  doc.line('2. Make a new, empty folder outside the project folder.', 2);
  doc.line('3. In it, create every folder listed in section 4 (the lines ending in /).', 2);
  doc.para("Copy each file's object into place and rename the copy to the file's name (it must not end in .bin).", 2, '4. ');
  doc.line('5. Check each copy. The result must equal the object\'s name without .bin:', 2);
  doc.line('Windows:  certutil -hashfile "<file>" SHA256', 7);
  doc.line('Mac:      shasum -a 256 "<file>"', 7);
  doc.line('If it differs, do not use that file.', 5);
  doc.line('Rebuild the whole tree, not single files: assemblies and drawings find their parts by name and', 2);
  doc.line('relative path.', 2);
  return doc.text();
}

function referenceLines(doc: Doc, state: VaultState, revisionId: string): void {
  const context = state.references?.contexts[revisionId];
  if (context?.status === 'unavailable') {
    doc.line('Reference records could not be read when this file was written.', 2);
    return;
  }
  const links = context?.status === 'available' && context.record ? context.record.links : [];
  if (!links.length) {
    doc.line('None for this version.', 2);
    return;
  }
  const captured = capturedReferenceLibrary(state, revisionId);
  const library = state.references?.library ?? [];
  links.forEach((link, index) => {
    const reference = captured.find((item) => item.referenceId === link.referenceId) ?? library.find((item) => item.referenceId === link.referenceId);
    const version = reference?.versions.find((item) => item.versionId === link.versionId);
    const scope = link.origin === 'project' ? 'project-wide' : 'added for this version';
    if (!reference || !version) {
      doc.line(`${index + 1}. Reference ${link.referenceId}, version ${link.versionId} (details not available), ${scope}`, 2);
    } else {
      doc.line(`${index + 1}. ${oneLine(reference.title)} (version ${versionNumber(reference, version)}), ${scope}`, 2);
      doc.line(`File "${oneLine(version.originalFilename)}", stored as:`, 5);
      doc.line(objectPath(version.sha256), 7);
    }
    if (link.componentPath) doc.kv('Applies to', link.componentPath, 5);
    if (link.locator.trim()) doc.kv('Where in the document', link.locator, 5);
    if (link.explanation.trim()) doc.kv('Explanation', link.explanation, 5);
  });
}

// ---------------------------------------------------------------------------
// Project map
// ---------------------------------------------------------------------------

export interface ProjectMapInput {
  generatedAt: string;
  projectName: string;
  /** Leaf name of the project folder, e.g. "Packaging Gripper". */
  projectFolder: string;
  state: VaultState;
  /** Branch ID to the leaf name of its folder under `working/`. A missing branch reads "not found". */
  workingLeaves: Record<string, string>;
  /** Revisions whose version file could not be written during this refresh; the Map says so next to them. */
  failedListings?: readonly string[];
}

const MAP_SECTIONS = [
  'Your latest files', 'Version graph', 'Design cases', 'Versions, newest first', 'File history',
  'Reference documents', 'Problems found', 'Get your files back without cAdtree',
];

/** Text of `projects/<P>/_MAP cAdtree.txt`. Pure and deterministic. */
export function buildProjectMap(input: ProjectMapInput): string {
  const { state } = input;
  const revisions = orderedRevisions(state);
  const latest = revisions.at(-1);
  const fileNames = versionFileNames(state);
  const changesById = new Map(revisions.map((revision) => [revision.manifest.revisionId, versionChanges(state, revision)]));
  const byId = new Map(revisions.map((revision) => [revision.manifest.revisionId, revision]));
  const nameOf = (revisionId: string | null | undefined): string => {
    const found = revisionId ? byId.get(revisionId) : undefined;
    return found ? versionName(found) : revisionId ? `${revisionId} (not found)` : '';
  };
  const withCase = (revisionId: string): string => {
    const found = byId.get(revisionId);
    return found ? `${versionName(found)} (${caseTitle(state, found.manifest.branchId)})` : `${revisionId} (not found in the vault)`;
  };
  const branches = [...state.branches].sort(
    (a, b) => Number(b.isMain) - Number(a.isMain) || compare(a.createdAt, b.createdAt) || compare(a.branchId, b.branchId),
  );
  const workingPath = (branchId: string): string => {
    const leaf = input.workingLeaves[branchId] ?? (branchId === MAIN_BRANCH_ID ? 'main' : undefined);
    return leaf ? `working/${leaf}` : 'not found';
  };
  const lifecycleText = (branchId: string): string => {
    const status = caseLifecycle(state, branchId).status;
    return status === 'unavailable' ? 'unknown (cAdtree could not read whether it is hidden)' : status === 'archived' ? 'hidden' : 'active';
  };
  const hiddenCount = branches.filter((branch) => caseLifecycle(state, branch.branchId).status === 'archived').length;
  const trackedFiles = new Set(revisions.flatMap((revision) => revision.manifest.files.map((file) => file.path)));
  const damaged = revisions.filter((revision) => revision.integrityStatus === 'corrupted');
  const problemCount = damaged.length + state.incompleteAttempts.length + (input.failedListings?.length ?? 0);
  const referenceCount = state.references?.library.length ?? 0;

  const doc = new Doc();
  titleBox(doc, `cAdtree PROJECT MAP  |  ${oneLine(input.projectName)}`);
  doc.line();
  doc.para('A plain-text map of this project: where its files are, every saved version and what changed in it, so you can find and recover any file without cAdtree.');
  doc.line();
  field(doc, 'Project', oneLine(input.projectName), 0);
  field(doc, 'Project folder', oneLine(input.projectFolder), 0);
  field(doc, 'Project ID', state.project.projectId, 0);
  field(doc, 'Written', `${shortTime(input.generatedAt)} (cAdtree rewrites it after every save and case change)`, 0);
  field(doc, 'Covers up to', latest ? `${versionName(latest)}, saved ${shortTime(latest.manifest.captureCompletedAt)}` : 'no saved versions yet', 0);
  field(doc, 'Guide format', String(OFFLINE_GUIDE_FORMAT_VERSION), 0);
  doc.line();
  doc.line(READ_ONLY_NOTE);
  doc.line('Paths are relative to this folder. Never change anything inside vault/ or .cadtree/:');
  doc.line('copy files out first.');

  doc.line().line('AT A GLANCE');
  field(doc, 'Versions saved', revisions.length ? `${revisions.length} (newest ${versionName(latest!)})` : 'none yet');
  field(doc, 'Design cases', `${branches.length}${hiddenCount ? ` (${hiddenCount} hidden)` : ''}: ${branches.map((branch) => oneLine(branch.name)).join(', ')}`);
  field(doc, 'Files tracked', String(trackedFiles.size));
  field(doc, 'Reference docs', String(referenceCount));
  field(doc, 'Problems found', problemCount ? `${problemCount}, see section 7` : 'none');
  field(doc, 'No cAdtree?', 'see section 8');
  contents(doc, MAP_SECTIONS);

  // 1. Latest files
  sectionBox(doc, `1. ${MAP_SECTIONS[0]}`);
  doc.line();
  doc.para('Each case keeps its newest files in an ordinary folder, including edits not yet saved as a version. Copy the whole folder and open it in the app you use.', 2);
  doc.line();
  const caseWidth = Math.min(24, Math.max(4, ...branches.map((branch) => widthOf(oneLine(branch.name)))));
  for (const branch of branches) {
    const hidden = caseLifecycle(state, branch.branchId).status === 'archived' ? '   [hidden]' : '';
    doc.line(`${fit(branch.name, caseWidth)}   ${workingPath(branch.branchId)}${hidden}`, 2);
  }

  // 2. Graph
  sectionBox(doc, `2. ${MAP_SECTIONS[1]}`);
  doc.line();
  if (!revisions.length) doc.line('No saved versions yet.', 2);
  else {
    doc.line("Newest at the top. One column per case. * is a saved version; --' is where a case started.", 2).line();
    for (const line of versionGraphLines(state, revisions)) doc.line(line, 2);
  }

  // 3. Cases
  sectionBox(doc, `3. ${MAP_SECTIONS[2]} (${branches.length})`);
  for (const branch of branches) {
    const own = revisions.filter((revision) => revision.manifest.branchId === branch.branchId).map(versionName);
    entryHeading(doc, `${oneLine(branch.name)}${branch.isMain ? ' (the main design)' : ''}`);
    field(doc, 'Working folder', workingPath(branch.branchId));
    field(doc, 'Status', lifecycleText(branch.branchId));
    field(doc, 'Started from', branch.isMain ? 'the start of the project' : branch.startingRevisionId ? withCase(branch.startingRevisionId) : 'the start of the project');
    field(doc, 'Created', shortTime(branch.createdAt));
    if (!branch.isMain) field(doc, 'Why', branch.reason);
    field(doc, 'Versions', own.length ? `${own.join(' > ')}  (${plural(own.length, 'version')})` : 'none saved yet');
    field(doc, 'Case ID', branch.branchId);
  }

  // 4. Versions
  sectionBox(doc, `4. ${MAP_SECTIONS[3]} (${revisions.length})`);
  doc.line();
  if (!revisions.length) doc.line('No saved versions yet.', 2);
  else doc.line(`Every file of a version, with its notes and rebuild steps: ${PROJECT_VERSIONS_FOLDER}/V<number>.txt`, 2);
  for (const revision of [...revisions].reverse()) {
    const manifest = revision.manifest;
    const changes = changesById.get(manifest.revisionId)!;
    entryHeading(doc, `${versionName(revision)}  |  ${caseTitle(state, manifest.branchId)}  |  ${shortTime(manifest.captureCompletedAt)}`);
    field(doc, 'What changed', manifest.summary);
    if (manifest.notes.problem.trim()) field(doc, 'Why', manifest.notes.problem);
    field(doc, 'Came after', manifest.parentRevisionId ? withCase(manifest.parentRevisionId) : 'nothing (first version)');
    field(doc, 'Files changed', changeCounts(changes));
    if (changes.changes?.length && manifest.parentRevisionId) changeList(doc, changes.changes, 2 + LABEL, 'see the version file');
    const file = fileNames.get(manifest.revisionId);
    const fileText =
      revision.integrityStatus === 'corrupted' ? 'none: this version record is damaged (see section 7)'
        : !file ? 'none: its number does not fit a file name'
          : input.failedListings?.includes(manifest.revisionId) ? `${file} (could not be written this time)`
            : file !== versionFilePath(manifest.displayNumber).join('/') ? `${file} (another version has the same number)`
              : file;
    field(doc, 'Version file', fileText);
    field(doc, 'Version ID', manifest.revisionId);
  }

  // 5. File history
  const paths = fileHistoryPaths(state, revisions, changesById);
  sectionBox(doc, `5. ${MAP_SECTIONS[4]} (${plural(paths.size, 'file')})`);
  doc.line();
  if (!paths.size) doc.line(NONE, 2);
  else {
    doc.para('Every file ever saved, and the versions where it was new, changed or removed. Versions on a design case name the case; a renamed file shows as removed and new.', 2);
    doc.line(`The same list as a spreadsheet: ${PROJECT_FILE_HISTORY_FILENAME}`, 2);
    doc.line();
    fileHistoryLines(doc, paths);
  }

  // 6. References
  sectionBox(doc, `6. ${MAP_SECTIONS[5]} (${referenceCount})`);
  doc.line();
  const evidence = state.references;
  if (evidence && !['available', 'legacy'].includes(evidence.status)) {
    doc.line('Reference records could not be read when this file was written.', 2);
  } else if (!evidence?.library.length) {
    doc.line(NONE, 2);
  } else {
    for (const reference of evidence.library) {
      doc.line(`${oneLine(reference.title)}${reference.removed ? ' (removed from the reference list; its files are kept)' : ''}`, 2);
      for (const version of reference.versions) {
        doc.line(`version ${versionNumber(reference, version)}, ${shortDate(version.importedAt)}, "${oneLine(version.originalFilename)}"`, 6);
        doc.line(objectPath(version.sha256), 8);
      }
    }
  }

  // 7. Problems. Damaged or read-only projects are never written, so only these can appear here.
  sectionBox(doc, `7. ${MAP_SECTIONS[6]}`);
  doc.line();
  if (!problemCount) doc.line('None found when this file was written.', 2);
  for (const revision of damaged) doc.line(`${versionName(revision)} (${revision.manifest.revisionId}): its record is damaged, so it has no version file.`, 2);
  for (const id of input.failedListings ?? []) doc.line(`${withCase(id)}: its version file could not be written this time.`, 2);
  for (const attempt of state.incompleteAttempts) {
    doc.line(`Unfinished attempt (an interrupted save or case; nothing in it is a version): ${attempt.path}`, 2);
    doc.kv('Detail', attempt.detail, 6);
  }

  // 8. Recovery
  sectionBox(doc, `8. ${MAP_SECTIONS[7]}`);
  doc.line();
  const steps: string[] = [
    'Latest files: copy a folder listed in section 1.',
    `A saved version: open ${PROJECT_RESTORE_PAGE_FILENAME} (next to this file) in Chrome or Edge and choose "Rebuild a ` +
      'whole version". Without it, follow the steps at the end of that version\'s file (section 4 names it).',
    "One file from an older version: find the version in section 5, open its version file and copy that file's " +
      'object (or drag the object onto the restore page to get it back under its name).',
    `Discarded changes: each Discarded/<date time>/ folder has ${DISCARDED_NOTE_FILENAME}, which explains it.`,
    `Every file change as a spreadsheet: ${PROJECT_FILE_HISTORY_FILENAME} (opens in Excel or a text editor).`,
  ];
  steps.forEach((step, index) => doc.para(step, 2, `${index + 1}. `));
  doc.line();
  doc.line(`The full guide is ${HOME_README_FILENAME} in the cAdtree home folder.`, 2);
  return doc.text();
}

/**
 * VERSION GRAPH: one column per case (Main first), versions newest at the top, ASCII only so it reads in any
 * editor. `*` is a saved version, `|` a case's line, and `--'` where a design case started from a version on
 * another case. The Map is rewritten after every save and case change, so the graph follows by itself.
 */
export function versionGraphLines(state: VaultState, revisions: ReconstructedRevision[], width = WRAP - 2): string[] {
  const rows = [...revisions].reverse();
  const caseOrder = [...state.branches].sort(
    (a, b) => Number(b.isMain) - Number(a.isMain) || compare(a.createdAt, b.createdAt) || compare(a.branchId, b.branchId),
  );
  const laneIds = caseOrder.map((branch) => branch.branchId);
  for (const revision of rows) if (!laneIds.includes(revision.manifest.branchId)) laneIds.push(revision.manifest.branchId);
  const rowOf = new Map(rows.map((revision, index) => [revision.manifest.revisionId, index]));

  const lanes = laneIds.map((branchId) => {
    const branch = state.branches.find((candidate) => candidate.branchId === branchId);
    const own = rows.flatMap((revision, index) => (revision.manifest.branchId === branchId ? [index] : []));
    const start = branch?.startingRevisionId ?? null;
    const forkRow = start !== null ? rowOf.get(start) : undefined;
    const forkFrom = forkRow !== undefined ? laneIds.indexOf(rows[forkRow]!.manifest.branchId) : -1;
    const lifecycle = branch ? caseLifecycle(state, branchId) : undefined;
    const marks = [
      lifecycle?.status === 'archived' ? '[hidden]' : '',
      start !== null && forkRow === undefined ? `[from ${start}, not found]` : '',
      !own.length && forkRow === undefined ? '(no versions yet)' : '',
    ].filter(Boolean);
    return {
      name: [branch ? oneLine(branch.name) : 'Unknown case', ...marks].join(' '),
      own: new Set(own),
      /** Last row (from the top) the line runs down to: the fork, else its oldest version, else none. */
      bottom: forkRow !== undefined && forkFrom >= 0 ? forkRow : own.length ? Math.max(...own) : -1,
      forkRow: forkFrom >= 0 ? forkRow : undefined,
      forkFrom,
    };
  });

  const cell = (lane: number, row: number): string => {
    const info = lanes[lane]!;
    if (info.own.has(row)) return '*';
    if (row === info.forkRow) return "'";
    return row < info.bottom ? '|' : ' ';
  };
  const graphWidth = lanes.length * 3 - 2;
  const render = (cells: string[], links: boolean[]): string =>
    cells.map((char, index) => (index < cells.length - 1 ? char + (links[index] ? '--' : '  ') : char)).join('');

  const out: string[] = [];
  // Staggered labels: each case's name sits above its column, with the lines of the cases before it.
  lanes.forEach((lane, index) => {
    const before = lanes.slice(0, index).map((other) => (other.bottom >= 0 ? '|' : ' '));
    out.push(`${before.map((char) => `${char}  `).join('')}${lane.name}`);
  });
  out.push(render(lanes.map((lane) => (lane.bottom >= 0 ? '|' : ' ')), []).trimEnd());

  rows.forEach((revision, row) => {
    const cells = lanes.map((_, lane) => cell(lane, row));
    const links = lanes.map(() => false);
    lanes.forEach((lane, index) => {
      if (lane.forkRow !== row) return;
      const [from, to] = [Math.min(lane.forkFrom, index), Math.max(lane.forkFrom, index)];
      for (let column = from; column < to; column++) links[column] = true;
      for (let column = from + 1; column < to; column++) {
        if (cells[column] === '|') cells[column] = '+';
        else if (cells[column] === ' ') cells[column] = '-';
      }
    });
    const graph = render(cells, links).padEnd(graphWidth);
    const label = `${versionName(revision)}`;
    const room = width - graphWidth - 3 - widthOf(label) - 3;
    const summary = room >= 12 ? `   ${truncate(revision.manifest.summary, room) || NONE}` : '';
    out.push(`${graph}   ${label}${summary}`.trimEnd());
  });
  return out;
}

/** Every file path ever saved, mapped to the versions where it was new, changed or removed ("V3 changed (Case)"). */
function fileHistoryPaths(
  state: VaultState,
  revisions: ReconstructedRevision[],
  changesById: Map<string, VersionChanges>,
): Map<string, string[]> {
  const history = new Map<string, string[]>();
  for (const revision of revisions) {
    if (revision.integrityStatus === 'corrupted') continue;
    const changes = changesById.get(revision.manifest.revisionId)!;
    const where = revision.manifest.branchId === MAIN_BRANCH_ID ? '' : ` (${caseTitle(state, revision.manifest.branchId)})`;
    const list = changes.changes ?? revision.manifest.files.map((file) => ({ path: file.path, kind: 'saved' as const }));
    for (const change of list) {
      const entry = history.get(change.path) ?? [];
      entry.push(`${versionName(revision)} ${change.kind}${where}`);
      history.set(change.path, entry);
    }
  }
  return new Map([...history.entries()].sort(([a], [b]) => compare(a, b)));
}

/** FILE HISTORY lines: the path in a column, then its versions, wrapped under that column. */
function fileHistoryLines(doc: Doc, history: Map<string, string[]>): void {
  const paths = [...history.keys()];
  const column = Math.min(40, Math.max(...paths.map(widthOf))) + 3;
  for (const path of paths) {
    const fitsColumn = widthOf(path) + 3 <= column;
    if (!fitsColumn) doc.line(path, 2);
    let current = fitsColumn ? path.padEnd(column) : ' '.repeat(column);
    history.get(path)!.forEach((event, index) => {
      if (index > 0 && 2 + widthOf(current) + 2 + widthOf(event) > WRAP) {
        doc.line(`${current},`, 2);
        current = ' '.repeat(column) + event;
      } else {
        current += index > 0 ? `, ${event}` : event;
      }
    });
    doc.line(current, 2);
  }
}

// ---------------------------------------------------------------------------
// File history (CSV sidecar)
// ---------------------------------------------------------------------------

export interface FileHistoryCsvInput {
  state: VaultState;
}

/** One CSV cell: quoted, quotes doubled; text a spreadsheet would run as a formula gets a leading '. */
function csvCell(value: string | number, text = true): string {
  let out = typeof value === 'number' ? String(value) : oneLine(value);
  if (text && /^[=+\-@]/.test(out)) out = `'${out}`;
  return `"${out.replace(/"/g, '""')}"`;
}

export const FILE_HISTORY_COLUMNS = [
  'path', 'change', 'version', 'case', 'saved_utc', 'after_version', 'size_bytes', 'sha256', 'object_file', 'version_file', 'summary', 'version_id',
] as const;

/**
 * Text of `_FILE HISTORY cAdtree.csv`: one row for each file that was new, changed or removed in a version,
 * ordered by path, then by when the version was saved. UTF-8 with a BOM (so Excel reads accented names), CRLF.
 * Pure and deterministic, with no time of its own, so it changes only when a version is saved.
 */
export function buildFileHistoryCsv(input: FileHistoryCsvInput): string {
  const { state } = input;
  const revisions = orderedRevisions(state);
  const fileNames = versionFileNames(state);
  const byId = new Map(revisions.map((revision) => [revision.manifest.revisionId, revision]));
  const rows: { path: string; order: number; cells: string[] }[] = [];
  revisions.forEach((revision, order) => {
    if (revision.integrityStatus === 'corrupted') return;
    const manifest = revision.manifest;
    const changes = versionChanges(state, revision).changes;
    const list: { path: string; kind: string; file: FileEntry }[] =
      changes ?? manifest.files.map((file) => ({ path: file.path, kind: 'saved (earlier version not found)', file }));
    const parent = manifest.parentRevisionId ? byId.get(manifest.parentRevisionId) : undefined;
    for (const change of list) {
      const removed = change.kind === 'removed';
      rows.push({
        path: change.path,
        order,
        cells: [
          csvCell(change.path),
          csvCell(change.kind),
          csvCell(versionName(revision)),
          csvCell(caseTitle(state, manifest.branchId)),
          csvCell(manifest.captureCompletedAt),
          csvCell(parent ? versionName(parent) : manifest.parentRevisionId ?? ''),
          removed ? '""' : csvCell(change.file.size, false),
          removed ? '""' : csvCell(change.file.sha256),
          removed ? '""' : csvCell(objectPath(change.file.sha256)),
          csvCell(fileNames.get(manifest.revisionId) ?? ''),
          csvCell(manifest.summary),
          csvCell(manifest.revisionId),
        ],
      });
    }
  });
  rows.sort((a, b) => compare(a.path, b.path) || a.order - b.order);
  const lines = [FILE_HISTORY_COLUMNS.map((name) => csvCell(name)).join(','), ...rows.map((row) => row.cells.join(','))];
  return `\uFEFF${lines.join(EOL)}${EOL}`;
}

// ---------------------------------------------------------------------------
// Home Readme
// ---------------------------------------------------------------------------

export interface HomeReadmeInput {
  /** The home's name from its identity record (fixed when the home is created). */
  homeName: string;
}

/** One line of the folder-layout diagram: the path, then its one-line explanation in a fixed column. */
const treeLine = (path: string, what: string): string => `${path.padEnd(42)}${what}`;

/** A numbered step; `lines` are literal lines (such as commands) printed under it. */
type Step = string | { text: string; lines: string[] };

const steps = (doc: Doc, title: string, items: Step[]): void => {
  doc.line().line(title).line('-'.repeat(title.length));
  items.forEach((item, index) => {
    const step = typeof item === 'string' ? { text: item, lines: [] } : item;
    doc.para(step.text, 0, `${index + 1}. `);
    for (const line of step.lines) doc.line(line, 3);
  });
};

/**
 * Text of `_README cAdtree.txt` at the home root. Pure and deterministic. It has no Generated line: it depends
 * only on the home's name and the guide format version, so cAdtree rewrites it only when it is missing or the
 * format text changes. Written for an engineer who has never seen cAdtree and has no internet.
 */
export function buildHomeReadme(input: HomeReadmeInput): string {
  const doc = header('home Readme');

  doc.heading('1. What cAdtree is');
  doc.para(
    'cAdtree is a local-first tool for keeping the history of CAD work. It saves complete, recoverable copies of a ' +
      'project (called versions) together with the notes about what changed and why, and it lets you try ' +
      'design alternatives (called design cases) without disturbing your main design. It runs in a web browser, so ' +
      'nothing has to be installed, and your files stay on your own disk, in the folders described in this file. It ' +
      'is not tied to one CAD program because it stores your files exactly as they are: it does not open or ' +
      'interpret them.',
  );
  doc.line().para(
    `This folder is the cAdtree home "${oneLine(input.homeName)}". It holds everything cAdtree knows about your ` +
      'projects. You do not need cAdtree, an account or an internet connection to read this file or to get your files back.',
  );

  doc.heading('2. If cAdtree is unavailable');
  doc.para(
    'Your files are safe. Everything is stored as ordinary files and folders on this disk, in the layout described ' +
      'in section 3. If cAdtree cannot be opened (no internet, the website is down, or cAdtree itself is gone), you ' +
      'can still do all of this with only a file browser (File Explorer or Finder) and a text editor:',
  );
  doc.para('copy your latest files (section 4);', 4, '- ');
  doc.para('rebuild any older version, or get single files back, with the restore page or by hand (section 5);', 4, '- ');
  doc.para('read the notes and find the reference documents (section 6).', 4, '- ');
  doc.line().para(
    'Before you try anything, copy this whole home folder to a safe place, so that every step below works on a copy. ' +
      'Read section 7 first: it lists what must never be changed.',
  );

  doc.heading('3. Folder layout of a cAdtree home');
  doc.para('Open _INDEX cAdtree.txt (next to this file) to find your workspaces and projects and their folders.');
  doc.line();
  const tree: [string, string][] = [
    ['<home>/', 'this folder, a cAdtree home'],
    ['  _README cAdtree.txt', 'this file'],
    ['  _INDEX cAdtree.txt', 'your workspaces and projects, and where they are'],
    ['  .cadtree-home.json', "the home's identity record (leave alone)"],
    ['  .cadtree-home/workspaces/', 'records of the workspaces in this home (leave alone)'],
    ['  <Workspace>/', 'one workspace, for example a client or a CAD tool'],
    ['    .cadtree-workspace.json', "the workspace's identity record (leave alone)"],
    ['    projects/', ''],
    ['      <Project>/', 'one project'],
    ['        _MAP cAdtree.txt', "the project's Map: version graph, file history"],
    ['        _VERSIONS cAdtree/V3.txt', 'one version in full: changes, notes, every file'],
    ['        _FILE HISTORY cAdtree.csv', 'every file change, for a spreadsheet'],
    ['        _RESTORE cAdtree.html', 'restores files or a version (use Chrome or Edge)'],
    ['        working/', ''],
    ['          main/', "Main's latest files: ordinary CAD folders and files"],
    ['          <Design case>/', "one design case's latest files, apart from Main"],
    ['        vault/', 'the saved history (never change anything in here)'],
    ['          objects/<xx>/<sha256>.bin', 'every saved file, stored under its SHA-256 checksum'],
    ['          revisions/<id>.manifest.json', 'one version as a record'],
    ['        .cadtree/', 'records tying the project and its cases to folders'],
  ];
  for (const [path, what] of tree) doc.line(treeLine(path, what), 2);
  doc.line().para(
    'Folder names are the readable names chosen in cAdtree. cAdtree identifies workspaces and projects by IDs stored ' +
      'in their records, not by their folder names. Each project also has its own short guide: the Map (_MAP ' +
      'cAdtree.txt) draws a graph of its cases and versions, lists every version, the versions where each file ' +
      'changed and its references, and ' +
      'repeats how to recover without cAdtree. Each version has its own file in _VERSIONS cAdtree, named by its number. ' +
      'The restore page (_RESTORE cAdtree.html) does the recovery for you in a web browser.',
  );

  doc.heading('4. Get your latest files');
  steps(doc, 'Copy the working folders', [
    "Find the project's folder in _INDEX cAdtree.txt and open it.",
    "Copy the folder working/main (Main's latest files) to a safe place outside this home. A design case has its " +
      'own folder under working/ with its own latest files: copy the ones you need as well.',
    'Open the copy in your CAD program. These are normal CAD files and folders.',
  ]);
  doc.line().para(
    'The working folders hold the files as you last left them, including edits that were not yet saved as a ' +
      'version. Copy the whole folder, not single files: assemblies and drawings find their parts by name and ' +
      'relative path. To get the exact state of a saved version instead, or if the working folders are damaged or ' +
      'gone, use the restore page described in section 5.',
  );

  doc.heading('5. Get an older version, or single files back');
  doc.para(
    'The easiest way is the restore page. Open the project folder and double-click _RESTORE cAdtree.html: it opens in ' +
      'your web browser, needs no internet and installs nothing. It has two parts. "Rebuild a whole version" (Google ' +
      "Chrome or Microsoft Edge on a computer) asks for the project's vault folder, lists the saved versions, asks for " +
      'a new empty folder outside the vault and rebuilds every folder and file under its original name, checking every ' +
      'checksum. "Restore single files" works in any modern browser: drag a file from vault/objects onto the page and it ' +
      'saves a copy under its original name. A web page cannot open a folder from a typed path, so choose or drag the ' +
      'folder or file instead. If the page disagrees with the vault, the vault is correct.',
  );
  steps(doc, 'Rebuild a version by hand (if the restore page is not available)', [
    'On Windows, turn on View → Show → File name extensions in File Explorer first; the renamed copy must not end in .bin.',
    "Open the project's Map, _MAP cAdtree.txt. In section 4, Versions, find the version by its number, date and " +
      'summary (or, in section 5, File history, the version where the file you need changed). ' +
      "Version numbers count across the whole project and all of its design cases, so one case's versions can skip numbers. Each " +
      'version names its case (Main or a design case).',
    'Open that version\'s file: _VERSIONS cAdtree/V<number>.txt in the project folder. In section 4, Every folder and file, it lists ' +
      'every folder (ending in /) and every file of the version with its size and the object file that holds its ' +
      'bytes (vault/objects/<first two characters of the checksum>/<checksum>.bin). The object file\'s name is the ' +
      'SHA-256 checksum of the file.',
    'Make a new, empty folder outside the vault. Create every folder in the list, including empty ones. For each ' +
      'file, copy its object file into the right folder and rename the copy to the file name in the list. Work on ' +
      'copies only: never rename or move anything inside the vault.',
    'Rebuild the whole folder tree of the version, not single files: assemblies and drawings find their parts by ' +
      'name and relative path.',
    {
      text: 'Check each file: the result must be identical to its object file\'s name without .bin:',
      lines: ['Windows:  certutil -hashfile "<file>" SHA256', 'Mac:      shasum -a 256 "<file>"'],
    },
    'If a result differs, do not use that file. A matching checksum shows that the file ' +
      'holds exactly the bytes that were saved. It does not show that the design is correct, or that your CAD ' +
      'program will find every reference: open the assembly and check it.',
  ]);
  doc.line().para(
    'If a version file is missing, the same information is in vault/revisions/<version ID>.manifest.json (see ' +
      'section 9; the version ID is at the top of the version file and in _FILE HISTORY cAdtree.csv). ' +
      'Only a version that also has vault/completed/<version ID>.done.json is complete.',
  );

  doc.heading('6. Notes and references');
  doc.para(
    "Notes: each version's file shows its summary and notes in section 1, What changed and why (Description, Why, " +
      'What you noticed), and the note on each file in section 2, Changed files. The Map shows every version\'s ' +
      'summary and Why in its section 4.',
  );
  doc.line().para(
    "Reference documents: the Map's REFERENCES section lists every reference document with its original file name " +
      'and the object file that holds it. Each version\'s file has a section Reference documents ' +
      'with the explanation that was written for it. Reference files are stored under their checksum like every ' +
      'other saved file, so drag the object file onto the restore page, or copy it and rename the copy to its recorded ' +
      'original file name (with Windows file name extensions turned on). A checksum ' +
      'shows that a reference file is the one that was saved; it does not show that what the document says is right.',
  );

  doc.heading('7. Rules');
  doc.para(
    'Never edit, move, rename or delete anything inside a vault folder or a .cadtree folder (or .cadtree-home). Copy ' +
      'out first and work on the copy.',
    0,
    '- ',
  );
  doc.para(
    'The guide files (_README, _INDEX, _MAP, _RESTORE, _FILE HISTORY and the files in _VERSIONS) are generated by ' +
      'cAdtree. If one disagrees with ' +
      'the records in the vault, the vault is correct. Edits you make to a guide file are overwritten.',
    0,
    '- ',
  );
  doc.para(
    'Deleting guide files is harmless: cAdtree writes them again the next time it updates this home or project. ' +
      'cAdtree never uses them to make decisions.',
    0,
    '- ',
  );
  doc.para(
    'The date at the top of a guide file shows when it was written. A guide file can be out of date if cAdtree could ' +
      'not write it, for example when the disk was full.',
    0,
    '- ',
  );

  doc.heading('8. Short tutorials (when cAdtree is available)');
  doc.para(
    'Open cAdtree in Google Chrome or Microsoft Edge and open your cAdtree home, then the workspace and the project. ' +
      'Button names are shown as they appear on screen.',
  );
  steps(doc, 'Save a version', [
    'Close your CAD documents, then choose Changes on the left. cAdtree checks your files when you come back to its tab or window and lists what changed.',
    'Check the changed files. Enter What changed (required, one line). Optionally open More detail ' +
      '(Why and What you noticed) or choose + Attach reference files.',
    'Choose Save version. The new version appears in History.',
  ]);
  steps(doc, 'Create a design case', [
    'Choose History and select the saved version to start from.',
    'Choose Create design case from this version.',
    'Enter a Case name and, if you like, a Why (the reason for the case), then choose Create design case.',
    'cAdtree makes a new folder for the case under working/ with every file of that version. Open that folder in ' +
      'your CAD program. To work on the case, select it under the project in the Explorer.',
  ]);
  steps(doc, 'Bring an older version back onto a case (Bring back)', [
    'Select the case in the Explorer so that it is the active case. If it has unsaved changes, save them first: ' +
      'the dialog offers Save my changes first.',
    "In History, select an earlier version from that case's history (for a design case this includes the Main versions " +
      'before the case started) and choose Bring back onto <case>… (for example ' +
      '"Bring back onto Main…").',
    'The dialog lists every file that will change (for example "12 files will change"). Add a Why if you like ' +
      '(optional), close the files in your CAD program, and choose Bring back.',
    'cAdtree changes the working files and saves the result as a new version by itself, for example "Saved as ' +
      'V6. To undo, bring back V5." History shows the version as brought back.',
  ]);
  steps(doc, 'Copy files from a design case', [
    'Select the case that should receive the files (for example Main) in the Explorer, so it is the active case.',
    'In History, select a version of the design case and choose Copy files from <case>….',
    'The files the case changed are listed and ticked; untick any you do not want. For a file changed on both sides, ' +
      'choose Keep mine or Take theirs (there is no default). Add a Why if you like (optional).',
    'Close the files in your CAD program and choose Copy files. cAdtree copies them and saves the result as a new ' +
      'version by itself. The design case is not deleted.',
    "If the save itself fails, your working files are fine: choose Save now to save them with the normal Save.",
  ]);
  steps(doc, 'Export a copy', [
    'In History, select the version you want to look at or share.',
    'Choose Export a copy, then Complete project or Selected files.',
    'Choose Choose folder… and pick the folder that will hold the copy. Leave Include references ticked to also copy ' +
      'the version\'s reference attachments.',
    'Choose Export a copy. cAdtree writes a verified copy of the saved files into a new folder named ' +
      '<Project> - <Case> - V<number>; reference attachments go into a References folder inside it. Nothing in your ' +
      'project changes.',
  ]);
  steps(doc, 'Hide a design case', [
    'Choose History. The Design cases panel lists each case.',
    'Choose Hide case next to the case. Main cannot be hidden. If you are working on that case, cAdtree switches you ' +
      'to Main. If the case has unsaved changes, cAdtree tells you how many; they stay in its folder.',
    'Choose Hide case to confirm. The working folder and all saved history stay in place. To use the case again, ' +
      'turn on Show hidden cases and choose Unhide.',
  ]);

  doc.heading('9. Storage format reference (for anyone writing a recovery tool)');
  doc.para(
    'All records are UTF-8 JSON files. Paths are relative to the folder named in each heading. Fields that are not ' +
      'listed can be ignored. Most records carry a checksum field (payloadSha256, checksum or similar): a tool that ' +
      'only reads can ignore it, but must never write to these records.',
  );
  doc.line().para(
    'IDs of versions, design cases (every case except Main), references and reference versions look like ' +
      'YYYYMMDD-HHMMSS-xxxxxx: the UTC time, then six random lowercase letters or digits. Never infer order from an ID: ' +
      'the order of versions comes from parentRevisionId links and the recorded times. Main is always branch-main. ' +
      'Home, workspace, registration, project and component IDs are UUIDs with a prefix (home-, workspace-, ' +
      'registration-, proj-, component-). Apply operations are named YYYYMMDD-HHMMSS.',
  );

  const record = (path: string, intro: string, fields: string[] = []): void => {
    doc.line().line(path);
    doc.para(intro, 4);
    for (const field of fields) doc.para(field, 8, '- ');
  };

  doc.heading('Home folder', '-');
  record('.cadtree-home.json', 'The home.', ['homeId, name, createdAt']);
  record(
    '.cadtree-home/workspaces/<registrationId>.json',
    'One workspace registered in this home. It counts only when <registrationId>.ready.json exists next to it.',
    [
      'registrationId, workspaceId, homeId, name, createdAt',
      'directory: the workspace folder, directly inside the home',
      'operation: "create", or "adoption" for a workspace brought in from elsewhere',
      '.ready.json: registrationId and recordSha256 (the SHA-256 of the registration file)',
    ],
  );

  doc.heading('Workspace folder (<Workspace>/)', '-');
  record('.cadtree-workspace.json', 'The workspace.', ['workspaceId, name, createdAt']);
  record('projects/<Project>/.cadtree/project.json', 'The project and where it lives.', [
    'projectId, workspaceId, name, createdAt',
    'containerPath and vaultPath: informational; the folders are found by the IDs inside the records',
    'origin: "create", "import" or "adoption"',
    'ready.json (same folder): marks the project as published',
  ]);
  record('projects/<Project>/_FILE HISTORY cAdtree.csv', 'Derived (like the other guide files): one row per file that was new, changed or removed in a version.', [
    'UTF-8 with a byte order mark, comma-separated, every cell in double quotes; rows ordered by path, then by save time',
    'columns: path, change (new, changed or removed), version, case, saved_utc, after_version, size_bytes, sha256, ' +
      'object_file, version_file, summary, version_id; size_bytes, sha256 and object_file are empty for a removed file',
    "a text cell that starts with =, +, - or @ has a ' in front, so a spreadsheet program shows it instead of running it",
  ]);
  record('projects/<Project>/.cadtree/branches/<branchId>.json', 'Where one case keeps its working files.', [
    'branchId, projectId, workspaceId, createdAt',
    'workingPath: only its last part, the folder name under working/, is used',
  ]);

  doc.heading('Vault folder (projects/<Project>/vault/)', '-');
  record('project.json', 'The project.', ['projectId, name, createdAt']);
  record(
    'branches/branch-main.json and branches/<branchId>.branch.json',
    'One case: Main, or a design case. A design case counts only when <branchId>.ready.json exists too; Main has no marker.',
    [
      'branchId, projectId, name, reason, createdAt, isMain',
      'older design cases may instead be stored as <branchId>.json with no ready marker, like Main',
      'startingRevisionId: the version a design case started from (null for Main)',
      '.ready.json: branchId, projectId and recordSha256 (the SHA-256 of the case record)',
    ],
  );
  record('revisions/<revisionId>.manifest.json', 'One saved version.', [
    'revisionId, projectId, branchId, displayNumber (the project-wide version number)',
    'parentRevisionId: the version it follows (null for the first one); this link, not the ID, gives the order',
    'captureStartedAt, captureCompletedAt, summary',
    'notes: problem, modification, observations',
    'fileNotes: a list of path, problem, modification, observations',
    "directories: every folder of the version, relative to the version's top folder (this includes empty folders)",
    'files: a list of path, size, sha256, lastModified; the bytes are in objects/<first two characters of sha256>/<sha256>.bin',
  ]);
  record('completed/<revisionId>.done.json', 'Proof that the version was saved completely.', [
    'revisionId, branchId, displayNumber, projectId, completedAt, manifestSha256',
    'A version counts only when this file exists; a manifest without one is an unfinished save and must be ignored.',
  ]);
  record('objects/<xx>/<sha256>.bin', 'The exact bytes of one saved file or reference document.', [
    'xx is the first two hexadecimal characters of the SHA-256 of the bytes, which is also the file name',
    'content-addressed: one object serves every version and reference that has the same bytes',
  ]);
  record('references/catalogs/<catalogId>.json', 'The reference documents known at some point.', [
    'A catalog counts only once its publication marker exists: a folder named <catalogId>.<code>.done in ' +
      'references/completed/ (the code is a short form of the catalog file\'s checksum).',
    'catalogId, parent: {catalogId, sha256} of the previous catalog, or null for the first catalog',
    'The current catalog is the last one in the chain of parents (no other catalog names it as its parent).',
    'references: a list of referenceId, title, description, tags, removed, projectVersionId and versions',
    'each version: versionId, originalFilename, fileType, size, sha256 (its object), importedAt',
  ]);
  record('references/contexts/<revisionId>.json', 'Which references applied to one version, and why.', [
    'revisionId, branchId, catalogId and catalogSha256 (the catalog in force for it; null when there is none)',
    'links: a list of referenceId, versionId, origin ("project" for a project-wide reference, "revision" for one ' +
      'added for this version), locator, explanation, componentPath',
  ]);
  record('case-lifecycle/<branchId>.<sequence>.json', 'The history of a design case being hidden or unhidden.', [
    'branchId, sequence (1, 2, ...; the file name carries it as six digits: <branchId>.000001.json), status ("active", ' +
      'or "archived", which means hidden), changedAt, previousSha256, unsavedAtHide (hide records: how many unsaved ' +
      'changes stayed in the case\'s folder)',
    'The record with the highest sequence is current. A case without records are active.',
  ]);
  record('applications/<branchId>/<operationId>/', 'Bring back, Copy files, Discard or Get this version.', [
    'plan.json: the file actions, choices and checksums. events/<number>.json: what happened, in order.',
    'In schema 2, find each replacement in objects/ by its SHA-256. Count changed actions from zero, skipping keep.',
    'For an earlier file, beforeObjects at that number means true for objects/ or false for before/<number>.bin.',
    'Older plans used before/ and source/ copies. Finished changes may omit copies already in saved versions.',
    'Keep unexpected/ files found during recovery. They may be the only copies.',
  ]);
  record('components/ and references/enrollment/', 'Bookkeeping about file identity across renames and about the reference library.', [
    'components/revisions/<revisionId>.json: files, a list of path and componentId (a stable ID for each file)',
    'A recovery tool can ignore these, cache/index.json (a convenience summary) and staging/ (unfinished work).',
  ]);
  return doc.text();
}

// ---------------------------------------------------------------------------
// Home Index
// ---------------------------------------------------------------------------

export interface HomeIndexInput {
  generatedAt: string;
  /** The home's name from its identity record. */
  homeName: string;
  /** Workspaces as `openHome` reports them. */
  workspaces: HomeWorkspaceEntry[];
}

const byNameThenFolder = (a: { name: string; folder: string }, b: { name: string; folder: string }): number =>
  compare(a.name.toLowerCase(), b.name.toLowerCase()) || compare(a.name, b.name) || compare(a.folder, b.folder);

/**
 * Text of `_INDEX cAdtree.txt` at the home root. Pure and deterministic. Lists workspaces and projects only (no
 * revisions), so it changes only when a workspace or project is added or changes state.
 */
export function buildHomeIndex(input: HomeIndexInput): string {
  const doc = header('home index', `Generated: ${input.generatedAt}`);
  doc.line();
  doc.kv('Home', input.homeName);
  doc.line('Paths in this file are relative to the home folder (the folder that contains this file).');
  doc.line('How to recover files without cAdtree: see "_README cAdtree.txt" in this folder.');

  const workspaces = input.workspaces
    .map((entry) => ({ entry, name: oneLine(entry.name), folder: entry.directory ?? '' }))
    .sort((a, b) => byNameThenFolder(a, b) || compare(a.entry.key, b.entry.key));
  doc.section(`WORKSPACES (${workspaces.length})`);
  if (!workspaces.length) doc.line('No workspaces yet.', 4);
  for (const { entry, name, folder } of workspaces) {
    doc.line();
    doc.line(name, 4);
    doc.kv('Folder', entry.directory ?? 'not found', 8);
    if (entry.workspaceId) doc.kv('Workspace ID', entry.workspaceId, 8);
    if (entry.recordedDirectory && entry.recordedDirectory !== entry.directory) {
      doc.kv('Registered as', `${entry.recordedDirectory} (the folder was renamed or moved)`, 8);
    }
    if (entry.status !== 'ready') {
      doc.kv('Status', entry.status, 8);
      for (const issue of entry.issues) doc.line(issue, 12);
    }
    const state = entry.workspace;
    if (!state) {
      doc.kv('Projects', 'not listed (this workspace could not be opened)', 8);
      continue;
    }
    const projects = state.projects
      .map((project) => ({
        project,
        name: oneLine(project.name),
        folder: `${folder}/projects/${project.containerPath.split('/').pop() ?? ''}`,
      }))
      .sort((a, b) => byNameThenFolder(a, b) || compare(a.project.containerPath, b.project.containerPath));
    doc.kv('Projects', projects.length ? String(projects.length) : 'none', 8);
    for (const { project, name: projectName, folder: projectFolder } of projects) {
      doc.line(projectName, 12);
      doc.kv('Folder', projectFolder, 16);
      doc.kv('Map', `${projectFolder}/${PROJECT_MAP_FILENAME}`, 16);
      if (project.projectId) doc.kv('Project ID', project.projectId, 16);
      if (project.status !== 'ready') {
        doc.kv('Status', `${project.status} (the Map may be missing or out of date)`, 16);
        for (const issue of project.issues) doc.line(issue, 20);
      }
    }
  }
  return doc.text();
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

export interface GuideRefreshResult {
  status: 'written' | 'partial' | 'skipped';
  /** Why nothing was written (status 'skipped' only). */
  reason?: string;
  /** Set (status 'skipped') when the refresh was cut short by an error, not by a normal reason such as a read-only project. */
  error?: string;
  /** Paths relative to the folder that was refreshed (the project folder, or the home folder) that were written and read back correctly. */
  written: string[];
  failed: { path: string; error: string }[];
}

export interface GuideRefreshOptions {
  /** Test seam for the Map's Generated time. */
  now?: () => Date;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function skip(containerPath: string, reason: string): GuideRefreshResult {
  console.warn(`cAdtree offline guide: skipped ${containerPath}: ${reason}`);
  return { status: 'skipped', reason, written: [], failed: [] };
}

/**
 * Why a project must not be written to, or undefined when it may be. This is the app's own rule: the workspace
 * scan decides (openWorkspace marks copies that share a project ID, and only those that open cleanly, as
 * 'duplicate'), and only a 'ready' project with no issues is writable.
 */
async function unwritableReason(root: FileSystemDirectoryAdapter, containerPath: string): Promise<string | undefined> {
  const entry = (await openWorkspace(root)).projects.find((candidate) => candidate.containerPath === containerPath);
  if (!entry) return 'The project folder was not found in the workspace.';
  if (entry.status !== 'ready') return `The project is read-only (${entry.status}). ${entry.issues.join(' ')}`.trim();
  return undefined;
}

/** The file's text exactly as stored: a leading BOM is kept (readFileText drops it), so the CSV's BOM is checked too. */
async function readExact(dir: FileSystemDirectoryAdapter, path: string[]): Promise<string> {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await dir.readFileBytes(path));
}

async function writeChecked(dir: FileSystemDirectoryAdapter, path: string[], text: string): Promise<void> {
  await dir.writeFileText(path, text);
  if ((await readExact(dir, path)) !== text) throw new Error('Read-back did not match what was written.');
}

/**
 * Brings a project's Map and revision listings up to date. Call it after an operation has finished and released
 * its locks (it takes the project writer lock itself). Never throws: problems are returned and logged with
 * console.warn. Skips projects that are read-only, duplicated or damaged. Version files and the file history are
 * written only when missing or different, so a correct one is never rewritten; the Map is rewritten every time.
 */
export async function refreshProjectGuide(
  workspaceRoot: FileSystemDirectoryAdapter,
  containerPath: string,
  options: GuideRefreshOptions = {},
): Promise<GuideRefreshResult> {
  try {
    if ((await workspaceRoot.queryPermission('readwrite')) !== 'granted') return skip(containerPath, 'The workspace is not writable.');
    const blocked = await unwritableReason(workspaceRoot, containerPath);
    if (blocked) return skip(containerPath, blocked);
    const lockedId = (await resolveManagedProject(workspaceRoot, containerPath)).record.projectId;
    return await withProjectWriterLock(lockedId, async () => {
      // Read again under the lock: an operation that held it may have changed the project meanwhile.
      const project = await resolveManagedProject(workspaceRoot, containerPath);
      if (project.record.projectId !== lockedId) return skip(containerPath, 'The folder now holds a different project.');
      if (!project.ready || project.issues.length) {
        return skip(containerPath, `The project is read-only. ${project.issues.join(' ') || 'It is not published.'}`.trim());
      }
      return writeGuide(workspaceRoot, containerPath, project, (options.now?.() ?? new Date()).toISOString());
    }, { leaveWarning: false }); // Derived files: the next change writes them again.
  } catch (error) {
    const reason = errorText(error);
    console.warn(`cAdtree offline guide: could not refresh ${containerPath}: ${reason}`);
    return { status: 'skipped', reason: `The project could not be read: ${reason}`, error: reason, written: [], failed: [] };
  }
}

async function writeGuide(
  root: FileSystemDirectoryAdapter,
  containerPath: string,
  project: ManagedProject,
  generatedAt: string,
): Promise<GuideRefreshResult> {
  const result: GuideRefreshResult = { status: 'written', written: [], failed: [] };
  const failedListings: string[] = [];
  const record = (path: string, error: unknown) => {
    result.failed.push({ path, error: errorText(error) });
    console.warn(`cAdtree offline guide: could not write ${path} in ${containerPath}: ${errorText(error)}`);
  };
  try {
    const state = project.vaultState;
    const container = await root.getDirectory(containerPath.split('/'), { create: false });
    const fileNames = versionFileNames(state);
    for (const revision of orderedRevisions(state)) {
      const shown = fileNames.get(revision.manifest.revisionId);
      if (!shown) continue; // A damaged record can't be described truthfully; the Map says why there is no file.
      const path = shown.split('/');
      try {
        const text = buildRevisionListing({ projectName: project.record.name, state, revision });
        if ((await readIfPresent(container, path)) === text) continue;
        await writeChecked(container, path, text);
        result.written.push(shown);
      } catch (error) {
        failedListings.push(revision.manifest.revisionId);
        record(shown, error);
      }
    }
    // The file history has no time of its own, so it is rewritten only when a version changed it.
    const historyPath = fileHistoryPath();
    try {
      const csv = buildFileHistoryCsv({ state });
      if ((await readIfPresent(container, historyPath)) !== csv) {
        await writeChecked(container, historyPath, csv);
        result.written.push(historyPath.join('/'));
      }
    } catch (error) {
      record(historyPath.join('/'), error);
    }
    const mapPath = projectMapPath();
    try {
      const leaves = Object.fromEntries(
        Object.entries(project.workingPaths).map(([branchId, path]) => [branchId, path.split('/').pop() ?? '']),
      );
      const text = buildProjectMap({
        generatedAt,
        projectName: project.record.name,
        projectFolder: containerPath.split('/').pop() ?? containerPath,
        state,
        workingLeaves: leaves,
        failedListings,
      });
      await writeChecked(container, mapPath, text);
      result.written.push(mapPath.join('/'));
    } catch (error) {
      record(mapPath.join('/'), error);
    }
    // The restore page sits next to the Map. Like the Index it is rewritten only when it differs apart from its generated time.
    const restorePath = restorePagePath();
    try {
      const html = buildRestorePage({ generatedAt, projectName: project.record.name, state });
      const current = await readIfPresent(container, restorePath);
      if (current === undefined || restorePageWithoutGenerated(current) !== restorePageWithoutGenerated(html)) {
        await writeChecked(container, restorePath, html);
        result.written.push(restorePath.join('/'));
      }
    } catch (error) {
      record(restorePath.join('/'), error);
    }
  } catch (error) {
    record('(offline guide)', error);
  }
  if (result.failed.length) result.status = 'partial';
  return result;
}

// ---------------------------------------------------------------------------
// Home writer
// ---------------------------------------------------------------------------

/** The Index is compared without its Generated line, so an unchanged Index is never rewritten just for a new time. */
const withoutGenerated = (text: string): string => text.replace(/^Generated: .*$/m, '');

async function readIfPresent(dir: FileSystemDirectoryAdapter, path: string[]): Promise<string | undefined> {
  try {
    return (await dir.hasFile(path)) ? await readExact(dir, path) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Brings the home's Readme and Index up to date. Call it after an operation has finished and released its locks
 * (it takes the home writer lock itself). Never throws: problems are returned and logged with console.warn.
 * Skips (no writes) when the home can't be written or opened, or its identity is invalid. Writes only at the home
 * root, and only when needed: the Readme when it is missing or different, the Index when it is missing or
 * different apart from its Generated line.
 */
export async function refreshHomeGuide(
  homeRoot: FileSystemDirectoryAdapter,
  options: GuideRefreshOptions = {},
): Promise<GuideRefreshResult> {
  try {
    if ((await homeRoot.queryPermission('readwrite')) !== 'granted') return skip('home', 'The home is not writable.');
    // Only the ID is needed to take the lock; openHome below validates the whole identity record under it.
    const homeId: unknown = JSON.parse(await homeRoot.readFileText(['.cadtree-home.json']))?.homeId;
    if (typeof homeId !== 'string' || !homeId.trim()) return skip('home', 'The home identity is not valid.');
    return await withProjectWriterLock(`home:${homeId}`, async () => {
      const home = await openHome(homeRoot);
      if (home.identity.homeId !== homeId) return skip('home', 'The home identity changed while waiting.');
      return writeHomeGuide(homeRoot, home.identity.name, home.workspaces, (options.now?.() ?? new Date()).toISOString());
    }, { leaveWarning: false });
  } catch (error) {
    const reason = errorText(error);
    console.warn(`cAdtree offline guide: could not refresh the home guide: ${reason}`);
    return { status: 'skipped', reason: `The home could not be read: ${reason}`, error: reason, written: [], failed: [] };
  }
}

async function writeHomeGuide(
  root: FileSystemDirectoryAdapter,
  homeName: string,
  workspaces: HomeWorkspaceEntry[],
  generatedAt: string,
): Promise<GuideRefreshResult> {
  const result: GuideRefreshResult = { status: 'written', written: [], failed: [] };
  const files: { path: string[]; text: string; same: (current: string, text: string) => boolean }[] = [
    { path: homeReadmePath(), text: buildHomeReadme({ homeName }), same: (current, text) => current === text },
    {
      path: homeIndexPath(),
      text: buildHomeIndex({ generatedAt, homeName, workspaces }),
      same: (current, text) => withoutGenerated(current) === withoutGenerated(text),
    },
  ];
  for (const file of files) {
    const shown = file.path.join('/');
    try {
      const current = await readIfPresent(root, file.path);
      if (current !== undefined && file.same(current, file.text)) continue;
      await writeChecked(root, file.path, file.text);
      result.written.push(shown);
    } catch (error) {
      result.failed.push({ path: shown, error: errorText(error) });
      console.warn(`cAdtree offline guide: could not write ${shown} in the home folder: ${errorText(error)}`);
    }
  }
  if (result.failed.length) result.status = 'partial';
  return result;
}
