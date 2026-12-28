import type { ProjectView } from "../utils/view-history";
import type { CaptureDraft } from "../components/ChangesCaptureView";
import { baselineReferenceInputs, type ReferenceReview } from "../engine/references";
import type { VaultState } from "../engine/types";

const PLACE = "cadtree.place";
export type Place = {
  homeKey: string;
  homeId: string;
  workspaceId: string;
  projectId: string;
  projectName: string;
  projectPath: string;
  activeBranchId: string;
  tab: ProjectView;
};

function store(key: string, value: unknown) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // Don't restore an older value after a quota failure.
    try { sessionStorage.removeItem(key); } catch { /* Storage disabled. */ }
  }
}

export function reloadPlace(): Place | null {
  try {
    // A new tab can inherit a copy of its opener's storage.
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    if (navigation?.type !== "reload") return null;
    const place = JSON.parse(sessionStorage.getItem(PLACE) ?? "null");
    if (["homeKey", "homeId", "workspaceId", "projectId", "projectName", "projectPath", "activeBranchId"]
      .every(key => typeof place?.[key] === "string" && place[key]) &&
      ["changes", "history", "references", "diagnostics"].includes(place.tab)) return place;
  } catch { /* Missing or unreadable convenience data starts at Welcome. */ }
  return null;
}

export const rememberPlace = (place: Place | null) => store(PLACE, place);

const draftKey = (key: string) => "cadtree.draft." + key;
function lostSelections(state: VaultState, review?: ReferenceReview) {
  if (!review) return [];
  type Link = ReferenceReview["explicit"][number];
  const filename = (link: Link) => state.references?.library.find(r => r.referenceId === link.referenceId)
    ?.versions.find(v => v.versionId === link.versionId)?.originalFilename ?? "Saved reference";
  if (review.baselineRevisionId) {
    const context = state.references?.contexts[review.baselineRevisionId];
    if (context?.status !== "available" || !context.record)
      return review.explicit.map(link => ({
        name: "Reference selection could not be compared for " + filename(link), text: link.explanation,
      }));
  }
  const baseline = baselineReferenceInputs(state, review.baselineRevisionId);
  const signature = (link: Link) =>
    JSON.stringify([link.referenceId, link.versionId, link.component, link.locator, link.explanation]);
  const remaining = new Set(baseline.map(signature));
  const changed = review.explicit.filter(link => !remaining.delete(signature(link)));
  const reminders = changed.map(link => ({
    name: "Changed reference selection for " + filename(link), text: link.explanation,
  }));
  // A changed link replaces one baseline link. Other removals still need a reminder.
  const replacements = changed.map(link => link.referenceId);
  for (const link of baseline) {
    if (!remaining.has(signature(link))) continue;
    const index = replacements.indexOf(link.referenceId);
    if (index >= 0) replacements.splice(index, 1);
    else reminders.push({ name: "Removed reference selection for " + filename(link), text: "" });
  }
  return reminders;
}

// Notes are typed after picking files. Recompute matches so a file can move
// from a blank reminder to an exact match without clearing both.
export function outstandingReminders(reminders: CaptureDraft["reminders"], attachments: CaptureDraft["attachments"] = []) {
  const available = [...attachments];
  const remaining = (reminders ?? []).map(item => ({ ...item, count: item.count ?? 1 }));
  for (const noted of [true, false]) {
    for (const item of remaining) {
      if (Boolean(item.text) !== noted) continue;
      while (item.count) {
        const index = available.findIndex(a => a.source.name === item.name && (!noted || a.explanation === item.text));
        if (index < 0) break;
        available.splice(index, 1);
        item.count--;
      }
    }
  }
  return remaining.filter(item => item.count);
}

export function storeDraft(key: string, state: VaultState, draft?: CaptureDraft) {
  if (!draft) return store(draftKey(key), null);
  const { summary, notes, fileNotes, notePath } = draft;
  // Keep typed explanations for manual reuse. Never infer an association or restore a File.
  const counts = new Map<string, { name: string; text: string; count: number }>();
  const add = (item: { name: string; text: string }) => {
    const id = JSON.stringify([item.name, item.text]);
    counts.set(id, { ...item, count: (counts.get(id)?.count ?? 0) + 1 });
  };
  for (const item of lostSelections(state, draft.referenceReview)) add(item);
  // Reloading the same losses must not add another copy of each reminder.
  for (const item of outstandingReminders(draft.reminders, draft.attachments)) {
    const id = JSON.stringify([item.name, item.text]);
    counts.set(id, { ...item, count: Math.max(counts.get(id)?.count ?? 0, item.count) });
  }
  // Matched files now carry their current notes, including previously blank ones.
  for (const a of draft.attachments ?? []) add({ name: a.source.name, text: a.explanation });
  const reminders = [...counts.values()];
  const hasText = summary || Object.values(notes).some(Boolean) || Object.keys(fileNotes).length || reminders.length;
  store(draftKey(key), hasText ? { summary, notes, fileNotes, notePath, reminders } : null);
}

export function readDraft(key: string): CaptureDraft | undefined {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey(key)) ?? "null");
    const validNotes = (n: CaptureDraft["notes"]) =>
      [n.problem, n.modification, n.observations].every(v => typeof v === "string");
    if (!draft || typeof draft.summary !== "string" || !validNotes(draft.notes) ||
      !draft.fileNotes || Object.getPrototypeOf(draft.fileNotes) !== Object.prototype ||
      !Array.isArray(draft.reminders) || !draft.reminders.every((r: { name: string; text: string; count?: number }) =>
        typeof r.name === "string" && typeof r.text === "string" &&
        (r.count === undefined || (Number.isSafeInteger(r.count) && r.count > 0))) ||
      !Object.keys(draft.fileNotes).every(path =>
        draft.fileNotes[path].path === path && validNotes(draft.fileNotes[path]))) return;
    const { summary, notes, fileNotes, notePath, reminders } = draft;
    const selected = typeof notePath === "string" && Object.hasOwn(fileNotes, notePath);
    return { summary, notes, fileNotes, notePath: selected ? notePath : null, reminders };
  } catch { return; }
}
