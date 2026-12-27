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
 * Folds a single UTF-16 code unit the way Windows NTFS compares names: one
 * character at a time, no context rules (Greek final sigma), no expansions
 * (sharp s -> SS, Turkish I-dot -> i + combining dot). Only symmetric 1:1
 * simple case pairs fold together; asymmetric symbols (Kelvin sign, Ohm sign,
 * final sigma, dotless i, long s) stay distinct.
 */
function foldUnit(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code < 0x80) {
    return code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : ch;
  }
  const lower = ch.toLowerCase();
  const upper = ch.toUpperCase();
  if (lower.length !== 1 || upper.length !== 1) return ch;
  if (lower.toUpperCase() !== upper || upper.toLowerCase() !== lower) return ch;
  return lower;
}

/**
 * Shared name-folding key for project file and folder names. Compares one
 * UTF-16 code unit at a time without context rules or expansions.
 */
export function nameFoldKey(name: string): string {
  let out = "";
  for (let i = 0; i < name.length; i++) out += foldUnit(name[i]);
  return out;
}

/**
 * Shared path-folding key for relative project paths separated by "/".
 * Preserves "/" unchanged because it is ASCII.
 */
export function pathFoldKey(path: string): string {
  return nameFoldKey(path);
}

/**
 * True when two different single path-segment names do not match under
 * `nameFoldKey`, yet could still be treated as aliases by JS `.toLowerCase()`,
 * `.toUpperCase()`, or another single-unit case mapping (for example K vs
 * U+212A Kelvin sign, U+0130 vs i+U+0307, Greek sigma vs final sigma, I vs
 * dotless i, Ohm vs Omega, sharp s vs SS or capital sharp s). Callers block
 * instead of guessing.
 */
export function isNameAliasUncertain(a: string, b: string): boolean {
  if (a === b) return false;
  if (nameFoldKey(a) === nameFoldKey(b)) return false;
  if (a.toLowerCase() === b.toLowerCase() || a.toUpperCase() === b.toUpperCase()) {
    return true;
  }
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ca = a[i];
    const cb = b[i];
    if (ca === cb || foldUnit(ca) === foldUnit(cb)) continue;
    if (ca.toLowerCase() === cb.toLowerCase() || ca.toUpperCase() === cb.toUpperCase()) {
      continue;
    }
    return false;
  }
  return true;
}

/**
 * True when two relative paths have the same segment count, every segment is
 * either fold-equivalent or uncertain, and at least one segment is uncertain.
 */
export function isPathAliasUncertain(a: string, b: string): boolean {
  const pa = a.split("/");
  const pb = b.split("/");
  if (pa.length !== pb.length) return false;
  let sawUncertain = false;
  for (let i = 0; i < pa.length; i++) {
    if (pa[i] === pb[i] || nameFoldKey(pa[i]) === nameFoldKey(pb[i])) continue;
    if (isNameAliasUncertain(pa[i], pb[i])) {
      sawUncertain = true;
      continue;
    }
    return false;
  }
  return sawUncertain;
}

/**
 * Maps each exact parent directory path ("" for root) to its child entries,
 * keyed by `nameFoldKey(childName)` -> set of exact child names. Also keeps
 * the list of all exact child names per parent for uncertain-alias checks.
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

/**
 * Finds any two distinct paths (or folder prefixes) in one set that are
 * uncertain Unicode case aliases within the same parent folder.
 */
