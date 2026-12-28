import {
  applicationStagedPath, changedActions, completedFiles, isFinishedOperation,
  type ApplicationOperation,
} from "./application-records";
import { throwIfCancelled } from "./copy-service";
import type { FileSystemDirectoryAdapter } from "./fs-adapter";
import { hashStream, hashString } from "./hash";
import type { ReconstructedRevision, VaultState } from "./types";
import { isEventId } from "./ids";
import { withProjectWriterLock } from "./locks";
import { verifyStoredObject } from "./object-store";
import { openExistingVault } from "./vault-service";

interface Copy {
  path: string;
  name: string;
  sha256: string;
  size: number;
  plan: string;
}
export interface CopyReport {
  /** Eligible in a review, actually removed in a result. */
  copies: Copy[];
  kept: string[];
}

async function checkSaved(vault: FileSystemDirectoryAdapter, file: Pick<Copy, "sha256" | "size">,
  signal?: AbortSignal) {
  const result = await verifyStoredObject(vault, file.sha256, file.size, signal);
  if (!result.valid) throw new Error("A saved file is missing, damaged or unreadable.");
}

async function checkCopy(vault: FileSystemDirectoryAdapter, path: string[], file: Pick<Copy, "sha256" | "size">,
  signal?: AbortSignal) {
  const hash = await hashStream(await vault.readFileStream(path), { signal });
  if (hash.sha256 !== file.sha256 || hash.size !== file.size)
    throw new Error("A kept file differs from the recorded copy.");
}

// Only paths derived from a sealed plan can become candidates. A bad sibling
// disqualifies the entire operation, even the files already checked.
async function inspect(vault: FileSystemDirectoryAdapter, op: ApplicationOperation,
  saved: Map<string, number>, checkedObjects: Map<string, Promise<void>>, signal?: AbortSignal): Promise<CopyReport> {
  const record = op.record!;
  const report: CopyReport = { copies: [], kept: [] };
  const staged = op.events.some(event => event.kind === "staged");
  const dir = await vault.getDirectory(op.relativePath.split("/"));
  const contents = await dir.listEntries();
  if (contents.some(e => !["plan.json", "events", "before", "source", "unexpected"].includes(e.name)))
    throw new Error("Unrecognized files in the change folder.");
  if (contents.some(entry => entry.name === "unexpected"))
    report.kept.push(op.relativePath + "/unexpected/ - files kept during recovery.");
  const actions = changedActions(record);
  for (const side of ["source", "before"] as const) {
    const entries = contents.some(e => e.name === side)
      ? await (await dir.getDirectory([side])).listEntries() : [];
    const names = new Set(entries.filter(e => e.kind === "file").map(e => e.name));
    if (names.size !== entries.length) throw new Error("Unrecognized folder among kept files.");
    for (const [index, action] of actions.entries()) {
      throwIfCancelled(signal);
      const file = side === "source" ? action.after : action.before;
      if (!file) continue;
      const path = applicationStagedPath(op.destinationBranchId, op.operationId, side, index);
      const present = names.delete(path.at(-1)!);
      if (present && record.schemaVersion === 2 && (side === "source" || record.beforeObjects![index]))
        throw new Error("A file was found where this change recorded no copy.");
      const inVersion = saved.get(file.sha256) === file.size;
      // After cleanup or a Drive restore the saved object can be the sole copy.
      // A recovery before staging may never have made a previous-file copy.
      if (inVersion) {
        const key = file.sha256 + ":" + file.size;
        if (!checkedObjects.has(key)) checkedObjects.set(key, checkSaved(vault, file, signal));
        await checkedObjects.get(key);
      }
      else if (side === "source" || record.beforeObjects?.[index])
        throw new Error("The saved version for a file is missing.");
      if (!present) {
        if (!inVersion && staged) throw new Error("A copy of unsaved work is missing.");
        continue;
      }
      await checkCopy(vault, path, file, signal);
      if (!inVersion) {
        report.kept.push(file.path + " - these bytes are not in a saved version.");
        continue;
      }
      report.copies.push({ name: file.path, path: path.join("/"), sha256: file.sha256,
        size: file.size, plan: record.checksum });
    }
    if (names.size) throw new Error("Unrecognized files among the kept copies.");
  }
  return report;
}

