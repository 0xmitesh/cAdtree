import type { FileEntry, ScanResult } from "./types";

export type KeptSpellingOutcome =
  | "folder-kept"
  | "updated"
  | "matches"
  | "unselected"
  | "needs-decision"
  | "changed-here-only"
  | "blocked";

/** A file or folder whose capital letters differ from what is kept on disk. */
export interface KeptSpelling {
  entry: "file" | "folder";
  /** The spelling kept on disk (e.g. "BRACKET.SLDPRT" or "parts"). */
  diskPath: string;
  /** The spelling in the source/saved version (e.g. "Bracket.SLDPRT" or "Parts"). */
  wantedPath: string;
  /** Honest outcome for this entry based on selection, blockers, and byte comparison. */
  outcome: KeptSpellingOutcome;
}

export interface SpellingDiff {
  entry: "file" | "folder";
  diskPath: string;
  wantedPath: string;
}

export interface CaseCollision {
  first: string;
  second: string;
}

/**
 * Folds a single UTF-16 code unit using an explicit table of 111 ordinary
 * one-to-one letter pairs verified bidirectionally on Windows NTFS:
 *   - ASCII A-Z (0x0041..0x005A)
 *   - Latin-1 letters (0x00C0..0x00D6, 0x00D8..0x00DE; excludes x, sharp s, division, y-diaeresis)
 *   - Basic Greek (0x0391..0x03A1, 0x03A4..0x03A9; excludes Sigma/final sigma)
 *   - Basic Cyrillic (0x0410..0x042F)
 *
 * Every letter with a second form, expansion, or symbol variant (final sigma,
 * sharp s, dotted/dotless i, micro sign, Kelvin sign, Ohm sign, and similar)
 * is left untouched and treated as a distinct name.
 */
function foldCodeUnit(code: number): number {
  if (
    (code >= 0x0041 && code <= 0x005a) ||
    (code >= 0x00c0 && code <= 0x00d6) ||
    (code >= 0x00d8 && code <= 0x00de) ||
    (code >= 0x0391 && code <= 0x03a1) ||
    (code >= 0x03a4 && code <= 0x03a9) ||
    (code >= 0x0410 && code <= 0x042f)
  ) {
    return code + 0x20;
  }
  return code;
}

/**
 * Shared name-folding key for project file and folder names. Pure O(n) pass
 * over UTF-16 code units using the explicit 111-pair NTFS-verified table.
 */
export function nameFoldKey(name: string): string {
  let out = "";
  let changed = false;
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    const folded = foldCodeUnit(code);
    if (folded !== code) {
      if (!changed) {
        out = name.slice(0, i);
        changed = true;
      }
      out += String.fromCharCode(folded);
    } else if (changed) {
      out += name[i];
    }
  }
  return changed ? out : name;
}

/**
 * Shared path-folding key for relative project paths separated by "/".
 * Preserves "/" unchanged because it is ASCII.
 */
export function pathFoldKey(path: string): string {
  return nameFoldKey(path);
}

/**
 * Maps each exact parent directory path ("" for root) to its child entries,
 * keyed by `nameFoldKey(childName)` -> set of exact child names.
 */
export type SpellingIndex = Map<string, Map<string, Set<string>>>;

/**
 * Finds any two distinct paths (or folder prefixes) in one set that share the
 * same folded spelling within the same parent folder. Used to detect
 * case-sensitive disk collisions and colliding saved versions.
 */
