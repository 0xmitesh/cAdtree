import type { FileEntry, ReconstructedRevision, ScanErrorEntry, ScanResult, VaultState } from "./types";
import { hashString } from "./hash";
import { formatRevisionNumber } from "./vault-service";
import { getBranchBaseline } from "./branch-state";
import {
  compareSnapshotContents,
  comparisonEndpoint,
} from "./snapshot-comparison";
import {
  ancestryOf,
  copyBaseOf,
  layoutRevisions,
  sharedHistoryOf,
} from "../history/layout";
import { componentWriteBlock } from './component-identity';
import {
  checkCaseInsensitiveCollisions,
  splitAndValidatePath,
} from "./fs-adapter";
import {
  buildSpellingIndex,
  findCaseCollisions,
  pathFoldKey,
  resolveToExistingSpelling,
  type KeptSpelling,
  type SpellingDiff,
} from "./case-paths";
import { isUnread, partitionSystemErrors, shownPath } from "./scanner";
import { unwritablePaths } from "./path-limits";

export type { KeptSpelling };

export type PlanBlockerCode =
  | "spelling-only"
  | "no-change"
  | "nothing-selected"
  | "unresolved-conflict"
  | "collision"
  | "file-folder-clash"
  | "identity"
  | "unread"
  | "path-too-long"
  | "folder-kept"
  | "other";

export interface PlanBlocker {
  code: PlanBlockerCode;
  message: string;
}

class TypedBlockerError extends Error {
  constructor(public readonly code: PlanBlockerCode, message: string) {
    super(message);
    this.name = "TypedBlockerError";
  }
}

export type SourceChange = "added" | "modified" | "deleted";
export type ConflictDecision = "unresolved" | "keep-destination" | "use-source";
/** Shown beside a folder row that cannot be removed because it would still hold something. */
export const FOLDER_KEPT_MESSAGE = "Kept: still holds files";
export type IdentityBlockKind = "missing-records" | "separate-identities" | "renamed";
export interface PreviewFileRow {
  /** "file" rows describe one tracked file; "folder" rows one folder that was added or
   * removed between base and source (empty folders included). The path is the key of
   * `choices` for both; a file and a folder never share a path. */
  entry: "file" | "folder";
  identityBlock?: string;
  identityBlockKind?: IdentityBlockKind;
  path: string;
  /** "kept-holds-files": a folder removal that the destination's own files make
   * impossible whatever is selected. Never selectable. Folder rows only. */
  kind:
    | "no-source-change"
    | "already-matches"
    | "available"
    | "conflict"
    | "kept-holds-files";
  sourceChange: SourceChange | null;
  /** Always null for folder rows. */
  base: FileEntry | null;
  source: FileEntry | null;
  destination: FileEntry | null;
  /** Folder rows only: presence of the folder in each endpoint. */
  folder?: { inBase: boolean; inSource: boolean; inDestination: boolean };
}
export type ApplyMode = "merge" | "revert";
export interface ApplyPreviewContext {
  mode: ApplyMode;
  projectId: string;
  destinationBranchId: string;
  base: ReconstructedRevision;
  source: ReconstructedRevision;
  destination: ReconstructedRevision;
  /** Copy only: the base was reached through an earlier Copy, not the parent
   * line alone. Display only; nothing is stored. */
  baseViaCopy: boolean;
  /** The name of the case the source version was saved in. */
  sourceCaseName?: string;
  rows: PreviewFileRow[];
  /** Case-insensitive or file/folder collisions within or across endpoints. */
  endpointCollisions?: string[];
  /** Typed blockers found while preparing the preview. */
  endpointBlockerItems?: PlanBlocker[];
  /** File-vs-folder clashes deferred in merge mode so unticking the clashing row unblocks other files. */
  deferredClashes?: Array<{ filePath: string; folderPath: string; message: string }>;
  /** True only when both complete snapshots (all files and all folders) match except for kept spellings. */
  snapshotsMatchExceptSpelling?: boolean;
  /** All spelling differences between source/base and the destination spelling kept on disk. */
  spellingDiffs?: SpellingDiff[];
}
export type ApplyPreviewPreparation =
  | { status: "available"; context: ApplyPreviewContext }
  | { status: "unavailable"; reason: string };
export interface PreviewChoice {
  selected: boolean;
  decision: ConflictDecision;
}
export interface PreviewAction {
  path: string;
  sourceChange: SourceChange;
  decision: ConflictDecision;
  operation: "add" | "replace" | "delete" | "keep" | "unresolved";
  base: FileEntry | null;
  source: FileEntry | null;
  before: FileEntry | null;
  after: FileEntry | null;
}
/** A folder to create ("added" in the source) or remove ("deleted" in the source). */
export interface PreviewFolderAction {
  path: string;
  operation: "create" | "remove";
  sourceChange: "added" | "deleted";
}
export interface ApplyPreviewPlan {
  mode: ApplyMode;
  projectId: string;
  sourceRevisionId: string;
  destinationRevisionId: string;
  baseRevisionId: string;
  destinationBranchId: string;
  reason: string;
  actions: PreviewAction[];
  /** Selected folder changes, sorted by path. */
  folderActions: PreviewFolderAction[];
  resultFiles: FileEntry[];
  resultDirectories: string[];
  unresolvedPaths: string[];
  collisions: string[];
  /** Files and folders whose capital letters differ from the spelling kept on disk. */
  keptSpellings: KeptSpelling[];
  blockers: string[];
  blockerItems: PlanBlocker[];
  ready: boolean;
}
const sameFile = (a: FileEntry | null, b: FileEntry | null) =>
  a === null || b === null ? a === b : a.sha256 === b.sha256;
const copyFile = (file: FileEntry | null) => (file ? { ...file } : null);

/**
 * Folder rows: one per folder that differs between base and source (empty folders
 * included). Folders have no conflicts and no identity. A removal is "kept" up front
 * ("kept-holds-files") when the destination holds something below the folder that no
 * selection can remove: a destination file the source does not delete (or whose
 * deletion is blocked), or a subfolder that is itself kept or not being removed.
 * buildApplyPreview decides the exact outcome against the real selections.
 */
function folderRows(
  baseFiles: { directories: string[] },
  sourceFiles: { directories: string[] },
  destinationFiles: { directories: string[] },
  destination: ReconstructedRevision,
  fileRows: PreviewFileRow[],
): PreviewFileRow[] {
  const diff = compareSnapshotContents(
    { files: [], directories: baseFiles.directories },
    { files: [], directories: sourceFiles.directories },
  );
  const baseDirs = new Set(baseFiles.directories);
  const sourceDirs = new Set(sourceFiles.directories);
  const destDirs = new Set(destinationFiles.directories);
  const fileRowByPath = new Map(fileRows.map((row) => [row.path, row]));
  // A file row can remove its destination file only if the source deletes it and
  // the removal is selectable.
  const removableFile = (path: string) => {
    const row = fileRowByPath.get(path);
    return Boolean(
      row &&
        !row.source &&
        row.base &&
        (row.kind === "available" || row.kind === "conflict") &&
        !row.identityBlock,
    );
  };
  const depth = (path: string) => path.split("/").length;
  const removable = new Set<string>();
  const kept = new Set<string>();
  const deleted = diff.deletedDirectories
    .filter((path) => destDirs.has(path) && !fileRowByPath.has(path))
    .sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));
  for (const path of deleted) {
    const prefix = `${path}/`;
    const holdsFile = destination.manifest.files.some(
      (file) => file.path.startsWith(prefix) && !removableFile(file.path),
    );
    const holdsFolder = [...destDirs].some(
      (dir) => dir.startsWith(prefix) && !removable.has(dir),
    );
    (holdsFile || holdsFolder ? kept : removable).add(path);
  }
  const rows: PreviewFileRow[] = [];
  const folderRow = (
    path: string,
    sourceChange: "added" | "deleted",
    kind: PreviewFileRow["kind"],
  ): PreviewFileRow => ({
    entry: "folder",
    path,
    kind,
    sourceChange,
    base: null,
    source: null,
    destination: null,
    folder: {
      inBase: baseDirs.has(path),
      inSource: sourceDirs.has(path),
      inDestination: destDirs.has(path),
    },
  });
  // A path that is a file in some endpoint keeps its file row; the folder row is
  // skipped so `choices` stays unambiguous (the files carry the change).
  for (const path of diff.addedDirectories)
    if (!fileRowByPath.has(path))
      rows.push(
        folderRow(path, "added", destDirs.has(path) ? "already-matches" : "available"),
      );
  for (const path of diff.deletedDirectories)
    if (!fileRowByPath.has(path))
      rows.push(
        folderRow(
          path,
          "deleted",
          !destDirs.has(path)
            ? "already-matches"
            : kept.has(path)
              ? "kept-holds-files"
              : "available",
        ),
      );
  return rows.sort((a, b) => a.path.localeCompare(b.path));
}