const reason = (error: unknown) => error instanceof Error ? error.message : "Could not check the files.";

async function readProject(vault: FileSystemDirectoryAdapter, projectId: string) {
  const state = await openExistingVault(vault);
  if (state.project.projectId !== projectId) throw new Error("The project changed.");
  return state;
}

export async function reviewCopies(vault: FileSystemDirectoryAdapter, projectId: string,
  signal?: AbortSignal, progress?: (message: string) => void): Promise<CopyReport> {
  return scanCopies(vault, await readProject(vault, projectId), signal, progress);
}

async function scanCopies(vault: FileSystemDirectoryAdapter, state: VaultState,
  signal?: AbortSignal, progress?: (message: string) => void): Promise<CopyReport> {
  const saved = completedFiles(state);
  const checkedObjects = new Map<string, Promise<void>>();
  const report: CopyReport = { copies: [], kept: [] };
  const operations = state.applicationOperations ?? [];
  throwIfCancelled(signal);
  const damaged = state.corruptedRecords.filter(r => r.recordPath.startsWith("completed/"));
  if (damaged.length) {
    // A valid completion with no manifest is also reported against its marker.
    const verified = new Set(state.revisions.map(r => "completed/" + r.completion.revisionId + ".done.json"));
    report.kept = damaged.map(r => verified.has(r.recordPath)
      ? "A saved version is missing its file list: revisions/" + r.revisionId + ".manifest.json"
      : "A saved version has a damaged or unreadable completion record: " + r.recordPath);
    return report;
  }
  for (const [i, op] of operations.entries()) {
    progress?.(`Checking change ${i + 1} of ${operations.length}`);
    throwIfCancelled(signal);
    if (!op.record || !isFinishedOperation(op)) {
      report.kept.push(op.relativePath + (op.error ? " - damaged records." : " - unfinished change."));
      continue;
    }
    const branch = state.branches.find(b => b.branchId === op.destinationBranchId);
    if (!isEventId(op.operationId) || !branch ||
        state.damagedBranchHeads[op.destinationBranchId] || state.competingHeads[op.destinationBranchId]?.length) {
      report.kept.push(op.relativePath + " - the change or its case could not be verified.");
      continue;
    }
    try {
      if (!branch.isMain && !await vault.hasFile(["branches", branch.branchId + ".branch.json"])) {
        report.kept.push(op.relativePath + " - cleanup cannot verify this older case format.");
        continue;
      }
      const checked = await inspect(vault, op, saved, checkedObjects, signal);
      report.copies.push(...checked.copies);
      report.kept.push(...checked.kept);
    } catch (error) {
      throwIfCancelled(signal);
      report.kept.push(op.relativePath + " - " + reason(error));
    }
  }
  return report;
}

// Compare with the verified records from this lock acquisition. Equality pins
// every field, including IDs, checksums and the exact terminal event chain.
async function unchanged(vault: FileSystemDirectoryAdapter, path: string[], expected: unknown) {
  const text = await vault.readFileText(path);
  if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(expected))
    throw new Error("A record changed. Review the copies again.");
  return text;
}

async function checkVersion(vault: FileSystemDirectoryAdapter, revision: ReconstructedRevision) {
  const id = revision.manifest.revisionId;
  await unchanged(vault, ["completed", id + ".done.json"], revision.completion);
  const manifest = await vault.readFileText(["revisions", id + ".manifest.json"]);
  if (hashString(manifest) !== revision.completion.manifestSha256)
    throw new Error("A saved version changed.");
}

async function checkOperation(vault: FileSystemDirectoryAdapter, op: ApplicationOperation) {
  const root = op.relativePath.split("/");
  await unchanged(vault, [...root, "plan.json"], op.record);
  const events = await vault.getDirectory([...root, "events"]);
  const entries = await events.listEntries();
  if (entries.length !== op.events.length + (op.emptyEvents ?? 0))
    throw new Error("The change records no longer match.");
  const byNumber = new Map(op.events.map(event => [event.sequence, event]));
  for (let i = 1; i <= entries.length; i++) {
    const path = [String(i).padStart(6, "0") + ".json"];
    const expected = byNumber.get(i);
    if (expected) await unchanged(events, path, expected);
    else if (await events.readFileText(path)) throw new Error("A change record was replaced.");
  }
}