export function findCaseCollisions(paths: Iterable<string>): CaseCollision[] {
  const seen = new Map<string, Map<string, string>>();
  const found = new Map<string, CaseCollision>();
  for (const raw of paths) {
    const parts = raw.split("/");
    let parent = "";
    for (const part of parts) {
      let bucket = seen.get(parent);
      if (!bucket) {
        bucket = new Map();
        seen.set(parent, bucket);
      }
      const key = nameFoldKey(part);
      const existing = bucket.get(key);
      if (existing && existing !== part) {
        const first = parent ? `${parent}/${existing}` : existing;
        const second = parent ? `${parent}/${part}` : part;
        const [a, b] = first < second ? [first, second] : [second, first];
        found.set(`${a}\0${b}`, { first: a, second: b });
      } else if (!existing) {
        bucket.set(key, part);
      }
      parent = parent ? `${parent}/${part}` : part;
    }
  }
  return [...found.values()].sort(
    (a, b) => a.first.localeCompare(b.first) || a.second.localeCompare(b.second),
  );
}

/** Builds a spelling index from a collection of exact relative paths. */
export function buildSpellingIndex(paths: Iterable<string>): SpellingIndex {
  const index: SpellingIndex = new Map();
  for (const raw of paths) {
    const parts = raw.split("/");
    let parent = "";
    for (const part of parts) {
      let bucket = index.get(parent);
      if (!bucket) {
        bucket = new Map();
        index.set(parent, bucket);
      }
      const key = nameFoldKey(part);
      let names = bucket.get(key);
      if (!names) {
        names = new Set();
        bucket.set(key, names);
      }
      names.add(part);
      parent = parent ? `${parent}/${part}` : part;
    }
  }
  return index;
}

/**
 * Resolves `wantedPath` segment by segment against existing entries in `index`.
 * Where a unique entry matches under `nameFoldKey`, keeps the existing spelling
 * and records the difference. Missing tails stay as spelled in `wantedPath`.
 * If more than one existing entry matches a segment, returns `ambiguous`.
 */
export function resolveToExistingSpelling(
  wantedPath: string,
  index: SpellingIndex,
  entry: "file" | "folder",
): {
  path: string;
  diffs: SpellingDiff[];
  ambiguous?: { parent: string; names: string[] };
} {
  const segments = wantedPath.split("/");
  const resolved: string[] = [];
  const diffs: SpellingDiff[] = [];
  let diskParent = "";
  let wantedParent = "";
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    const bucket = index.get(diskParent);
    const matches = bucket?.get(nameFoldKey(seg));
    if (!matches || matches.size === 0) {
      resolved.push(...segments.slice(i));
      break;
    }
    if (matches.size > 1) {
      return {
        path: wantedPath,
        diffs,
        ambiguous: {
          parent: diskParent,
          names: [...matches].sort((a, b) => a.localeCompare(b)),
        },
      };
    }
    const [actual] = matches;
    resolved.push(actual);
    const nextDisk = diskParent ? `${diskParent}/${actual}` : actual;
    const nextWanted = wantedParent ? `${wantedParent}/${seg}` : seg;
    if (actual !== seg) {
      diffs.push({
        entry: isLast ? entry : "folder",
        diskPath: nextDisk,
        wantedPath: nextWanted,
      });
    }
    diskParent = nextDisk;
    wantedParent = nextWanted;
  }
  return { path: resolved.join("/"), diffs };
}

/**
 * Pairs paths from `beforePaths` to `afterPaths` that differ only in letters
 * from the explicit certain-pair table (`pathFoldKey`), strictly when each side
 * has exactly one path with that folded key. Pure O(n).
 */
export function pairCaseOnlyRenames(
  beforePaths: readonly string[],
  afterPaths: readonly string[],
): Map<string, string> {
  const beforeCounts = new Map<string, string[]>();
  for (const path of beforePaths) {
    const key = pathFoldKey(path);
    const list = beforeCounts.get(key);
    if (list) list.push(path);
    else beforeCounts.set(key, [path]);
  }
  const afterCounts = new Map<string, string[]>();
  for (const path of afterPaths) {
    const key = pathFoldKey(path);
    const list = afterCounts.get(key);
    if (list) list.push(path);
    else afterCounts.set(key, [path]);
  }
  const pairs = new Map<string, string>();
  for (const [key, beforeList] of beforeCounts) {
    if (beforeList.length !== 1) continue;
    const afterList = afterCounts.get(key);
    if (!afterList || afterList.length !== 1) continue;
    const from = beforeList[0];
    const to = afterList[0];
    if (from === to) continue;
    pairs.set(from, to);
  }
  return pairs;
}

