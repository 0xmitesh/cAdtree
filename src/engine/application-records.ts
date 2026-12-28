import type { FileSystemDirectoryAdapter } from "./fs-adapter";
import { splitAndValidatePath } from "./fs-adapter";
import { hashString } from "./hash";
import { getBranchBaseline } from "./branch-state";
import type {
  ApplyMode,
  ApplyPreviewPlan,
  PreviewChoice,
  ReplaceMode,
} from "./apply-preview";

/** Same as apply-preview's `isReplaceMode`; kept local so records import types only. */
const isReplaceMode = (mode: unknown): mode is ReplaceMode =>
  mode === "discard" || mode === "restore-file";
/** Apply modes plus the replace modes (Discard, Get this version). */
export type OperationMode = ApplyMode | ReplaceMode;
import type { FileEntry, RevisionManifest, VaultState } from "./types";

export interface ApplicationReview {
  /** Absent only in older records, which read as "merge". */
  mode?: ApplyMode;
  projectId: string;
  sourceRevisionId: string;
  destinationBranchId: string;
  expectedPlanHash: string;
  choices: Record<string, PreviewChoice>;
  reason: string;
}
/** The review a replace operation (Discard) records: every planned path, use-source. */
export type ReplaceReview = Omit<ApplicationReview, "mode"> & { mode: ReplaceMode };
export interface ApplicationRecord {
  schemaVersion: 1 | 2;
  /** In v2 every source is an object. One flag per changed action pins the
   * previous file's location even if its bytes are saved later. */
  beforeObjects?: boolean[];
  kind: "cadtree-file-application";
  operationId: string;
  createdAt: string;
  sourceBranchId: string;
  review: ApplicationReview | ReplaceReview;
  plan: {
    /** Absent only in older records, which read as "merge". */
    mode?: OperationMode;
    /** Get this version only: the restored file's component in the target revision (when tracked). */
    componentId?: string;
  } & Pick<
    ApplyPreviewPlan,
    | "projectId"
    | "sourceRevisionId"
    | "destinationRevisionId"
    | "baseRevisionId"
    | "destinationBranchId"
    | "reason"
    | "actions"
    | "folderActions"
  >;
  checksum: string;
}
export type ApplicationEventKind =
  | "staged"
  /** Replace modes only: the readable copy in Discarded/ is complete (or not needed). */
  | "kept"
  | "attempt"
  | "written"
  | "applied"
  | "recovery-start"
  | "recovery-attempt"
  | "recovered"
  | "abandoned"
  | "capture";
export interface ApplicationEvent {
  schemaVersion: 1;
  operationId: string;
  sequence: number;
  previous: string;
  kind: ApplicationEventKind;
  at: string;
  path?: string;
  revisionId?: string;
  manifestSha256?: string;
  finalFiles?: { path: string; file: FileEntry | null }[];
  reviewedChangesSignature?: string;
  /** `kept` only: project-relative folder of the readable copy (absent when nothing needed keeping). */
  keptAs?: string;
  /** `recovery-attempt` of a file only: nothing was at the path when this try
   * began, so an empty file there afterwards is what the try left. Records
   * without it prove nothing. */
  missing?: true;
  checksum: string;
}
export interface ApplicationOperation {
  operationId: string;
  destinationBranchId: string;
  relativePath: string;
  status:
    | "unresolved"
    | "applied"
    | "captured"
    | "recovered"
    | "abandoned"
    /** A replace operation (Discard) that finished: nothing more to do or save. */
    | "done"
    | "unavailable";
  record?: ApplicationRecord;
  events: ApplicationEvent[];
  /** Event files a stopped write left empty; their numbers are not reused. With
   * any, cAdtree cannot tell how far the operation got. */
  emptyEvents?: number;
  capturedRevisionId?: string;
  error?: string;
}
/** Statuses that need nothing more: no recovery, no save, no abandon. */
export const FINISHED_OPERATION_STATUSES: readonly ApplicationOperation["status"][] = [
  "captured",
  "recovered",
  "abandoned",
  "done",
];
export const isFinishedOperation = (op: Pick<ApplicationOperation, "status">) =>
  FINISHED_OPERATION_STATUSES.includes(op.status);