export function findUncertainCollisions(paths: Iterable<string>): CaseCollision[] {
  const siblingsByParent = new Map<string, Set<string>>();
  for (const raw of paths) {
    const parts = raw.split("/");
    let parent = "";
    for (const part of parts) {
      let set = siblingsByParent.get(parent);
      if (!set) {
        set = new Set();
        siblingsByParent.set(parent, set);
      }
      set.add(part);
      parent = parent ? `${parent}/${part}` : part;
    }
  }
  const found = new Map<string, CaseCollision>();
  for (const [parent, names] of siblingsByParent) {
    const list = [...names];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (!isNameAliasUncertain(list[i], list[j])) continue;
        const first = parent ? `${parent}/${list[i]}` : list[i];
        const second = parent ? `${parent}/${list[j]}` : list[j];
        const [a, b] = first < second ? [first, second] : [second, first];
        found.set(`${a}\0${b}`, { first: a, second: b });
      }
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
 * If more than one existing entry matches a segment, returns `ambiguous`; if a
 * sibling is an uncertain Unicode alias, returns `uncertain` so the caller
 * blocks instead of guessing.
 */
export function resolveToExistingSpelling(
  wantedPath: string,
  index: SpellingIndex,
  entry: "file" | "folder",
): {
  path: string;
  diffs: SpellingDiff[];
  ambiguous?: { parent: string; names: string[] };
  uncertain?: { disk: string; wanted: string };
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
      if (bucket) {
        for (const siblings of bucket.values()) {
          for (const existing of siblings) {
            if (isNameAliasUncertain(existing, seg)) {
              const disk = diskParent ? `${diskParent}/${existing}` : existing;
              const wanted = wantedParent ? `${wantedParent}/${seg}` : seg;
              return { path: wantedPath, diffs, uncertain: { disk, wanted } };
            }
          }
        }
      }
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
 * Pairs paths from `beforePaths` to `afterPaths` that differ only in capital
 * letters under `pathFoldKey`, strictly when each side has exactly one path
 * with that folded spelling and neither path has an uncertain Unicode alias on
 * the other side. Never pairs ambiguous or uncertain matches.
 */
export function pairCaseOnlyRenames(
  beforePaths: readonly string[],
  afterPaths: readonly string[],
): Map<string, string> {
  const beforeCounts = new Map<string, string[]>();
  for (const path of beforePaths) {
    const key = pathFoldKey(path);
    const list = beforeCounts.get(key) ?? [];
    list.push(path);
    beforeCounts.set(key, list);
  }
  const afterCounts = new Map<string, string[]>();
  for (const path of afterPaths) {
    const key = pathFoldKey(path);
    const list = afterCounts.get(key) ?? [];
    list.push(path);
    afterCounts.set(key, list);
  }
  const pairs = new Map<string, string>();
  for (const [key, beforeList] of beforeCounts) {
    if (beforeList.length !== 1) continue;
    const afterList = afterCounts.get(key);
    if (!afterList || afterList.length !== 1) continue;
    const from = beforeList[0];
    const to = afterList[0];
    if (from === to) continue;
    if (
      beforePaths.some((other) => other !== from && isPathAliasUncertain(other, to)) ||
      afterPaths.some((other) => other !== to && isPathAliasUncertain(from, other))
    ) {
      continue;
    }
    pairs.set(from, to);
  }
  return pairs;
}

/**
 * Finds the entry with the exact `targetPath`, or (when unambiguous and with no
 * uncertain alias) the single entry whose `pathFoldKey` matches `targetPath`.
 * Returns `undefined` when zero, multiple, or uncertain entries match.
 */
export function findUniqueByPathOrCase<T extends { path: string }>(
  items: readonly T[],
  targetPath: string,
): T | undefined {
  const exact = items.find((item) => item.path === targetPath);
  if (exact) return exact;
  if (items.some((item) => isPathAliasUncertain(item.path, targetPath))) {
    return undefined;
  }
  const key = pathFoldKey(targetPath);
  const matches = items.filter((item) => pathFoldKey(item.path) === key);
  return matches.length === 1 ? matches[0] : undefined;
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
   * True only when no changed, added, deleted, or unreadable file or changed
   * subfolder sits beneath `from` or `to`.
   */
  contentsMatch: boolean;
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

const isBelow = (path: string, folder: string) => path.startsWith(`${folder}/`);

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

  const spellingOnlyDirectories: CaseOnlyFolderChange[] = [];
  for (const from of pairedDirFrom) {
    const to = dirPairs.get(from)!;
    const touches = (p: string) => isBelow(p, from) || isBelow(p, to);
    const hasChangedDescendant =
      realAdded.some((f) => touches(f.path)) ||
      realDeleted.some((f) => touches(f.path)) ||
      scan.modified.some((m) => touches(m.current.path) || touches(m.previous.path)) ||
      modifiedWithSpelling.some((m) => touches(m.to) || touches(m.from)) ||
      realAddedDirs.some((d) => touches(d)) ||
      realDeletedDirs.some((d) => touches(d)) ||
      scan.errors.some((e) => e.path === "." || touches(e.path) || e.path === from || e.path === to);
    spellingOnlyDirectories.push({ from, to, contentsMatch: !hasChangedDescendant });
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