/**
 * Finds the entry with the exact `targetPath`, or (when unambiguous) the single
 * entry whose `pathFoldKey` matches `targetPath`. Returns `undefined` when zero
 * or multiple entries match.
 */
export function findUniqueByPathOrCase<T extends { path: string }>(
  items: readonly T[],
  targetPath: string,
): T | undefined {
  const key = pathFoldKey(targetPath);
  let match: T | undefined;
  let count = 0;
  for (const item of items) {
    if (item.path === targetPath) return item;
    if (pathFoldKey(item.path) === key) {
      match = item;
      count++;
    }
  }
  return count === 1 ? match : undefined;
}

export interface CaseOnlyFileChange {
  /** Saved (baseline) path. */
  from: string;
  /** Current working-folder path on disk. */
  to: string;
  file: FileEntry;
  previous: FileEntry;
  /** True when the file contents (sha256 and size) match the saved version. */
  sameBytes: boolean;
}

export interface CaseOnlyFolderChange {
  /** Saved (baseline) folder path. */
  from: string;
  /** Current working-folder path on disk. */
  to: string;
  /**
   * True only when no file change, subfolder addition/removal, or scan error
   * sits beneath `from` or `to`.
   */
  contentsMatch: boolean;
  /** True when a file inside was added, modified, or deleted (beyond spelling). */
  hasFileChanges: boolean;
  /** True when a subfolder inside was added or deleted (beyond spelling). */
  hasFolderChanges: boolean;
  /** True when a scan error touched this folder or something inside it. */
  hasUnreadable: boolean;
}

export interface ClassifiedScanCaseChanges {
  /** Added files excluding unique case-only matches. */
  added: FileEntry[];
  /** Deleted files excluding unique case-only matches. */
  deleted: FileEntry[];
  /** Unique case-only file matches whose contents also changed. */
  modifiedWithSpelling: CaseOnlyFileChange[];
  /** Unique case-only file matches whose contents match the saved version. */
  spellingOnlyFiles: CaseOnlyFileChange[];
  /** Added folders excluding unique case-only folder matches. */
  addedDirectories: string[];
  /** Deleted folders excluding unique case-only folder matches. */
  deletedDirectories: string[];
  /** Unique case-only folder matches. */
  spellingOnlyDirectories: CaseOnlyFolderChange[];
}

/**
 * Separates genuine additions/deletions in a scan from unambiguous case-only
 * renames of files and folders (comparing only `scan.deleted` with `scan.added`,
 * and `scan.deletedDirectories` with `scan.addedDirectories`, ensuring no
 * collision with any existing path on either side).
 */