export function sealApplication<T extends object>(
  body: T,
): T & { checksum: string } {
  return { ...body, checksum: hashString(JSON.stringify(body)) };
}
function verified<T extends { checksum: string }>(text: string): T {
  const value = JSON.parse(text) as T;
  const { checksum, ...body } = value;
  if (!checksum || checksum !== hashString(JSON.stringify(body)))
    throw new Error("Application record checksum mismatch.");
  return value;
}
const digest = (v: unknown) =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const safeId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-zA-Z0-9_-]+$/.test(id);
function assertFile(file: FileEntry | null, path: string) {
  if (
    file !== null &&
    (!file ||
      file.path !== path ||
      !digest(file.sha256) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0 ||
      !Number.isFinite(file.lastModified))
  )
    throw new Error(`Invalid application file records: ${path}`);
}
export function applicationPath(
  branchId: string,
  operationId: string,
): string[] {
  if (!safeId(branchId) || !safeId(operationId))
    throw new Error("Unsafe application identity.");
  return ["applications", branchId, operationId];
}
const sixDigits = (n: number) => String(n).padStart(6, "0");
export function applicationPlanPath(
  branchId: string,
  operationId: string,
): string[] {
  return [...applicationPath(branchId, operationId), "plan.json"];
}
export function applicationEventPath(
  branchId: string,
  operationId: string,
  sequence: number,
): string[] {
  return [
    ...applicationPath(branchId, operationId),
    "events",
    `${sixDigits(sequence)}.json`,
  ];
}
export function applicationStagedPath(
  branchId: string,
  operationId: string,
  side: "before" | "source",
  index: number,
): string[] {
  return [
    ...applicationPath(branchId, operationId),
    side,
    `${sixDigits(index)}.bin`,
  ];
}
export function applicationUnexpectedFolder(
  branchId: string,
  operationId: string,
  recoveryId: string,
): string[] {
  return [...applicationPath(branchId, operationId), "unexpected", recoveryId];
}
export function applicationUnexpectedPath(
  branchId: string,
  operationId: string,
  recoveryId: string,
  index: number,
): string[] {
  return [
    ...applicationUnexpectedFolder(branchId, operationId, recoveryId),
    `${sixDigits(index)}.bin`,
  ];
}
export function completedFiles(state: VaultState) {
  const saved = new Map<string, number>();
  for (const revision of state.revisions)
    if (revision.integrityStatus !== "corrupted")
      for (const file of revision.manifest.files) saved.set(file.sha256, file.size);
  return saved;
}