export function removeCopies(vault: FileSystemDirectoryAdapter, projectId: string,
  confirmed: CopyReport, signal?: AbortSignal, progress?: (message: string) => void): Promise<CopyReport> {
  return withProjectWriterLock(projectId, async () => {
    if (await vault.queryPermission("readwrite") !== "granted")
      throw new Error("Reconnect the project to allow changes.");
    const state = await readProject(vault, projectId);
    let fresh: CopyReport;
    try {
      fresh = await scanCopies(vault, state, signal, progress);
      throwIfCancelled(signal);
    } catch (error) {
      if (!signal?.aborted) throw error;
      return { copies: [], kept: ["Cancelled before any copies were removed."] };
    }
    const operations = new Map(state.applicationOperations?.map(op => [op.relativePath, op]));
    const branches = new Map(state.branches.map(branch => [branch.branchId, branch]));
    const revisions = new Map(state.revisions.map(r => [r.manifest.revisionId, r]));
    const publications = new Set(state.revisions.map(r => r.manifest.revisionId + ".done.json"));
    const witnesses = new Map<string, ReconstructedRevision>();
    for (const revision of state.revisions)
      if (revision.integrityStatus !== "corrupted")
        for (const file of revision.manifest.files) witnesses.set(file.sha256, revision);
    const eligible = new Map(fresh.copies.map(file => [file.path, file]));
    const result: CopyReport = { copies: [], kept: fresh.kept };
    const stopped = new Set<string>();
    for (const [i, reviewed] of confirmed.copies.entries()) {
      if (!signal?.aborted) progress?.(`Removing copy ${i + 1} of ${confirmed.copies.length}`);
      const file = eligible.get(reviewed.path);
      if (!file || file.plan !== reviewed.plan || file.sha256 !== reviewed.sha256 ||
          file.size !== reviewed.size || stopped.has(file.plan) || signal?.aborted) {
        result.kept.push(reviewed.path + " - stopped or no longer eligible.");
        continue;
      }
      try {
        await unchanged(vault, ["project.json"], state.project);
      } catch {
        for (const c of confirmed.copies.slice(i)) result.kept.push(c.path + " - project changed or unreadable.");
        break;
      }
      try {
        const path = file.path.split("/");
        const [, branchId, operationId] = path;
        const op = operations.get(path.slice(0, 3).join("/"));
        const branch = branches.get(branchId);
        const witness = witnesses.get(file.sha256);
        if (!branch || !op || op.destinationBranchId !== branchId || op.operationId !== operationId ||
            op.record?.checksum !== file.plan || !isFinishedOperation(op) || !witness ||
            state.damagedBranchHeads[branchId] || state.competingHeads[branchId]?.length)
          throw new Error("The change or its case is no longer available.");
        const text = await unchanged(vault, ["branches", branchId + (branch.isMain ? ".json" : ".branch.json")], branch);
        if (!branch.isMain) {
          const marker = JSON.parse(await vault.readFileText(["branches", branchId + ".ready.json"]));
          if (marker.branchId !== branchId || marker.projectId !== projectId || marker.recordSha256 !== hashString(text))
            throw new Error("The case changed.");
        }
        // A competing head can appear without changing the previous head.
        // Compare marker names only, without reading every version again.
        const markers = (await (await vault.getDirectory(["completed"])).listEntries())
          .filter(e => e.name.endsWith(".done.json"));
        if (markers.length !== publications.size || markers.some(e => e.kind !== "file" || !publications.has(e.name)))
          throw new Error("The list of saved versions changed. Review copies again.");
        const head = revisions.get(state.branchHeads[branchId] ?? "");
        if (head && head !== witness) await checkVersion(vault, head);
        await checkOperation(vault, op);
        const capture = revisions.get(op.capturedRevisionId ?? "");
        if (capture && capture !== witness && capture !== head) await checkVersion(vault, capture);
        await checkVersion(vault, witness);
        await checkSaved(vault, file, signal);
        await checkCopy(vault, path, file, signal);
        throwIfCancelled(signal);
        await vault.removeEntry(path);
        result.copies.push(file);
      } catch (error) {
        stopped.add(file.plan);
        result.kept.push(file.path + " - " + reason(error));
      }
    }
    return result;
  });
}