export function classifyScanCaseChanges(scan: ScanResult): ClassifiedScanCaseChanges {
  const baselineFiles = [
    ...scan.deleted,
    ...scan.modified.map((m) => m.previous),
    ...scan.unchanged,
  ];
  const workingFiles = [
    ...scan.added,
    ...scan.modified.map((m) => m.current),
    ...scan.unchanged,
  ];
  const filePairs = pairCaseOnlyRenames(
    baselineFiles.map((f) => f.path),
    workingFiles.map((f) => f.path),
  );
  const deletedByPath = new Map(scan.deleted.map((f) => [f.path, f]));
  const addedByPath = new Map(scan.added.map((f) => [f.path, f]));
  const pairedFrom = new Set<string>();
  const pairedTo = new Set<string>();
  const modifiedWithSpelling: CaseOnlyFileChange[] = [];
  const spellingOnlyFiles: CaseOnlyFileChange[] = [];
  for (const [from, to] of filePairs) {
    const previous = deletedByPath.get(from);
    const file = addedByPath.get(to);
    if (!previous || !file) continue;
    pairedFrom.add(from);
    pairedTo.add(to);
    const sameBytes = previous.sha256 === file.sha256 && previous.size === file.size;
    (sameBytes ? spellingOnlyFiles : modifiedWithSpelling).push({
      from,
      to,
      file,
      previous,
      sameBytes,
    });
  }
  modifiedWithSpelling.sort((a, b) => a.to.localeCompare(b.to));
  spellingOnlyFiles.sort((a, b) => a.to.localeCompare(b.to));

  const realAdded = scan.added.filter((f) => !pairedTo.has(f.path));
  const realDeleted = scan.deleted.filter((f) => !pairedFrom.has(f.path));

  const workingDirSet = new Set(scan.directories);
  const addedDirSet = new Set(scan.addedDirectories);
  const baselineDirs = [
    ...scan.directories.filter((d) => !addedDirSet.has(d)),
    ...scan.deletedDirectories,
  ];
  const dirPairs = pairCaseOnlyRenames(baselineDirs, [...workingDirSet]);
  const deletedDirSet = new Set(scan.deletedDirectories);
  const pairedDirFrom = new Set<string>();
  const pairedDirTo = new Set<string>();
  for (const [from, to] of dirPairs) {
    if (!deletedDirSet.has(from) || !addedDirSet.has(to)) continue;
    pairedDirFrom.add(from);
    pairedDirTo.add(to);
  }
  const realAddedDirs = scan.addedDirectories.filter((d) => !pairedDirTo.has(d));
  const realDeletedDirs = scan.deletedDirectories.filter((d) => !pairedDirFrom.has(d));

  const markAncestors = (set: Set<string>, path: string, includeSelf = false) => {
    if (includeSelf) set.add(path);
    let slash = path.lastIndexOf("/");
    while (slash > 0) {
      const parent = path.slice(0, slash);
      if (set.has(parent)) break;
      set.add(parent);
      slash = parent.lastIndexOf("/");
    }
  };
  const fileDirty = new Set<string>();
  for (const f of realAdded) markAncestors(fileDirty, f.path);
  for (const f of realDeleted) markAncestors(fileDirty, f.path);
  for (const m of scan.modified) {
    markAncestors(fileDirty, m.current.path);
    markAncestors(fileDirty, m.previous.path);
  }
  for (const m of modifiedWithSpelling) {
    markAncestors(fileDirty, m.to);
    markAncestors(fileDirty, m.from);
  }
  const folderDirty = new Set<string>();
  for (const d of realAddedDirs) markAncestors(folderDirty, d);
  for (const d of realDeletedDirs) markAncestors(folderDirty, d);
  const errorDirty = new Set<string>();
  let hasRootError = false;
  for (const e of scan.errors) {
    if (e.path === ".") {
      hasRootError = true;
      break;
    }
    markAncestors(errorDirty, e.path, true);
  }

  const spellingOnlyDirectories: CaseOnlyFolderChange[] = [];
  for (const from of pairedDirFrom) {
    const to = dirPairs.get(from)!;
    const hasFileChanges = fileDirty.has(from) || fileDirty.has(to);
    const hasFolderChanges = folderDirty.has(from) || folderDirty.has(to);
    const hasUnreadable = hasRootError || errorDirty.has(from) || errorDirty.has(to);
    spellingOnlyDirectories.push({
      from,
      to,
      contentsMatch: !hasFileChanges && !hasFolderChanges && !hasUnreadable,
      hasFileChanges,
      hasFolderChanges,
      hasUnreadable,
    });
  }
  spellingOnlyDirectories.sort((a, b) => a.to.localeCompare(b.to));

  return {
    added: realAdded,
    deleted: realDeleted,
    modifiedWithSpelling,
    spellingOnlyFiles,
    addedDirectories: realAddedDirs,
    deletedDirectories: realDeletedDirs,
    spellingOnlyDirectories,
  };
}