function validateRecord(
  record: ApplicationRecord,
  state: VaultState,
  branchId: string,
  operationId: string,
) {
  const { plan, review } = record;
  if (
    ![1, 2].includes(record.schemaVersion) ||
    record.kind !== "cadtree-file-application" ||
    record.operationId !== operationId ||
    !safeId(record.sourceBranchId) ||
    !record.createdAt ||
    !plan ||
    !review ||
    plan.projectId !== state.project.projectId ||
    review.projectId !== plan.projectId ||
    plan.destinationBranchId !== branchId ||
    review.destinationBranchId !== branchId ||
    review.sourceRevisionId !== plan.sourceRevisionId ||
    !["merge", "revert", "discard", "restore-file"].includes(review.mode ?? "merge") ||
    (review.mode ?? "merge") !== (plan.mode ?? "merge") ||
    ![
      plan.sourceRevisionId,
      plan.baseRevisionId,
      plan.destinationRevisionId,
    ].every(safeId) ||
    (((plan.mode ?? "merge") === "revert" || isReplaceMode(plan.mode)) &&
      plan.baseRevisionId !== plan.destinationRevisionId) ||
    (plan.mode === "discard" &&
      plan.sourceRevisionId !== plan.destinationRevisionId) ||
    (isReplaceMode(plan.mode) && record.sourceBranchId !== branchId) ||
    (plan.componentId !== undefined &&
      (plan.mode !== "restore-file" ||
        typeof plan.componentId !== "string" ||
        !/^component-[0-9a-f-]{36}$/.test(plan.componentId))) ||
    (plan.mode === "restore-file" &&
      (plan.actions.length !== 1 ||
        !["add", "replace"].includes(plan.actions[0]?.operation) ||
        plan.folderActions.some((action) => action.operation !== "create"))) ||
    typeof plan.reason !== "string" ||
    plan.reason !== review.reason ||
    !digest(review.expectedPlanHash) ||
    !Array.isArray(plan.actions) ||
    !Array.isArray(plan.folderActions) ||
    !(plan.actions.length || plan.folderActions.length)
  )
    throw new Error("Invalid application identity, review or plan.");
  const seen = new Set<string>();
  if (record.schemaVersion === 2) {
    const actions = changedActions(record);
    const flags = record.beforeObjects;
    if (!Array.isArray(flags) || flags.length !== actions.length ||
        actions.some(({ before }, i) => typeof flags[i] !== "boolean" || (flags[i] && !before)))
      throw new Error("Invalid saved file locations.");
  } else if (record.beforeObjects !== undefined) {
    throw new Error("Unexpected saved file locations in an older plan.");
  }
  for (const action of plan.actions) {
    splitAndValidatePath(action.path);
    if (
      seen.has(action.path) ||
      !["add", "replace", "delete", "keep"].includes(action.operation) ||
      !["added", "modified", "deleted"].includes(action.sourceChange) ||
      !["use-source", "keep-destination"].includes(action.decision) ||
      review.choices[action.path]?.selected !== true ||
      review.choices[action.path]?.decision !== action.decision
    )
      throw new Error("Invalid application action or conflict decision.");
    seen.add(action.path);
    for (const file of [
      action.base,
      action.source,
      action.before,
      action.after,
    ])
      assertFile(file, action.path);
    if (
      JSON.stringify(action.after) !==
      JSON.stringify(
        action.decision === "use-source" ? action.source : action.before,
      )
    )
      throw new Error("Application after-state disagrees with its decision.");
    const expectedOperation =
      action.decision === "keep-destination"
        ? "keep"
        : action.source
          ? action.before
            ? "replace"
            : "add"
          : "delete";
    const sourceChange = !action.base
      ? "added"
      : !action.source
        ? "deleted"
        : "modified";
    if (
      action.operation !== expectedOperation ||
      action.sourceChange !== sourceChange ||
      (!action.base && !action.source) ||
      (action.base &&
        action.source &&
        action.base.sha256 === action.source.sha256)
    )
      throw new Error("Application action does not describe a source change.");
  }
  // Folder actions: valid unique paths that never overlap a file action, an
  // operation that agrees with the source change, and an explicit use-source choice.
  const folderSeen = new Set<string>();
  for (const action of plan.folderActions) {
    splitAndValidatePath(action.path);
    if (
      folderSeen.has(action.path) ||
      seen.has(action.path) ||
      !(
        (action.operation === "create" && action.sourceChange === "added") ||
        (action.operation === "remove" && action.sourceChange === "deleted")
      ) ||
      review.choices[action.path]?.selected !== true ||
      review.choices[action.path]?.decision !== "use-source"
    )
      throw new Error("Invalid application folder action.");
    folderSeen.add(action.path);
  }
  if (
    Object.values(review.choices).filter((choice) => choice.selected).length !==
    seen.size + folderSeen.size
  )
    throw new Error(
      "Application choices do not match its exact recorded actions.",
    );
  if (
    !plan.folderActions.length &&
    !plan.actions.some((action) => action.operation !== "keep")
  )
    throw new Error("Application contains no source operation.");
}
const kinds: ApplicationEventKind[] = [
  "staged",
  "kept",
  "attempt",
  "written",
  "applied",
  "recovery-start",
  "recovery-attempt",
  "recovered",
  "abandoned",
  "capture",
];
export function changedActions(record: ApplicationRecord) {
  return record.plan.actions.filter((action) => action.operation !== "keep");
}
/** Folder actions in execution order: created shallowest first, removed deepest first. */
export function foldersToCreate(record: ApplicationRecord) {
  return orderedFolders(record, "create", 1);
}
export function foldersToRemove(record: ApplicationRecord) {
  return orderedFolders(record, "remove", -1);
}
function orderedFolders(
  record: ApplicationRecord,
  operation: "create" | "remove",
  direction: 1 | -1,
) {
  const depth = (path: string) => path.split("/").length;
  return record.plan.folderActions
    .filter((action) => action.operation === operation)
    .sort(
      (a, b) =>
        direction * (depth(a.path) - depth(b.path)) ||
        a.path.localeCompare(b.path),
    );
}
/** `incompleteLast`: the last event file is empty, so more may have happened
 * than the events show. */
