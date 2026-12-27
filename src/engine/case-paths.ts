import type { FileEntry, ScanResult } from "./types";

/** A file or folder whose capital letters differ from what is kept on disk. */
export interface KeptSpelling {
  entry: "file" | "folder";
  /** The spelling kept on disk (e.g. "BRACKET.SLDPRT" or "parts"). */
  diskPath: string;
  /** The spelling in the source/saved version (e.g. "Bracket.SLDPRT" or "Parts"). */
  wantedPath: string;
  /** True when nothing is written for this entry (file bytes match, or folder stays as is). */
  unchanged: boolean;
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
 * Maps each exact parent directory path ("" for root) to its child entries,
 * keyed by lowercased child name -> set of exact child names.
 */
export type SpellingIndex = Map<string, Map<string, Set<string>>>;

function prefixesOf(path: string): string[] {
  const parts = path.split("/");
  const out: string[] = [];
  for (let i = 1; i <= parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

/**
 * Finds any two distinct paths (or folder prefixes) in one set that share the
 * same lowercased spelling within the same parent folder. Used to detect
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
      const lower = part.toLowerCase();
      const existing = bucket.get(lower);
      if (existing && existing !== part) {
        const first = parent ? `${parent}/${existing}` : existing;
        const second = parent ? `${parent}/${part}` : part;
        const [a, b] = first < second ? [first, second] : [second, first];
        found.set(`${a}\0${b}`, { first: a, second: b });
      } else if (!existing) {
        bucket.set(lower, part);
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
      const lower = part.toLowerCase();
      let names = bucket.get(lower);
      if (!names) {
        names = new Set();
        bucket.set(lower, names);
      }
      names.add(part);
      parent = parent ? `${parent}/${part}` : part;
    }
  }
  return index;
}

/**
 * Resolves `wantedPath` segment by segment against existing entries in `index`.
 * Where a unique entry matches case-insensitively, keeps the existing spelling
 * and records the difference. Missing tails stay as spelled in `wantedPath`.
 * If more than one existing entry matches a segment, returns `ambiguous` so
 * the caller never guesses.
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
    const matches = index.get(diskParent)?.get(seg.toLowerCase());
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
 * Returns every prefix difference between two paths that have the same segment
 * count and match case-insensitively (e.g. "Parts/Arm.prt" vs "parts/arm.prt").
 */
export function spellingDiffsBetween(
  diskPath: string,
  wantedPath: string,
  entry: "file" | "folder",
): SpellingDiff[] {
  const diskParts = prefixesOf(diskPath);
  const wantedParts = prefixesOf(wantedPath);
  if (diskParts.length !== wantedParts.length) return [];
  const diffs: SpellingDiff[] = [];
  for (let i = 0; i < diskParts.length; i++) {
    if (diskParts[i] !== wantedParts[i] && diskParts[i].toLowerCase() === wantedParts[i].toLowerCase()) {
      diffs.push({
        entry: i === diskParts.length - 1 ? entry : "folder",
        diskPath: diskParts[i],
        wantedPath: wantedParts[i],
      });
    }
  }
  return diffs;
}

/**
 * Pairs paths from `beforePaths` to `afterPaths` that differ only in capital
 * letters, strictly when each side has exactly one path with that lowercased
 * spelling. Never pairs ambiguous matches (two entries differing only in case
 * on either side).
 */
export function pairCaseOnlyRenames(
  beforePaths: readonly string[],
  afterPaths: readonly string[],
): Map<string, string> {
  const beforeCounts = new Map<string, string[]>();
  for (const path of beforePaths) {
    const key = path.toLowerCase();
    const list = beforeCounts.get(key) ?? [];
    list.push(path);
    beforeCounts.set(key, list);
  }
  const afterCounts = new Map<string, string[]>();
  for (const path of afterPaths) {
    const key = path.toLowerCase();
    const list = afterCounts.get(key) ?? [];
    list.push(path);
    afterCounts.set(key, list);
  }
  const pairs = new Map<string, string>();
  for (const [key, beforeList] of beforeCounts) {
    if (beforeList.length !== 1) continue;
    const afterList = afterCounts.get(key);
    if (!afterList || afterList.length !== 1) continue;
    if (beforeList[0] !== afterList[0]) {
      pairs.set(beforeList[0], afterList[0]);
    }
  }
  return pairs;
}

/**
 * Finds the entry with the exact `targetPath`, or (when unambiguous) the single
 * entry whose lowercased path matches `targetPath`. Returns `undefined` when
 * zero or multiple entries match case-insensitively.
 */
export function findUniqueByPathOrCase<T extends { path: string }>(
  items: readonly T[],
  targetPath: string,
): T | undefined {
  const exact = items.find((item) => item.path === targetPath);
  if (exact) return exact;
  const lower = targetPath.toLowerCase();
  const matches = items.filter((item) => item.path.toLowerCase() === lower);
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
  const spellingOnlyDirectories: CaseOnlyFolderChange[] = [];
  for (const [from, to] of dirPairs) {
    if (!deletedDirSet.has(from) || !addedDirSet.has(to)) continue;
    pairedDirFrom.add(from);
    pairedDirTo.add(to);
    spellingOnlyDirectories.push({ from, to });
  }
  spellingOnlyDirectories.sort((a, b) => a.to.localeCompare(b.to));

  return {
    added: scan.added.filter((f) => !pairedTo.has(f.path)),
    deleted: scan.deleted.filter((f) => !pairedFrom.has(f.path)),
    modifiedWithSpelling,
    spellingOnlyFiles,
    addedDirectories: scan.addedDirectories.filter((d) => !pairedDirTo.has(d)),
    deletedDirectories: scan.deletedDirectories.filter((d) => !pairedDirFrom.has(d)),
    spellingOnlyDirectories,
  };
}
