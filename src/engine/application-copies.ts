import {
  applicationStagedPath, changedActions, completedFiles, isFinishedOperation,
  type ApplicationOperation,
} from "./application-records";
import { throwIfCancelled } from "./copy-service";
import type { FileSystemDirectoryAdapter } from "./fs-adapter";
import { hashStream } from "./hash";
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
  saved: Map<string, number>, signal?: AbortSignal): Promise<CopyReport> {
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
      if (inVersion) await checkSaved(vault, file, signal);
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
  signal?: AbortSignal): Promise<CopyReport> {
  const state = await readProject(vault, projectId);
  const saved = completedFiles(state);
  const report: CopyReport = { copies: [], kept: [] };
  for (const op of state.applicationOperations ?? []) {
    throwIfCancelled(signal);
    if (!op.record || !isFinishedOperation(op)) {
      report.kept.push(op.relativePath + (op.error ? " - damaged records." : " - unfinished change."));
      continue;
    }
    if (!isEventId(op.operationId) || !state.branches.some(b => b.branchId === op.destinationBranchId) ||
        state.damagedBranchHeads[op.destinationBranchId] || state.competingHeads[op.destinationBranchId]?.length) {
      report.kept.push(op.relativePath + " - the change or its case could not be verified.");
      continue;
    }
    try {
      const checked = await inspect(vault, op, saved, signal);
      report.copies.push(...checked.copies);
      report.kept.push(...checked.kept);
    } catch (error) {
      throwIfCancelled(signal);
      report.kept.push(op.relativePath + " - " + reason(error));
    }
  }
  return report;
}

export function removeCopies(vault: FileSystemDirectoryAdapter, projectId: string,
  confirmed: CopyReport, signal?: AbortSignal): Promise<CopyReport> {
  return withProjectWriterLock(projectId, async () => {
    if (await vault.queryPermission("readwrite") !== "granted")
      throw new Error("Reconnect the project to allow changes.");
    const fresh = await reviewCopies(vault, projectId, signal);
    const eligible = new Map(fresh.copies.map(file => [file.path, file]));
    const result: CopyReport = { copies: [], kept: fresh.kept };
    const stopped = new Set<string>();
    for (const reviewed of confirmed.copies) {
      const file = eligible.get(reviewed.path);
      if (!file || file.plan !== reviewed.plan || file.sha256 !== reviewed.sha256 ||
          file.size !== reviewed.size || stopped.has(file.plan) || signal?.aborted) {
        result.kept.push(reviewed.path + " - stopped or no longer eligible.");
        continue;
      }
      try {
        const state = await readProject(vault, projectId);
        const op = state.applicationOperations?.find(o => o.record?.checksum === file.plan);
        if (!op || !isFinishedOperation(op) || completedFiles(state).get(file.sha256) !== file.size)
          throw new Error("The change or its saved version is no longer available.");
        const path = file.path.split("/");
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