function classify(
  operation: ApplicationOperation,
  state: VaultState,
  incompleteLast: boolean,
) {
  const record = operation.record!;
  const events = operation.events;
  const replace = isReplaceMode(record.plan.mode);
  let staged = false,
    kept = false,
    applied = false,
    recovering = false,
    terminal = false;
  const attempts = new Set<string>(),
    written = new Set<string>();
  const published = new Set<string>();
  for (const event of events) {
    if (terminal)
      throw new Error("Application has events after a terminal outcome.");
    if (event.kind === "staged") {
      if (staged || applied || recovering)
        throw new Error("Invalid staging transition.");
      staged = true;
    }
    if (["attempt", "written", "recovery-attempt"].includes(event.kind)) {
      if (
        !record.plan.actions.some(
          (a) => a.operation !== "keep" && a.path === event.path,
        ) &&
        !record.plan.folderActions.some((a) => a.path === event.path) &&
        // Recovery may also remove parent folders that added files or created
        // folders brought along; those are not actions of their own.
        !(
          event.kind === "recovery-attempt" &&
          event.path &&
          [
            ...record.plan.actions.filter((a) => a.operation === "add"),
            ...record.plan.folderActions.filter((a) => a.operation === "create"),
          ].some((a) => a.path.startsWith(`${event.path}/`))
        )
      )
        throw new Error("Application event references an unknown action.");
    }
    if (event.kind === "kept") {
      if (!replace || !staged || kept || applied || recovering || attempts.size)
        throw new Error("Invalid kept-copy transition.");
      if (
        event.keptAs !== undefined &&
        (typeof event.keptAs !== "string" ||
          !/^Discarded\/[^/]+$/.test(event.keptAs))
      )
        throw new Error("Invalid kept-copy location.");
      kept = true;
    }
    if (event.kind === "attempt") {
      if (
        !staged ||
        (replace && !kept) ||
        applied ||
        recovering ||
        attempts.has(event.path!)
      )
        throw new Error("Invalid file attempt.");
      attempts.add(event.path!);
    }
    if (event.kind === "written") {
      if (
        !attempts.has(event.path!) ||
        written.has(event.path!) ||
        applied ||
        recovering
      )
        throw new Error("Invalid file acknowledgement.");
      written.add(event.path!);
    }
    if (event.kind === "applied") {
      if (
        !staged ||
        applied ||
        recovering ||
        changedActions(record).some((a) => !written.has(a.path)) ||
        record.plan.folderActions.some((a) => !written.has(a.path)) ||
        (replace && !kept)
      )
        throw new Error("An unfinished Bring back or Copy cannot be marked as done.");
      applied = true;
      // A replace operation is not saved afterwards: written is finished.
      if (replace) {
        operation.status = "done";
        terminal = true;
      }
    }
    if (event.kind === "recovery-start") {
      if (published.size)
        throw new Error("A Bring back or Copy that was already saved cannot be recovered.");
      recovering = true;
    }
    if (event.kind === "recovery-attempt" && !recovering)
      throw new Error("Recovery was not started.");
    if (event.kind === "capture") {
      if (
        replace ||
        !applied ||
        recovering ||
        !safeId(event.revisionId) ||
        !digest(event.manifestSha256) ||
        !digest(event.reviewedChangesSignature) ||
        !Array.isArray(event.finalFiles) ||
        event.finalFiles.length !== record.plan.actions.length
      )
        throw new Error("Invalid capture record link.");
      const paths = new Set<string>();
      for (const entry of event.finalFiles) {
        if (
          paths.has(entry.path) ||
          !record.plan.actions.some((a) => a.path === entry.path)
        )
          throw new Error("Invalid captured file identity.");
        paths.add(entry.path);
        assertFile(entry.file, entry.path);
      }
      const matches = state.revisions.filter(
        (r) => r.manifest.revisionId === event.revisionId,
      );
      if (
        matches.length > 1 ||
        matches.some((r) => r.integrityStatus === "corrupted")
      )
        throw new Error(
          "Application capture publication is damaged or ambiguous.",
        );
      if (matches.length) {
        const revision = matches[0];
        if (
          revision.completion.manifestSha256 !== event.manifestSha256 ||
          revision.manifest.branchId !== operation.destinationBranchId ||
          revision.manifest.parentRevisionId !==
            record.plan.destinationRevisionId
        )
          throw new Error(
            "Application capture identity does not match its publication.",
          );
        for (const entry of event.finalFiles)
          if (
            JSON.stringify(entry.file) !==
            JSON.stringify(
              revision.manifest.files.find((f) => f.path === entry.path) ??
                null,
            )
          )
            throw new Error("Final captured bytes disagree with record.");
        published.add(event.revisionId!);
      } else if (
        state.corruptedRecords.some((r) => r.revisionId === event.revisionId)
      )
        throw new Error(
          "Application capture completion is unavailable; do not use the record again.",
        );
    }
    if (event.kind === "abandoned") {
      if (!applied || recovering || published.size)
        throw new Error(
          "Only a finished Bring back or Copy that is not yet saved can be left unsaved.",
        );
      operation.status = "abandoned";
      terminal = true;
    }
    if (event.kind === "recovered") {
      if (!recovering || published.size)
        throw new Error("Invalid recovery outcome.");
      operation.status = "recovered";
      terminal = true;
    }
  }
  if (published.size > 1)
    throw new Error(
      "Application record was attached to more than one version.",
    );
  // Nothing is ever written after an outcome that ends an operation.
  if (incompleteLast && (terminal || published.size))
    throw new Error("Invalid application event chain.");
  if (published.size) {
    operation.status = "captured";
    operation.capturedRevisionId = [...published][0];
  } else if (!terminal)
    operation.status =
      applied && !recovering && !incompleteLast ? "applied" : "unresolved";
}
export async function readApplicationOperations(
  vault: FileSystemDirectoryAdapter,
  state: VaultState,
): Promise<ApplicationOperation[]> {
  const operations: ApplicationOperation[] = [];
  const saved = completedFiles(state);
  const unavailable = (
    branch: string,
    id: string,
    path: string,
    error: unknown,
  ): ApplicationOperation => ({
    operationId: id,
    destinationBranchId: branch,
    relativePath: path,
    status: "unavailable",
    events: [],
    error: error instanceof Error ? error.message : String(error),
  });
  try {
    if (!(await vault.listEntries()).some((e) => e.name === "applications"))
      return [];
    const root = await vault.getDirectory(["applications"]);
    for (const branch of await root.listEntries()) {
      if (branch.kind !== "directory" || !safeId(branch.name)) {
        operations.push(
          unavailable(
            "*",
            branch.name,
            `applications/${branch.name}`,
            "Unrecognized application case entry. Manual inspection required.",
          ),
        );
        continue;
      }
      const branchDir = await root.getDirectory([branch.name]);
      for (const item of await branchDir.listEntries()) {
        const path = `applications/${branch.name}/${item.name}`;
        try {
          if (item.kind !== "directory" || !safeId(item.name))
            throw new Error("Unrecognized application operation entry.");
          const dir = await branchDir.getDirectory([item.name]);
          const contents = await dir.listEntries();
          const plan = contents.some((e) => e.name === "plan.json")
            ? await dir.readFileText(["plan.json"])
            : "";
          // Stopped between making the folder and finishing its plan. The plan is
          // written and read back before anything else, so nothing was written to
          // the working folder and there is nothing to undo. The folder is kept,
          // never reused.
          if (
            !plan &&
            contents.every(
              (e) =>
                e.kind === "file" &&
                /^plan\.json(\.(\d+\.)?crswap)?$/.test(e.name),
            )
          )
            continue;
          const record = verified<ApplicationRecord>(plan);
          validateRecord(record, state, branch.name, item.name);
          const operation: ApplicationOperation = {
            operationId: item.name,
            destinationBranchId: branch.name,
            relativePath: path,
            status: "unresolved",
            record,
            events: [],
          };
          if ((await dir.listEntries()).some((e) => e.name === "events")) {
            const eventDir = await dir.getDirectory(["events"]);
            const entries = (await eventDir.listEntries())
              // A stopped write can leave the browser's swap file: never a record.
              .filter((e) => !/^\d{6}\.json\.(\d+\.)?crswap$/.test(e.name))
              .sort((a, b) => a.name.localeCompare(b.name));
            let previous = record.checksum;
            let afterEmpty = false;
            for (const [index, entry] of entries.entries()) {
              if (
                entry.kind !== "file" ||
                entry.name !== `${String(index + 1).padStart(6, "0")}.json`
              )
                throw new Error(
                  "Missing, partial or ambiguous application event sequence.",
                );
              const text = await eventDir.readFileText([entry.name]);
              // The browser fills a new file in one step when it closes, so an
              // empty record was never finished. It stays as it is and its number
              // is not reused. It only says that something may have happened
              // after the records before it: the one thing that can follow is
              // putting the files back.
              if (!text) {
                operation.emptyEvents = (operation.emptyEvents ?? 0) + 1;
                afterEmpty = true;
                continue;
              }
              const event = verified<ApplicationEvent>(text);
              if (
                event.schemaVersion !== 1 ||
                event.operationId !== item.name ||
                event.sequence !== index + 1 ||
                event.previous !== previous ||
                !event.at ||
                !kinds.includes(event.kind) ||
                (afterEmpty && event.kind !== "recovery-start")
              )
                throw new Error("Invalid application event chain.");
              afterEmpty = false;
              previous = event.checksum;
              operation.events.push(event);
            }
            classify(operation, state, afterEmpty);
          } else classify(operation, state, false);
          // Only verified terminal events release the need for recovery bytes.
          if (record.schemaVersion === 2 && !isFinishedOperation(operation) &&
              changedActions(record).some(({ before, after }, i) =>
                (record.beforeObjects![i] && saved.get(before!.sha256) !== before!.size) ||
                (after && saved.get(after.sha256) !== after.size)))
            throw new Error("A saved file used by this change has no valid version.");
          operations.push(operation);
        } catch (error) {
          operations.push(unavailable(branch.name, item.name, path, error));
        }
      }
    }
  } catch (error) {
    operations.push(unavailable("*", "unreadable", "applications", error));
  }
  return operations.map((op) =>
    op.status === "unresolved" && op.emptyEvents && !isLatest(op, operations, state)
      ? unavailable(
          op.destinationBranchId,
          op.operationId,
          op.relativePath,
          "A record of this change is incomplete, and cAdtree cannot show that nothing came after it on this case, so it leaves the files as they are.",
        )
      : op,
  );
}
/**
 * Whether no other change and no saved version came after `op` on its case. An
 * operation with an empty record may only be put back then: nothing later is
 * ever undone or contradicted. Anything that cannot be shown counts as later.
 */