/** Read-only preparation. The destination uses the canonical branch baseline;
 * the base follows verified parent edges, never numbering or immediate-parent guesses. */
/**
 * Which Apply flow a source revision takes for a destination branch:
 * "latest" (the branch's newest revision; nothing to do), "revert" (an earlier
 * revision in the branch's own history) or "merge". Falls back to "merge" when
 * the baseline or ancestry cannot be established, so the dialog shows the
 * engine's reason instead of guessing.
 */
export function applyModeFor(
  state: VaultState,
  sourceId: string,
  destinationBranchId: string,
): "merge" | "revert" | "latest" {
  try {
    const baseline = getBranchBaseline(state, destinationBranchId);
    if (!baseline) return "merge";
    if (baseline.revisionId === sourceId) return "latest";
    const graph = layoutRevisions(state, destinationBranchId);
    return ancestryOf(graph, baseline.revisionId).has(sourceId)
      ? "revert"
      : "merge";
  } catch {
    return "merge";
  }
}

export function prepareApplyPreview(
  state: VaultState,
  sourceId: string,
  destinationBranchId: string,
  mode: ApplyMode = "merge",
): ApplyPreviewPreparation {
  try {
    if (mode !== "merge" && mode !== "revert")
      throw new Error(`Unknown apply mode "${String(mode)}".`);
    const identityBlock = componentWriteBlock(state);
    if (identityBlock) throw new Error(identityBlock);
    const assertBranch = (id: string) => {
      const matches = state.branches.filter((branch) => branch.branchId === id);
      if (
        matches.length !== 1 ||
        matches[0].projectId !== state.project.projectId
      )
        throw new Error(`Case identity "${id}" is missing or ambiguous.`);
    };
    assertBranch(destinationBranchId);
    const sourceEndpoint = comparisonEndpoint(state, sourceId);
    if (sourceEndpoint.status !== "available")
      throw new Error(`Source unavailable. ${sourceEndpoint.reason}`);
    assertBranch(sourceEndpoint.revision.manifest.branchId);
    const baseline = getBranchBaseline(state, destinationBranchId);
    if (!baseline)
      throw new Error(
        "The active case has no saved version. Save a version before reviewing this change.",
      );
    const destinationEndpoint = comparisonEndpoint(state, baseline.revisionId);
    if (destinationEndpoint.status !== "available")
      throw new Error(
        `The destination’s saved version is unavailable. ${destinationEndpoint.reason}`,
      );
    const versionLabel = formatRevisionNumber(
      sourceEndpoint.revision.manifest.displayNumber,
    );
    if (sourceId === baseline.revisionId)
      throw new Error(
        `${versionLabel} is already the latest saved version of this case; there is nothing to bring back or copy.`,
      );
    const graph = layoutRevisions(state, destinationBranchId);
    // Revert uses the parent line only. Copy also counts earlier Copies as
    // shared history (`copyBaseOf`), and falls back to the parent line when
    // that is ambiguous.
    const sourceAncestors = ancestryOf(graph, sourceId);
    const parentBaseId = [...ancestryOf(graph, baseline.revisionId)].find(
      (id) => sourceAncestors.has(id),
    );
    const copyBase =
      mode === "merge"
        ? copyBaseOf(graph, sourceId, baseline.revisionId)
        : null;
    const baseId = copyBase?.baseId ?? parentBaseId;
    const baseViaCopy = copyBase?.viaCopy ?? false;
    if (!baseId)
      throw new Error(
        "cAdtree could not find a common starting version. The history may be missing, damaged or unclear. No plan was guessed.",
      );
    if (mode === "merge" && baseId === sourceId)
      throw new Error(
        baseViaCopy
          ? `Everything in ${versionLabel} is already in this case from an earlier copy. There's nothing new to copy.`
          : `${versionLabel} is an earlier version in this case's history, so copying it would change nothing. Use "Bring back" to put its files back.`,
      );
    if (mode === "revert" && baseId !== sourceId)
      throw new Error(
        `${versionLabel} is not an earlier version in this case's history. Bringing back is only for earlier versions of the same case; use "Copy files from…" to take changes from another case.`,
      );
    const parents = new Map(
      graph.edges.map((edge) => [edge.child, edge.parent]),
    );
    const checkVersion = (id: string) => {
      const endpoint = comparisonEndpoint(state, id);
      if (endpoint.status !== "available")
        throw new Error(
          `The shared history is unavailable at "${id}". ${endpoint.reason}`,
        );
      assertBranch(endpoint.revision.manifest.branchId);
      if (
        graph.nodes
          .find((node) => node.id === id)
          ?.warnings.some((warning) =>
            /Duplicate|Cyclic|Damaged/.test(warning),
          )
      )
        throw new Error("The shared history is unclear or damaged.");
    };
    const validatePath = (start: string) => {
      let id = start;
      const seen = new Set<string>();
      while (true) {
        if (seen.has(id))
          throw new Error("The shared history loops back on itself.");
        seen.add(id);
        checkVersion(id);
        if (id === baseId) return;
        const parentId = parents.get(id);
        if (!parentId)
          throw new Error(
            "A link between versions could not be checked. No plan was guessed.",
          );
        id = parentId;
      }
    };
    if (baseViaCopy) {
      // Every version on the way from either end to the base, through earlier
      // copies too, must be readable and unambiguous.
      const baseHistory = sharedHistoryOf(graph, baseId);
      checkVersion(baseId);
      for (const head of [sourceId, baseline.revisionId])
        for (const id of sharedHistoryOf(graph, head))
          if (!baseHistory.has(id)) checkVersion(id);
    } else {
      validatePath(sourceId);
      validatePath(baseline.revisionId);
    }
    // Revert: the destination baseline is the base, so every difference to the
    // older source is an ordinary, conflict-free source change.
    const baseEndpoint = comparisonEndpoint(
      state,
      mode === "revert" ? baseline.revisionId : baseId,
    );
    if (baseEndpoint.status !== "available")
      throw new Error(`Base unavailable. ${baseEndpoint.reason}`);
    const base = baseEndpoint.revision,
      source = sourceEndpoint.revision,
      destination = destinationEndpoint.revision;
    const collisionMessage = (label: string, first: string, second: string) =>
      `Both "${first}" and "${second}" exist in ${label}. cAdtree cannot tell which one you meant, so nothing was changed.`;
    const clashMessage = (filePath: string, folderPath: string) =>
      `File/directory path collision between file "${filePath}" and folder "${folderPath}".`;
    const version = formatRevisionNumber(source.manifest.displayNumber);
    const sourceLabel =
      mode === "revert" ? version : (state.branches.find((b) => b.branchId === source.manifest.branchId)?.name ?? version);
    const baseLabel = formatRevisionNumber(base.manifest.displayNumber);
    const destLabel = state.branches.find((b) => b.branchId === destinationBranchId)?.name ?? "this case";
    const destAllPaths = [
      ...destination.manifest.files.map((f) => f.path),
      ...destination.manifest.directories,
    ];
    const sourceAllPaths = [
      ...source.manifest.files.map((f) => f.path),
      ...source.manifest.directories,
    ];
    const baseAllPaths = [
      ...base.manifest.files.map((f) => f.path),
      ...base.manifest.directories,
    ];
    const destFileKeys = new Map(destination.manifest.files.map((f) => [pathFoldKey(f.path), f.path]));
    const destDirKeys = new Map(destination.manifest.directories.map((d) => [pathFoldKey(d), d]));
    const sourceFileKeys = new Map(source.manifest.files.map((f) => [pathFoldKey(f.path), f.path]));
    const sourceDirKeys = new Map(source.manifest.directories.map((d) => [pathFoldKey(d), d]));
    const endpointBlockerItems: PlanBlocker[] = [];
    const endpointCollisions: string[] = [];
    const pushEndpointBlocker = (code: PlanBlockerCode, message: string) => {
      endpointBlockerItems.push({ code, message });
      endpointCollisions.push(message);
    };
    for (const c of findCaseCollisions(destAllPaths))
      pushEndpointBlocker("collision", collisionMessage(destLabel, c.first, c.second));
    for (const c of findCaseCollisions(sourceAllPaths))
      pushEndpointBlocker("collision", collisionMessage(sourceLabel, c.first, c.second));
    for (const c of findCaseCollisions(baseAllPaths))
      pushEndpointBlocker("collision", collisionMessage(baseLabel, c.first, c.second));
    // Reject file-vs-folder clashes across source and destination BEFORE mapping
    // or collapsing rows in folderRows (Finding 1). In revert mode, block right
    // away; in merge mode, defer clashes so unticking the clashing row unblocks
    // the remaining files.
    const clashSeen = new Set<string>();
    const deferredClashes: Array<{ filePath: string; folderPath: string; message: string }> = [];
    const addClash = (filePath: string, folderPath: string) => {
      const k = `${filePath}\0${folderPath}`;
      if (clashSeen.has(k)) return;
      clashSeen.add(k);
      const message = clashMessage(filePath, folderPath);
      if (mode === "revert") pushEndpointBlocker("file-folder-clash", message);
      else deferredClashes.push({ filePath, folderPath, message });
    };
    for (const dir of source.manifest.directories) {
      const hitFile = destFileKeys.get(pathFoldKey(dir));
      if (hitFile) addClash(hitFile, dir);
    }
    for (const file of source.manifest.files) {
      const hitDir = destDirKeys.get(pathFoldKey(file.path));
      if (hitDir) addClash(file.path, hitDir);
      const segs = file.path.split("/");
      for (let i = 1; i < segs.length; i++) {
        const parent = segs.slice(0, i).join("/");
        const parentHitFile = destFileKeys.get(pathFoldKey(parent));
        if (parentHitFile) addClash(parentHitFile, parent);
      }
    }
    for (const dir of destination.manifest.directories) {
      const hitFile = sourceFileKeys.get(pathFoldKey(dir));
      if (hitFile) addClash(hitFile, dir);
    }
    for (const file of destination.manifest.files) {
      const hitDir = sourceDirKeys.get(pathFoldKey(file.path));
      if (hitDir) addClash(file.path, hitDir);
    }
    // Map source paths onto EXISTING destination spellings only (Finding 3).
    // A file missing at destination takes the source spelling; base is used
    // only to align history/identity, never to resurrect a deleted spelling.
    const canFold = endpointCollisions.length === 0;
    const spellingDiffsMap = new Map<string, SpellingDiff>();
    const addSpellingDiff = (diff: SpellingDiff) => {
      spellingDiffsMap.set(`${diff.entry}\0${diff.diskPath}\0${diff.wantedPath}`, diff);
    };
    const destIndex = canFold ? buildSpellingIndex(destAllPaths) : null;
    const mapAgainstDest = (rawPath: string, entry: "file" | "folder", recordDiffs: boolean): string => {
      if (!destIndex) return rawPath;
      const key = pathFoldKey(rawPath);
      if (entry === "folder" && destFileKeys.has(key)) {
        addClash(destFileKeys.get(key)!, rawPath);
        return rawPath;
      }
      if (entry === "file" && destDirKeys.has(key)) {
        addClash(rawPath, destDirKeys.get(key)!);
        return rawPath;
      }
      const res = resolveToExistingSpelling(rawPath, destIndex, entry);
      if (res.ambiguous) {
        pushEndpointBlocker(
          "collision",
          collisionMessage(
            destLabel,
            res.ambiguous.parent ? `${res.ambiguous.parent}/${res.ambiguous.names[0]}` : res.ambiguous.names[0],
            res.ambiguous.parent ? `${res.ambiguous.parent}/${res.ambiguous.names[1]}` : res.ambiguous.names[1],
          ),
        );
        return rawPath;
      }
      if (recordDiffs) {
        for (const diff of res.diffs) addSpellingDiff(diff);
      }
      return res.path;
    };
    const sourceMappedFiles = new Map<string, FileEntry>();
    const sourceOriginal = new Map<string, string>();
    for (const file of source.manifest.files) {
      const key = mapAgainstDest(file.path, "file", true);
      if (sourceMappedFiles.has(key) && key !== file.path) {
        pushEndpointBlocker("collision", collisionMessage(sourceLabel, sourceMappedFiles.get(key)!.path, file.path));
        continue;
      }
      sourceMappedFiles.set(key, { ...file, path: key });
      sourceOriginal.set(key, file.path);
    }
    const sourceDirs = source.manifest.directories.map((d) => mapAgainstDest(d, "folder", true));
    // Align base entries onto destination spelling first, then onto source spelling
    // for items missing at destination (without recording base diffs as kept on disk).
    const canonicalIndex = canFold
      ? buildSpellingIndex([...destAllPaths, ...sourceMappedFiles.keys(), ...sourceDirs])
      : null;
    const mapBase = (rawPath: string, entry: "file" | "folder"): string => {
      if (!canonicalIndex) return rawPath;
      const res = resolveToExistingSpelling(rawPath, canonicalIndex, entry);
      return res.ambiguous ? rawPath : res.path;
    };
    const baseFiles = new Map<string, FileEntry>();
    const baseOriginal = new Map<string, string>();
    for (const file of base.manifest.files) {
      const key = mapBase(file.path, "file");
      if (baseFiles.has(key) && key !== file.path) {
        pushEndpointBlocker("collision", collisionMessage(baseLabel, baseFiles.get(key)!.path, file.path));
        continue;
      }
      baseFiles.set(key, { ...file, path: key });
      baseOriginal.set(key, file.path);
    }
    const baseDirs = base.manifest.directories.map((d) => mapBase(d, "folder"));
    const sourceFiles = sourceMappedFiles;
    const destinationFiles = new Map(
      destination.manifest.files.map((file) => [file.path, file]),
    );
    const destinationOriginal = new Map(
      destination.manifest.files.map((file) => [file.path, file.path]),
    );
    const baseMapped = { mapped: baseFiles, original: baseOriginal };
    const sourceMapped = { mapped: sourceFiles, original: sourceOriginal };
    const mappedBaseManifest = { files: [...baseFiles.values()], directories: [...new Set(baseDirs)] };
    const mappedSourceManifest = { files: [...sourceFiles.values()], directories: [...new Set(sourceDirs)] };
    const sourceDiff = compareSnapshotContents(mappedBaseManifest, mappedSourceManifest);
    const changes = new Map<string, SourceChange>([
      ...sourceDiff.added.map((file) => [file.path, "added"] as const),
      ...sourceDiff.modified.map(
        (change) => [change.current.path, "modified"] as const,
      ),
      ...sourceDiff.deleted.map((file) => [file.path, "deleted"] as const),
    ]);
    const paths = [
      ...new Set([
        ...baseFiles.keys(),
        ...sourceFiles.keys(),
        ...destinationFiles.keys(),
      ]),
    ].sort();
    const rows: PreviewFileRow[] = paths.map((path) => {
      const b = baseFiles.get(path) ?? null,
        s = sourceFiles.get(path) ?? null,
        d = destinationFiles.get(path) ?? null;
      const evidence = state.components;
      const endpointRevs = [base, source, destination];
      const endpointOrigPaths = [
        baseMapped.original.get(path),
        sourceMapped.original.get(path),
        destinationOriginal.get(path),
      ];
      const endpoints = endpointRevs.map((r) => evidence?.revisions[r.manifest.revisionId]);
      let identityBlock: string | undefined;
      let identityBlockKind: IdentityBlockKind | undefined;
      if (evidence?.status === 'available') {
        if (endpoints.some((e, index) => !e && endpointOrigPaths[index] && endpointRevs[index].manifest.files.some((f) => f.path === endpointOrigPaths[index]))) {
          identityBlock = 'File records are unavailable for an older version. Use a version saved after file tracking was turned on.';
          identityBlockKind = 'missing-records';
        } else {
          const ids = endpoints.map((e, index) => {
            const orig = endpointOrigPaths[index];
            return orig ? e?.files.find((f) => f.path === orig)?.componentId : undefined;
          });
          const presentIds = ids.filter(Boolean);
          if (new Set(presentIds).size > 1) {
            const origSpellings = [...new Set(endpointOrigPaths.filter((p): p is string => Boolean(p)))];
            const caseOnlyLegacy = origSpellings.length > 1 && new Set(origSpellings.map((p) => pathFoldKey(p))).size === 1;
            identityBlock = caseOnlyLegacy
              ? `These spellings (${origSpellings.join(", ")}) are tracked as two different files, so cAdtree will not merge their histories automatically. Use "Export a copy" or "Create design case" from that version to get the older file.`
              : 'Different files use this path in these versions. This is not supported.';
            identityBlockKind = 'separate-identities';
          }
          for (let i = 0; i < endpoints.length; i++) {
            const componentId = ids[i];
            if (!componentId) continue;
            if (endpoints.some((e, j) => {
              const expectedPath = endpointOrigPaths[j];
              return e?.files.some((f) => f.componentId === componentId && f.path !== expectedPath);
            })) {
              identityBlock = mode === 'revert' ? 'This file was renamed since that version. Bringing back cannot undo renames yet. Export that version, or create a design case from it, to get the older file.' : 'This file has different names in these versions, so it is blocked; no file name is guessed.';
              identityBlockKind = 'renamed';
            }
          }
        }
      }
      return {
        entry: "file" as const,
        identityBlock,
        ...(identityBlockKind ? { identityBlockKind } : {}),
        path,
        base: b,
        source: s,
        destination: d,
        sourceChange: changes.get(path) ?? null,
        kind: sameFile(s, b)
          ? "no-source-change"
          : sameFile(s, d)
            ? "already-matches"
            : sameFile(d, b)
              ? "available"
              : "conflict",
      };
    });
    rows.push(
      ...folderRows(
        mappedBaseManifest,
        mappedSourceManifest,
        destination.manifest,
        {
          ...destination,
          manifest: {
            ...destination.manifest,
            directories: [...new Set(destination.manifest.directories)],
          },
        },
        rows,
      ),
    );
    const allSourceFilesMatchDest =
      sourceFiles.size === destinationFiles.size &&
      [...sourceFiles.entries()].every(([p, sf]) => {
        const df = destinationFiles.get(p);
        return Boolean(df && sameBytes(sf, df));
      });
    const mappedSourceDirSet = new Set(sourceDirs);
    const destDirSet = new Set(destination.manifest.directories);
    const allDirsMatch =
      mappedSourceDirSet.size === destDirSet.size &&
      [...mappedSourceDirSet].every((d) => destDirSet.has(d));
    const snapshotsMatchExceptSpelling =
      endpointCollisions.length === 0 &&
      deferredClashes.length === 0 &&
      allSourceFilesMatchDest &&
      allDirsMatch;
    return {
      status: "available",
      context: {
        mode,
        projectId: state.project.projectId,
        destinationBranchId,
        base,
        source,
        destination,
        baseViaCopy,
        sourceCaseName: state.branches.find(
          (branch) => branch.branchId === source.manifest.branchId,
        )?.name,
        rows,
        snapshotsMatchExceptSpelling,
        ...(endpointCollisions.length ? { endpointCollisions: [...new Set(endpointCollisions)] } : {}),
        ...(endpointBlockerItems.length ? { endpointBlockerItems } : {}),
        ...(deferredClashes.length ? { deferredClashes } : {}),
        ...(spellingDiffsMap.size ? { spellingDiffs: [...spellingDiffsMap.values()].sort((a, b) => a.diskPath.localeCompare(b.diskPath)) } : {}),
      },
    };
  } catch (error) {
    return {
      status: "unavailable",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Refuses before the first write what would otherwise stop halfway through it. */
function tooLongBlocker(
  workingAddress: string | undefined,
  files: string[],
  folders: Iterable<string>,
  wayOut: string,
): string | undefined {
  const [longest, ...rest] = unwritablePaths(workingAddress, files, folders);
  if (!longest) return undefined;
  const more = rest.length
    ? ` ${rest.length} more ${rest.length === 1 ? "path is" : "paths are"} also too long.`
    : "";
  // Removals count too: putting one back after a stopped operation is a write.
  return `"${longest.path}" has a full path of ${longest.length} characters, longer than the ${longest.max} this computer can write.${more} cAdtree only changes what it can write back, so nothing was changed. ${wayOut}`;
}
const SHORTER_HOME = "move your cAdtree home closer to the drive";

/** An explicit, ephemeral plan. Unresolved choices retain Destination provisionally.
 * No filesystem access, mutation, durable provenance or authorization for working edits. */
export function buildApplyPreview(
  context: ApplyPreviewContext,
  choices: Record<string, PreviewChoice>,
  reason: string,
  workingAddress?: string,
): ApplyPreviewPlan {
  const result = new Map(
    context.destination.manifest.files.map((file) => [file.path, { ...file }]),
  );
  const actions: PreviewAction[] = [];
  const blockerItems: PlanBlocker[] = [];
  const pushBlocker = (code: PlanBlockerCode, message: string) => {
    blockerItems.push({ code, message });
  };
  const isFolder = (row: PreviewFileRow) => row.entry === "folder";
  const selectable = new Map(
    context.rows
      .filter((row) => row.kind === "available" || row.kind === "conflict")
      .map((row) => [row.path, row]),
  );
  const keptFolders = new Set(
    context.rows
      .filter((row) => isFolder(row) && row.kind === "kept-holds-files")
      .map((row) => row.path),
  );
  const folderActions: PreviewFolderAction[] = [];
  for (const [path, choice] of Object.entries(choices).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (!choice.selected) continue;
    if (keptFolders.has(path)) {
      pushBlocker("folder-kept", `${path}: ${FOLDER_KEPT_MESSAGE}; untick it.`);
      continue;
    }
    const row = selectable.get(path);
    if (row && isFolder(row)) {
      if (choice.decision !== "use-source") {
        pushBlocker("other", `Select the source state explicitly for ${path}.`);
        continue;
      }
      folderActions.push({
        path,
        operation: row.sourceChange === "added" ? "create" : "remove",
        sourceChange: row.sourceChange as "added" | "deleted",
      });
      continue;
    }
    if (
      !row ||
      !["unresolved", "keep-destination", "use-source"].includes(
        choice.decision,
      )
    ) {
      pushBlocker("other", `Invalid source-change selection: ${path}`);
      continue;
    }
    if (row.kind === "available" && choice.decision !== "use-source") {
      pushBlocker("other", `Select the source state explicitly for ${path}.`);
      continue;
    }
    const operation =
      choice.decision === "unresolved"
        ? "unresolved"
        : choice.decision === "keep-destination"
          ? "keep"
          : row.source
            ? row.destination
              ? "replace"
              : "add"
            : "delete";
    if (row.identityBlock && choice.decision !== 'keep-destination') {
      pushBlocker("identity", `${path}: ${row.identityBlock}`);
      continue;
    }
    const after =
      choice.decision === "use-source" ? row.source : row.destination;
    if (choice.decision === "use-source") {
      if (row.source) result.set(path, { ...row.source });
      else result.delete(path);
    }
    actions.push({
      path,
      sourceChange: row.sourceChange!,
      decision: choice.decision,
      operation,
      base: copyFile(row.base),
      source: copyFile(row.source),
      before: copyFile(row.destination),
      after: copyFile(after),
    });
  }
  const unresolvedPaths = actions
    .filter((action) => action.decision === "unresolved")
    .map((action) => action.path);
  // Result folders = destination folders + selected created folders + the parents
  // that result files and created folders need - selected removed folders. A
  // selected removal whose folder still has a result file or a surviving result
  // subfolder below it is a blocker: cAdtree never deletes a folder that is not
  // empty in the result (the source deletes files only when they are selected).
  const directories = new Set(context.destination.manifest.directories);
  const collisions: string[] = [...(context.endpointCollisions ?? [])];
  const caseClashInput: string[] = [];
  const created = folderActions.filter((a) => a.operation === "create");
  const removed = new Set(
    folderActions.filter((a) => a.operation === "remove").map((a) => a.path),
  );
  try {
    for (const action of created) directories.add(action.path);
    for (const path of [
      ...result.keys(),
      ...created.map((action) => action.path),
    ]) {
      const segments = splitAndValidatePath(path);
      for (let i = 1; i < segments.length; i++)
        directories.add(segments.slice(0, i).join("/"));
    }
    for (const path of removed) {
      splitAndValidatePath(path);
      const prefix = `${path}/`;
      if (
        [...result.keys()].some((file) => file.startsWith(prefix)) ||
        [...directories].some((dir) => dir.startsWith(prefix) && !removed.has(dir))
      )
        pushBlocker("folder-kept", `${path}: ${FOLDER_KEPT_MESSAGE}; untick it.`);
    }
    caseClashInput.push(...directories);
    for (const path of removed) directories.delete(path);
    for (const path of result.keys())
      if (directories.has(path))
        collisions.push(`File/directory path collision at "${path}".`);
    // A file being replaced by a folder of the same name (or vice versa, even
    // differing only in capitals) cannot run in the current write order (folders
    // are created before file deletes, and files are written before folder removals).
    const destFileKeys = new Map(
      context.destination.manifest.files.map((file) => [pathFoldKey(file.path), file.path]),
    );
    const destDirKeys = new Map(
      context.destination.manifest.directories.map((dir) => [pathFoldKey(dir), dir]),
    );
    for (const dir of caseClashInput) {
      const fileHit = destFileKeys.get(pathFoldKey(dir));
      if (fileHit)
        collisions.push(`File/directory path collision between file "${fileHit}" and folder "${dir}".`);
    }
    for (const file of result.keys()) {
      const dirHit = destDirKeys.get(pathFoldKey(file));
      if (dirHit)
        collisions.push(`File/directory path collision between folder "${dirHit}" and file "${file}".`);
    }
    if (context.deferredClashes?.length) {
      const selectedKeys = new Set<string>();
      for (const [path, choice] of Object.entries(choices)) {
        if (!choice.selected || choice.decision !== "use-source") continue;
        selectedKeys.add(pathFoldKey(path));
        const segs = path.split("/");
        for (let i = 1; i < segs.length; i++) selectedKeys.add(pathFoldKey(segs.slice(0, i).join("/")));
      }
      for (const a of actions) {
        if (a.operation === "add" || a.operation === "replace" || a.operation === "delete") {
          selectedKeys.add(pathFoldKey(a.path));
          const segs = a.path.split("/");
          for (let i = 1; i < segs.length; i++) selectedKeys.add(pathFoldKey(segs.slice(0, i).join("/")));
        }
      }
      for (const fa of folderActions) {
        selectedKeys.add(pathFoldKey(fa.path));
        const segs = fa.path.split("/");
        for (let i = 1; i < segs.length; i++) selectedKeys.add(pathFoldKey(segs.slice(0, i).join("/")));
      }
      for (const clash of context.deferredClashes) {
        if (selectedKeys.has(pathFoldKey(clash.filePath)) || selectedKeys.has(pathFoldKey(clash.folderPath))) {
          collisions.push(clash.message);
        }
      }
    }
    if (!context.endpointCollisions?.length) {
      collisions.push(
        ...checkCaseInsensitiveCollisions([...result.keys(), ...caseClashInput]),
      );
    }
  } catch (error) {
    collisions.push(error instanceof Error ? error.message : String(error));
  }
  const activeActions = actions.filter((action) =>
    ["add", "replace", "delete"].includes(action.operation),
  );
  const activeActionPaths = new Set(activeActions.map((a) => a.path));
  const actionByPath = new Map(actions.map((a) => [a.path, a]));
  const fileRowByPath = new Map(
    context.rows.filter((row) => row.entry === "file").map((row) => [row.path, row]),
  );
  const preCheckBlocked = Boolean(
    context.endpointCollisions?.length || collisions.length || unresolvedPaths.length,
  );
  const keptSpellings: KeptSpelling[] = (context.spellingDiffs ?? []).map((diff) => {
    if (diff.entry === "folder") return { ...diff, outcome: "folder-kept" as const };
    const row = fileRowByPath.get(diff.diskPath);
    const action = actionByPath.get(diff.diskPath);
    if (row?.identityBlock) return { ...diff, outcome: "blocked" as const };
    if (activeActionPaths.has(diff.diskPath)) {
      return { ...diff, outcome: preCheckBlocked ? ("blocked" as const) : ("updated" as const) };
    }
    if (action?.operation === "unresolved") {
      return { ...diff, outcome: "needs-decision" as const };
    }
    if (row && sameBytes(row.source, row.destination)) {
      return { ...diff, outcome: "matches" as const };
    }
    if (row?.kind === "no-source-change") {
      return { ...diff, outcome: "changed-here-only" as const };
    }
    return { ...diff, outcome: "unselected" as const };
  });
  const version = formatRevisionNumber(context.source.manifest.displayNumber);
  const from =
    context.mode === "revert" ? version : (context.sourceCaseName ?? version);
  if (!folderActions.length && !activeActions.length) {
    const hasUntickedSelectable = context.rows.some(
      (row) => row.kind === "available" || row.kind === "conflict",
    );
    const fullMatch =
      Boolean(context.snapshotsMatchExceptSpelling) &&
      keptSpellings.length > 0 &&
      keptSpellings.every((s) => s.outcome === "matches" || s.outcome === "folder-kept");
    if (fullMatch && !hasUntickedSelectable) {
      pushBlocker(
        "spelling-only",
        `Contents already match ${from}; only capital letters differ. Nothing was changed and the names on disk stay. To change only the capital letters, rename them in your file manager.`,
      );
    } else {
      pushBlocker("nothing-selected", "Select at least one source change to preview.");
    }
  }
  if (unresolvedPaths.length)
    pushBlocker(
      "unresolved-conflict",
      "Resolve every selected conflict before this preview can be ready.",
    );
  if (context.endpointBlockerItems?.length) {
    const seenMsg = new Set<string>();
    for (const item of context.endpointBlockerItems) {
      if (seenMsg.has(item.message)) continue;
      seenMsg.add(item.message);
      blockerItems.push(item);
    }
  } else if (context.endpointCollisions?.length) {
    for (const message of context.endpointCollisions) pushBlocker("collision", message);
  } else if (collisions.length) {
    const code: PlanBlockerCode = collisions.some((c) => /File\/directory path collision/.test(c))
      ? "file-folder-clash"
      : "collision";
    pushBlocker(
      code,
      "Resolve file/directory path collisions; this result cannot be marked ready.",
    );
  }
  // Every written or removed path, since undoing a stopped write writes it back.
  const changed = actions.filter(
    (action) => action.operation !== "keep" && action.operation !== "unresolved",
  );
  const madeFolders = new Set(folderActions.map((action) => action.path));
  const hadFolders = new Set(context.destination.manifest.directories);
  for (const action of changed) {
    if (action.operation !== "add") continue;
    const segments = action.path.split("/");
    for (let i = 1; i < segments.length; i++) {
      const parent = segments.slice(0, i).join("/");
      if (!hadFolders.has(parent)) madeFolders.add(parent);
    }
  }
  const tooLong = tooLongBlocker(
    workingAddress,
    changed.map((action) => action.path),
    madeFolders,
    context.mode === "revert"
      ? `Use "Export a copy" to put ${version} in a folder with a shorter path, or ${SHORTER_HOME}.`
      : `Untick what is too long to copy the rest, or ${SHORTER_HOME}.`,
  );
  if (tooLong) pushBlocker("path-too-long", tooLong);
  const blockers = blockerItems.map((b) => b.message);
  const finalKeptSpellings: KeptSpelling[] = keptSpellings.map((item) =>
    item.outcome === "updated" && blockers.length > 0
      ? { ...item, outcome: "blocked" as const }
      : item,
  );
  return {
    mode: context.mode,
    projectId: context.projectId,
    sourceRevisionId: context.source.manifest.revisionId,
    destinationRevisionId: context.destination.manifest.revisionId,
    baseRevisionId: context.base.manifest.revisionId,
    destinationBranchId: context.destinationBranchId,
    reason,
    actions,
    folderActions,
    resultFiles: [...result.values()].sort((a, b) =>
      a.path.localeCompare(b.path),
    ),
    resultDirectories: [...directories].sort(),
    unresolvedPaths,
    collisions: [...new Set(collisions)],
    keptSpellings: finalKeptSpellings,
    blockers,
    blockerItems,
    ready: blockers.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Replace plans: Discard (and, later, Get this version)
// ---------------------------------------------------------------------------

/**
 * Operations that make selected working paths match a saved revision without
 * saving: "discard" (target = the branch's latest revision) and, later,
 * "restore-file" (one file from an older revision). They reuse the Apply records,
 * staging, events and recovery, but their plan starts from the CURRENT working
 * bytes (a full-hash scan), not from a manifest.
 */
export type ReplaceMode = "discard" | "restore-file";
export const isReplaceMode = (mode: unknown): mode is ReplaceMode =>
  mode === "discard" || mode === "restore-file";

/**
 * A replace plan in the Apply record shape: base = before = the current working
 * file (null if it is missing), source = after = the target revision's file (null
 * if the target does not have it), decision "use-source". `sourceRevisionId` is
 * the target; `destinationRevisionId` and `baseRevisionId` are the branch's
 * latest saved revision. Folder actions: "create" for a folder the target has and
 * the working folder lacks (missing parents of written files included), "remove"
 * for one the working folder has and the target lacks.
 */
export interface ReplacePlan {
  mode: ReplaceMode;
  projectId: string;
  sourceRevisionId: string;
  destinationRevisionId: string;
  baseRevisionId: string;
  destinationBranchId: string;
  reason: string;
  actions: PreviewAction[];
  folderActions: PreviewFolderAction[];
  /**
   * Get this version: the component of the file in the target revision, when
   * component tracking has evidence for it (capture keeps this identity).
   */
  componentId?: string;
  /** Files and folders whose capital letters differ from the spelling kept on disk. */
  keptSpellings: KeptSpelling[];
  /** Set when something this plan needs could not be read, so no change is planned for it. */
  unread?: true;
  blockers: string[];
  blockerItems: PlanBlocker[];
  ready: boolean;
}

/**
 * Discard / Get this version refused because the working files no longer match
 * the plan the user confirmed (or something appeared in a folder it removes).
 * Nothing was changed; the caller builds a fresh plan and asks again. UI code
 * recognises it with `instanceof`, never by its text.
 */
export class ReplacePlanChangedError extends Error {
  constructor(paths: readonly string[] = []) {
    super(
      paths.length
        ? `Changes differ from what you saw: ${paths.join(", ")}. Review again. Nothing was changed.`
        : "Changes differ from what you saw; review again. Nothing was changed.",
    );
    this.name = "ReplacePlanChangedError";
  }
}

const sameBytes = (a: FileEntry | null, b: FileEntry | null) =>
  a && b ? a.sha256 === b.sha256 && a.size === b.size : a === b;
const isBelow = (path: string, folder: string) => path.startsWith(`${folder}/`);
const related = (a: string, b: string) =>
  a === b || isBelow(a, b) || isBelow(b, a);

/**
 * Read-only. Builds the plan that makes each selected path (a file or a folder;
 * a folder brings everything below it that differs) match `targetRevisionId`.
 * `scan` must be a full-hash scan of the branch's working folder that keeps OS
 * clutter (see `scanForReplace`), so clutter inside a folder being removed is
 * moved to the kept copy instead of being left behind or deleted. Unselected
 * unsaved changes are not part of the plan and never block it. What the scan
 * could not read is unknown, never absent: nothing is planned for it, and it
 * stops the plan when the selection or a change touches it.
 */
export function buildReplacePlan(
  state: VaultState,
  scan: ScanResult,
  targetRevisionId: string,
  paths: readonly string[],
  mode: ReplaceMode = "discard",
  workingAddress?: string,
): ReplacePlan {
  const blockerItems: PlanBlocker[] = [];
  const pushBlocker = (code: PlanBlockerCode, message: string) => {
    blockerItems.push({ code, message });
  };
  const blockedPaths = new Set<string>();
  const branchId = scan.branchId;
  let baselineId = "";
  const fileActions = new Map<string, PreviewAction>();
  const creates = new Set<string>();
  const removes = new Set<string>();
  let componentId: string | undefined;
  let unread = false;
  let workingFilesRef = new Map<string, FileEntry>();
  let mappedTargetFilesRef = new Map<string, FileEntry>();
  const keptSpellingsMap = new Map<string, SpellingDiff>();
  const spellingOnlyBlockers: PlanBlocker[] = [];
  const plainSameBlockers: PlanBlocker[] = [];
  const recordDiffs = (diffs: SpellingDiff[]) => {
    for (const diff of diffs) {
      keptSpellingsMap.set(`${diff.entry}\0${diff.diskPath}\0${diff.wantedPath}`, diff);
    }
  };
  const errorPaths = new Set(scan.errors.map((error) => error.path));
  const notRead = (path: string) => errorPaths.has(path) || isUnread(path, scan.errors);
  const cantRead = (error: ScanErrorEntry) => `Can't read ${shownPath(error.path)}: ${error.error}`;
  try {
    if (!isReplaceMode(mode)) throw new TypedBlockerError("other", `Unknown replace mode "${String(mode)}".`);
    const identityBlock = componentWriteBlock(state);
    if (identityBlock) throw new TypedBlockerError("identity", identityBlock);
    const baseline = getBranchBaseline(state, branchId);
    if (!baseline)
      throw new TypedBlockerError("other", "This case has no saved version yet, so there is nothing to go back to.");
    baselineId = baseline.revisionId;
    if (scan.baselineRevisionId !== baseline.revisionId)
      throw new TypedBlockerError("other", "Changes differ from what you saw; review again.");
    if (mode === "discard" && targetRevisionId !== baseline.revisionId)
      throw new TypedBlockerError("other", "Discard goes back to the latest saved version of this case only.");
    const endpoint = comparisonEndpoint(state, targetRevisionId);
    if (endpoint.status !== "available")
      throw new TypedBlockerError("other", `The saved version is unavailable. ${endpoint.reason}`);
    const target = endpoint.revision.manifest;
    const rootError = scan.errors.find((error) => error.path === ".");
    if (rootError) {
      unread = true;
      throw new TypedBlockerError("unread", cantRead(rootError));
    }
    const workingFiles = new Map<string, FileEntry>(
      [...scan.added, ...scan.modified.map((m) => m.current), ...scan.unchanged].map(
        (file) => [file.path, file],
      ),
    );
    workingFilesRef = workingFiles;
    const workingDirs = new Set(scan.directories);
    const workingFileKeys = new Map([...workingFiles.keys()].map((p) => [pathFoldKey(p), p]));
    const workingDirKeys = new Map([...workingDirs].map((p) => [pathFoldKey(p), p]));
    const unreadablePaths = scan.errors
      .filter((error) => error.unreadable && error.path !== ".")
      .map((error) => error.path);
    const allWorkingPaths = [...workingFiles.keys(), ...workingDirs, ...unreadablePaths];
    const targetFiles = new Map(target.files.map((file) => [file.path, file]));
    const targetDirs = new Set(target.directories);
    const targetFileKeys = new Map([...targetFiles.keys()].map((p) => [pathFoldKey(p), p]));
    const targetDirKeys = new Map([...targetDirs].map((p) => [pathFoldKey(p), p]));
    const collisionMsg = (where: string, first: string, second: string) =>
      `Both "${first}" and "${second}" exist in ${where}. cAdtree cannot tell which one you meant, so nothing was changed.`;
    const clashMsg = (filePath: string, folderPath: string) =>
      `File/directory path collision between file "${filePath}" and folder "${folderPath}".`;
    const requestedKeys = paths.map((p) => pathFoldKey(p));
    const touchesSelection = (candidate: string) => {
      const ck = pathFoldKey(candidate);
      return requestedKeys.some((rk) => ck === rk || ck.startsWith(`${rk}/`) || rk.startsWith(`${ck}/`));
    };
    const workingCollisions = findCaseCollisions(allWorkingPaths).filter(
      (c) => touchesSelection(c.first) || touchesSelection(c.second),
    );
    const targetCollisions = findCaseCollisions([...targetFiles.keys(), ...targetDirs]).filter(
      (c) => touchesSelection(c.first) || touchesSelection(c.second),
    );
    if (workingCollisions.length || targetCollisions.length) {
      for (const c of workingCollisions)
        pushBlocker("collision", collisionMsg("your working folder", c.first, c.second));
      for (const c of targetCollisions)
        pushBlocker("collision", collisionMsg("that saved version", c.first, c.second));
      throw new TypedBlockerError("collision", blockerItems[0].message);
    }
    const workingIndex = buildSpellingIndex(allWorkingPaths);
    const mapToWorking = (raw: string, entry: "file" | "folder") => {
      const res = resolveToExistingSpelling(raw, workingIndex, entry);
      if (res.ambiguous) {
        const parent = res.ambiguous.parent;
        const first = parent ? `${parent}/${res.ambiguous.names[0]}` : res.ambiguous.names[0];
        const second = parent ? `${parent}/${res.ambiguous.names[1]}` : res.ambiguous.names[1];
        throw new TypedBlockerError("collision", collisionMsg("your working folder", first, second));
      }
      return res;
    };
    const mappedTargetFiles = new Map<string, FileEntry>();
    const targetFileDiffs = new Map<string, SpellingDiff[]>();
    const targetOrigByMapped = new Map<string, string>();
    for (const file of target.files) {
      const fKey = pathFoldKey(file.path);
      if (workingDirKeys.has(fKey)) {
        const hitDir = workingDirKeys.get(fKey)!;
        if (touchesSelection(file.path) || touchesSelection(hitDir)) {
          blockedPaths.add(file.path);
          blockedPaths.add(hitDir);
          pushBlocker("file-folder-clash", clashMsg(file.path, hitDir));
        }
        mappedTargetFiles.set(file.path, file);
        targetOrigByMapped.set(file.path, file.path);
        continue;
      }
      const res = mapToWorking(file.path, "file");
      mappedTargetFiles.set(res.path, { ...file, path: res.path });
      targetOrigByMapped.set(res.path, file.path);
      if (res.diffs.length) targetFileDiffs.set(res.path, res.diffs);
    }
    mappedTargetFilesRef = mappedTargetFiles;
    const mappedTargetDirs = new Set<string>();
    const targetDirDiffs = new Map<string, SpellingDiff[]>();
    for (const dir of target.directories) {
      const dKey = pathFoldKey(dir);
      if (workingFileKeys.has(dKey)) {
        const hitFile = workingFileKeys.get(dKey)!;
        if (touchesSelection(dir) || touchesSelection(hitFile)) {
          blockedPaths.add(dir);
          blockedPaths.add(hitFile);
          pushBlocker("file-folder-clash", clashMsg(hitFile, dir));
        }
        mappedTargetDirs.add(dir);
        continue;
      }
      const res = mapToWorking(dir, "folder");
      mappedTargetDirs.add(res.path);
      if (res.diffs.length) targetDirDiffs.set(res.path, res.diffs);
    }
    // Untracked clutter and lock files follow the scan's rule; a file either version holds is tracked.
    const blocking = partitionSystemErrors(
      scan.errors,
      [...workingFiles.values()],
      new Set([...baseline.files, ...target.files].map((file) => file.path)),
    ).errors;
    const addFile = (path: string, explicit: boolean) => {
      if (fileActions.has(path) || notRead(path)) return;
      const before = workingFiles.get(path) ?? null;
      const after = mappedTargetFiles.get(path) ?? null;
      const diffs = targetFileDiffs.get(path);
      if (diffs?.length) recordDiffs(diffs);
      if (sameBytes(before, after)) {
        if (explicit) {
          if (diffs?.length) {
            const orig = targetOrigByMapped.get(path) ?? path;
            spellingOnlyBlockers.push({
              code: "spelling-only",
              message:
                mode === "restore-file"
                  ? `"${path}" already matches the contents of "${orig}" in that version; only capital letters differ. Nothing was changed and the name on disk stays. Rename "${path}" to "${orig}" in your file manager if you want that spelling.`
                  : `"${path}" was saved as "${orig}". The contents already match, so nothing needs to be written and the name on disk stays. To match the saved spelling, rename it in your file manager. To keep this spelling, save a version.`,
            });
          } else {
            plainSameBlockers.push({
              code: "no-change",
              message:
                mode === "restore-file"
                  ? `${path} already matches that version.`
                  : `${path} has no unsaved change.`,
            });
          }
        }
        return;
      }
      fileActions.set(path, {
        path,
        sourceChange: !before ? "added" : !after ? "deleted" : "modified",
        decision: "use-source",
        operation: after ? (before ? "replace" : "add") : "delete",
        base: copyFile(before),
        source: copyFile(after),
        before: copyFile(before),
        after: copyFile(after),
      });
    };
    const requestedPaths = new Set<string>();
    if (mode === "restore-file") {
      // Get this version puts one file back; it never removes anything.
      if (paths.length !== 1) throw new TypedBlockerError("other", "Get this version takes one file.");
      const [requested] = paths;
      splitAndValidatePath(requested);
      if (!targetFiles.has(requested))
        throw new TypedBlockerError("other", `That version has no file at ${requested}.`);
      const reqKey = pathFoldKey(requested);
      if (workingDirKeys.has(reqKey)) {
        const hitDir = workingDirKeys.get(reqKey)!;
        blockedPaths.add(requested);
        blockedPaths.add(hitDir);
        throw new TypedBlockerError("file-folder-clash", clashMsg(requested, hitDir));
      }
      const reqSegs = requested.split("/");
      for (let i = 1; i < reqSegs.length; i++) {
        const parent = reqSegs.slice(0, i).join("/");
        const hitFile = workingFileKeys.get(pathFoldKey(parent));
        if (hitFile) {
          blockedPaths.add(requested);
          blockedPaths.add(hitFile);
          throw new TypedBlockerError("file-folder-clash", clashMsg(hitFile, parent));
        }
      }
      const resolved = mapToWorking(requested, "file");
      const diskPath = resolved.path;
      if (resolved.diffs.length) recordDiffs(resolved.diffs);
      try {
        componentId = restoredComponent(state, target.revisionId, baseline.revisionId, requested, diskPath);
      } catch (err) {
        blockedPaths.add(diskPath);
        throw err;
      }
      // The same component already put back at another path (and still there,
      // unchanged) would give two files one identity at the next save.
      const elsewhere = componentId
        ? (state.applicationOperations ?? []).flatMap((op) => {
            const plan = op.record?.plan;
            const action = plan?.actions.find((a) => a.after);
            const current = action && workingFiles.get(action.path);
            return op.status === "done" &&
              op.destinationBranchId === branchId &&
              plan?.mode === "restore-file" &&
              plan.componentId === componentId &&
              plan.destinationRevisionId === baseline.revisionId &&
              pathFoldKey(action!.path) !== pathFoldKey(diskPath) &&
              (notRead(action!.path) || (current && sameBytes(current, action!.after)))
              ? [action!.path]
              : [];
          })
        : [];
      if (elsewhere.length && notRead(elsewhere[0])) {
        unread = true;
        blockedPaths.add(diskPath);
        throw new TypedBlockerError("unread", `Can't read ${elsewhere[0]}, which may already hold this file.`);
      }
      if (elsewhere.length) {
        blockedPaths.add(diskPath);
        throw new TypedBlockerError("identity", `This file is already back as ${elsewhere[0]}. Save or discard that first.`);
      }
      requestedPaths.add(diskPath);
    } else {
      for (const raw of paths) {
        if (notRead(raw)) {
          requestedPaths.add(raw);
          continue;
        }
        splitAndValidatePath(raw);
        const rKey = pathFoldKey(raw);
        const isWFile = workingFileKeys.has(rKey);
        const isWDir = workingDirKeys.has(rKey);
        const isTFile = targetFileKeys.has(rKey);
        const isTDir = targetDirKeys.has(rKey);
        if ((isWFile && isTDir) || (isWDir && isTFile) || (isWFile && isWDir)) {
          const hitFile = workingFileKeys.get(rKey) ?? targetFileKeys.get(rKey) ?? raw;
          const hitDir = workingDirKeys.get(rKey) ?? targetDirKeys.get(rKey) ?? raw;
          blockedPaths.add(hitFile);
          blockedPaths.add(hitDir);
          pushBlocker("file-folder-clash", clashMsg(hitFile, hitDir));
          continue;
        }
        const entryKind: "file" | "folder" =
          workingDirs.has(raw) || targetDirs.has(raw) ? "folder" : "file";
        const resolved = mapToWorking(raw, entryKind);
        if (resolved.diffs.length) recordDiffs(resolved.diffs);
        requestedPaths.add(resolved.path);
      }
    }
    const sortedPaths = [...requestedPaths].sort();
    for (const path of sortedPaths) {
      if (notRead(path)) continue;
      splitAndValidatePath(path);
      const isFile = workingFiles.has(path) || mappedTargetFiles.has(path);
      const isDir = workingDirs.has(path) || mappedTargetDirs.has(path);
      if (isFile && isDir) {
        blockedPaths.add(path);
        pushBlocker("file-folder-clash", `File/folder clash at "${path}".`);
        continue;
      }
      if (isFile) {
        addFile(path, true);
        continue;
      }
      const inWorking = workingDirs.has(path),
        inTarget = mappedTargetDirs.has(path);
      if (!inWorking && !inTarget) {
        pushBlocker("other", `Nothing to discard at ${path}.`);
        continue;
      }
      const dirDiffs = targetDirDiffs.get(path);
      if (dirDiffs?.length) recordDiffs(dirDiffs);
      // The folder itself if it differs, and everything below it that differs
      // (folders on one side only, files that differ), OS clutter included.
      let differs = inWorking !== inTarget;
      let hadSpellingOnly = Boolean(dirDiffs?.length);
      if (inWorking && !inTarget) removes.add(path);
      if (inTarget && !inWorking) creates.add(path);
      for (const dir of new Set([...workingDirs, ...mappedTargetDirs])) {
        if (!isBelow(dir, path) || notRead(dir)) continue;
        const subDiffs = targetDirDiffs.get(dir);
        if (subDiffs?.length) {
          recordDiffs(subDiffs);
          hadSpellingOnly = true;
        }
        if (workingDirs.has(dir) === mappedTargetDirs.has(dir)) continue;
        (workingDirs.has(dir) ? removes : creates).add(dir);
        differs = true;
      }
      for (const file of new Set([...workingFiles.keys(), ...mappedTargetFiles.keys()])) {
        if (!isBelow(file, path) || notRead(file)) continue;
        if (targetFileDiffs.get(file)?.length) hadSpellingOnly = true;
        if (!sameBytes(workingFiles.get(file) ?? null, mappedTargetFiles.get(file) ?? null)) differs = true;
        addFile(file, false);
      }
      if (!differs && !blocking.some((error) => isBelow(error.path, path))) {
        if (hadSpellingOnly) {
          spellingOnlyBlockers.push({
            code: "spelling-only",
            message: `Only capital letters differ in "${path}". Contents already match, so nothing needs to be written and the name on disk stays. To match the saved spelling, rename it in your file manager. To keep this spelling, save a version.`,
          });
        } else {
          plainSameBlockers.push({
            code: "no-change",
            message: `${path} has no unsaved change.`,
          });
        }
      }
    }
    // If nothing at all will be written, surface spelling-only or no-change notices.
    // When other real changes ARE planned (e.g. Discard all), let them run and list
    // the kept spellings in `plan.keptSpellings`.
    if (fileActions.size === 0 && creates.size === 0 && removes.size === 0) {
      blockerItems.push(...spellingOnlyBlockers, ...plainSameBlockers);
    } else if (mode === "restore-file") {
      blockerItems.push(...spellingOnlyBlockers, ...plainSameBlockers);
    }
    // Every missing parent of a written file or created folder is created
    // explicitly, so recovery knows exactly which folders this operation made.
    for (const path of [
      ...[...fileActions.values()].filter((a) => a.after).map((a) => a.path),
      ...creates,
    ]) {
      const segments = path.split("/");
      for (let i = 1; i < segments.length; i++) {
        const parent = segments.slice(0, i).join("/");
        const pKey = pathFoldKey(parent);
        if (workingFileKeys.has(pKey)) {
          blockedPaths.add(parent);
          pushBlocker("file-folder-clash", `File/folder clash at "${parent}".`);
        } else if (removes.has(parent)) {
          pushBlocker("folder-kept", `${parent} is removed but ${path} needs it.`);
        } else if (!workingDirs.has(parent)) {
          creates.add(parent);
        }
      }
    }
    for (const folder of creates) {
      if (workingFileKeys.has(pathFoldKey(folder))) {
        blockedPaths.add(folder);
        pushBlocker("file-folder-clash", `File/folder clash at "${folder}".`);
      }
    }
    // A folder is removed only if nothing would remain in it.
    for (const folder of removes) {
      const remains =
        [...workingFiles.keys()].some(
          (file) => isBelow(file, folder) && fileActions.get(file)?.after !== null,
        ) ||
        [...workingDirs].some((dir) => isBelow(dir, folder) && !removes.has(dir) && !notRead(dir));
      if (remains) pushBlocker("folder-kept", `${folder} still holds files that are not discarded.`);
    }
    const tooLong = tooLongBlocker(
      workingAddress,
      [...fileActions.keys()],
      [...creates, ...removes],
      mode === "discard"
        ? `Discard your other changes one file at a time, or ${SHORTER_HOME}.`
        : `Use "Export a copy" to put that version in a folder with a shorter path, or ${SHORTER_HOME}.`,
    );
    if (tooLong) pushBlocker("path-too-long", tooLong);
    // Unreadable entries block only where they touch a change or the selection.
    const touched = [...fileActions.keys(), ...creates, ...removes];
    for (const error of scan.errors) {
      const selected = blocking.includes(error) ? sortedPaths : [];
      if ([...touched, ...selected].some((path) => related(path, error.path))) {
        unread = true;
        pushBlocker("unread", cantRead(error));
      }
    }
  } catch (error) {
    const code: PlanBlockerCode = error instanceof TypedBlockerError ? error.code : "other";
    const message = error instanceof Error ? error.message : String(error);
    pushBlocker(code, message);
  }
  const actions = [...fileActions.values()].sort((a, b) => a.path.localeCompare(b.path));
  const folderActions: PreviewFolderAction[] = [
    ...[...creates].map((path) => ({ path, operation: "create" as const, sourceChange: "added" as const })),
    ...[...removes].map((path) => ({ path, operation: "remove" as const, sourceChange: "deleted" as const })),
  ].sort((a, b) => a.path.localeCompare(b.path));
  const activeActionPaths = new Set(actions.map((a) => a.path));
  const hasRealBlockers = blockerItems.some((b) => b.code !== "spelling-only" && b.code !== "no-change");
  const keptSpellings: KeptSpelling[] = [...keptSpellingsMap.values()]
    .map((diff) => {
      if (diff.entry === "folder") return { ...diff, outcome: "folder-kept" as const };
      if (
        notRead(diff.diskPath) ||
        blockedPaths.has(diff.diskPath) ||
        blockedPaths.has(diff.wantedPath) ||
        (mode === "restore-file" && hasRealBlockers)
      ) {
        return { ...diff, outcome: "blocked" as const };
      }
      if (activeActionPaths.has(diff.diskPath)) {
        return { ...diff, outcome: blockerItems.length > 0 ? ("blocked" as const) : ("updated" as const) };
      }
      if (
        sameBytes(
          workingFilesRef.get(diff.diskPath) ?? null,
          mappedTargetFilesRef.get(diff.diskPath) ?? null,
        )
      ) {
        return { ...diff, outcome: "matches" as const };
      }
      return { ...diff, outcome: "unselected" as const };
    })
    .sort((a, b) => a.diskPath.localeCompare(b.diskPath));
  if (!blockerItems.length && !actions.length && !folderActions.length)
    pushBlocker("nothing-selected", "Nothing selected to discard.");
  const seenMsg = new Set<string>();
  const uniqueItems: PlanBlocker[] = [];
  for (const item of blockerItems) {
    if (seenMsg.has(item.message)) continue;
    seenMsg.add(item.message);
    uniqueItems.push(item);
  }
  const unique = uniqueItems.map((b) => b.message);
  return {
    mode,
    projectId: state.project.projectId,
    sourceRevisionId: targetRevisionId,
    destinationRevisionId: baselineId,
    baseRevisionId: baselineId,
    destinationBranchId: branchId,
    reason: "",
    actions,
    folderActions,
    ...(componentId ? { componentId } : {}),
    keptSpellings,
    ...(unread ? { unread: true as const } : {}),
    blockers: unique,
    blockerItems: uniqueItems,
    ready: unique.length === 0,
  };
}

/**
 * Get this version: the component the file had in the target revision, checked
 * against the latest saved revision of the case. Throws (a blocker) when that
 * component now lives at another path (renamed since, beyond capital letters)
 * or another component now uses the path: identity is never guessed or swapped.
 * Undefined when there is no component evidence for the file in the target
 * (tracking off, or a revision from before it was enabled): capture then treats
 * it like any other file.
 */
function restoredComponent(
  state: VaultState,
  targetRevisionId: string,
  baselineRevisionId: string,
  targetPath: string,
  diskPath = targetPath,
): string | undefined {
  const evidence = state.components;
  if (evidence?.status !== "available") return undefined;
  const componentId = evidence.revisions[targetRevisionId]?.files.find(
    (file) => file.path === targetPath,
  )?.componentId;
  if (!componentId) return undefined;
  const current = evidence.revisions[baselineRevisionId];
  if (!current)
    throw new TypedBlockerError(
      "identity",
      "File records are unavailable for the latest saved version of this case. Export that version to get the older file.",
    );
  const diskKey = pathFoldKey(diskPath);
  const movedElsewhere = current.files.some(
    (file) => file.componentId === componentId && pathFoldKey(file.path) !== diskKey,
  );
  if (movedElsewhere)
    throw new TypedBlockerError(
      "identity",
      "This file was renamed since that version. Get this version cannot follow renames yet. Export that version, or create a design case from it, to get the older file.",
    );
  const occupant =
    current.files.find((file) => file.path === diskPath)?.componentId ??
    current.files.find((file) => pathFoldKey(file.path) === diskKey)?.componentId;
  if (occupant && occupant !== componentId) {
    const occupantPath = current.files.find((file) => file.componentId === occupant)?.path ?? diskPath;
    throw new TypedBlockerError(
      "identity",
      pathFoldKey(occupantPath) === pathFoldKey(targetPath) && occupantPath !== targetPath
        ? `These spellings ("${targetPath}" and "${occupantPath}") are tracked as two different files, so cAdtree will not merge their histories automatically. Use "Export a copy" or "Create design case" from that version to get the older file.`
        : "A different file now uses this name. Get this version cannot swap file identities yet. Export that version, or create a design case from it, to get the older file.",
    );
  }
  return componentId;
}

/**
 * The hash a replace confirmation carries. A file's modification date is left
 * out (touching a file without changing its bytes is not a different plan);
 * paths, sizes and checksums are all in.
 */
export function replacePlanHash(plan: ReplacePlan): string {
  const bytes = (file: FileEntry | null) =>
    file ? { path: file.path, size: file.size, sha256: file.sha256 } : null;
  return hashString(
    JSON.stringify({
      ...plan,
      actions: plan.actions.map((action) => ({
        ...action,
        base: bytes(action.base),
        source: bytes(action.source),
        before: bytes(action.before),
        after: bytes(action.after),
      })),
    }),
  );
}

/** True when the plan keeps something in Discarded/ (a file with unsaved bytes or a folder it removes). */
export function replaceKeepsCopy(plan: Pick<ReplacePlan, "actions" | "folderActions">): boolean {
  return (
    plan.actions.some((action) => action.before !== null) ||
    plan.folderActions.some((action) => action.operation === "remove")
  );
}
