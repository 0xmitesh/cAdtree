import type { ProjectView } from "../utils/view-history";
import type { CaptureDraft } from "../components/ChangesCaptureView";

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
export function storeDraft(key: string, draft?: CaptureDraft) {
  if (!draft) return store(draftKey(key), null);
  const { summary, notes, fileNotes, notePath } = draft;
  // Keep typed explanations for manual reuse. Never infer an association or restore a File.
  const reminders = [
    ...(draft.reminders ?? []),
    ...(draft.attachments ?? []).map(a => ({ name: a.source.name, text: a.explanation })),
    ...(draft.referenceReview?.explicit ?? []).filter(link => link.explanation)
      .map(link => ({ name: "Saved reference", text: link.explanation })),
  ];
  const hasText = summary || Object.values(notes).some(Boolean) || Object.keys(fileNotes).length || reminders.length;
  store(draftKey(key), hasText ? { summary, notes, fileNotes, notePath, reminders } : null);
}

export function readDraft(key: string): CaptureDraft | undefined {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey(key)) ?? "null");
    const validNotes = (n: CaptureDraft["notes"]) =>
      [n.problem, n.modification, n.observations].every(v => typeof v === "string");
    if (!draft || typeof draft.summary !== "string" || !validNotes(draft.notes) ||
      !Array.isArray(draft.reminders) || !draft.reminders.every((r: { name: string; text: string }) =>
        typeof r.name === "string" && typeof r.text === "string") ||
      !Object.keys(draft.fileNotes).every(path =>
        draft.fileNotes[path].path === path && validNotes(draft.fileNotes[path]))) return;
    const { summary, notes, fileNotes, notePath, reminders } = draft;
    const selected = typeof notePath === "string" && Object.hasOwn(fileNotes, notePath);
    return { summary, notes, fileNotes, notePath: selected ? notePath : null, reminders };
  } catch { return; }
}