function isLatest(
  op: ApplicationOperation,
  all: ApplicationOperation[],
  state: VaultState,
) {
  const { createdAt, plan } = op.record!;
  const later = all.some(
    (other) =>
      other !== op &&
      (other.destinationBranchId === "*" ||
        (other.destinationBranchId === op.destinationBranchId &&
          !(other.record && other.record.createdAt < createdAt))),
  );
  if (later) return false;
  try {
    return (
      getBranchBaseline(state, op.destinationBranchId)?.revisionId ===
      plan.destinationRevisionId
    );
  } catch {
    return false;
  }
}
export function branchApplications(state: VaultState, branchId: string) {
  return (state.applicationOperations ?? []).filter(
    (op) =>
      op.destinationBranchId === branchId || op.destinationBranchId === "*",
  );
}
export function applicationCaptureBlock(
  state: VaultState,
  branchId: string,
): string | undefined {
  const blocked = branchApplications(state, branchId).filter(
    (op) => op.status === "unresolved" || op.status === "unavailable",
  );
  const pending = branchApplications(state, branchId).filter(
    (op) => op.status === "applied",
  );
  if (blocked.some(op => op.status === "unavailable"))
    return "Saving is unavailable because records of a change cannot be read. Check the details above.";
  return blocked.length || pending.length > 1
    ? "An unfinished change to your files blocks saving. Choose Put files back as they were, or look at the kept copies, first."
    : undefined;
}
export async function appendApplicationEvent(
  vault: FileSystemDirectoryAdapter,
  operation: ApplicationOperation,
  fields: Pick<ApplicationEvent, "kind"> &
    Partial<
      Pick<
        ApplicationEvent,
        | "path"
        | "revisionId"
        | "manifestSha256"
        | "finalFiles"
        | "reviewedChangesSignature"
        | "keptAs"
        | "missing"
      >
    >,
) {
  if (!operation.record) throw new Error("Application records unavailable.");
  const event = sealApplication({
    schemaVersion: 1 as const,
    operationId: operation.operationId,
    sequence: operation.events.length + (operation.emptyEvents ?? 0) + 1,
    previous: operation.events.at(-1)?.checksum ?? operation.record.checksum,
    at: new Date().toISOString(),
    ...fields,
  });
  const path = applicationEventPath(
    operation.destinationBranchId,
    operation.operationId,
    event.sequence,
  );
  const text = JSON.stringify(event, null, 2);
  await vault.writeFileText(path, text, { exclusive: true });
  if ((await vault.readFileText(path)) !== text)
    throw new Error(
      "Application event readback failed. Reopen to inspect the outcome.",
    );
  operation.events.push(event);
}
export async function linkApplicationCapture(
  vault: FileSystemDirectoryAdapter,
  operation: ApplicationOperation,
  manifest: RevisionManifest,
  manifestSha256: string,
  reviewedChangesSignature: string,
) {
  await appendApplicationEvent(vault, operation, {
    kind: "capture",
    revisionId: manifest.revisionId,
    manifestSha256,
    reviewedChangesSignature,
    finalFiles: operation.record!.plan.actions.map((action) => ({
      path: action.path,
      file: manifest.files.find((f) => f.path === action.path) ?? null,
    })),
  });
}
