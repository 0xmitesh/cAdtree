import { app, fill } from "./scenes/app-labels";
import { Btn, Doc, EditorWindow, Lamp, Msg, OsWindow, VersionCard } from "./scenes/kit";
import { ChangesPage, HistoryPage, ReferencesPage, type Change, type Version } from "./scenes/screens";
import { defineScene, type TutorialDefinition } from "./types";

const FILES = ["Base.step", "Lamp.step", "Parts list.xlsx", "Shade.step"];
const ADDED = FILES.map((name): Change => ({ name, kind: "Added" }));
const BASE_CHANGED: Change[] = [{ name: "Base.step", kind: "Modified" }];
const SUMMARY_1 = "First complete lamp";
const SUMMARY_2 = "Wider base, so it does not tip";
const NOTE = "20 mm wider";
const VERSIONS: Version[] = [{ n: 1, summary: SUMMARY_1 }, { n: 2, summary: SUMMARY_2, parent: 1 }];
const saved = (version: string) => <Msg>{fill(app.savedVersion, version)}</Msg>;

const whatAVersionIs = defineScene<{ base: number; versions: number }>({
  label: "The Main folder on the left and the versions saved from it on the right",
  start: { base: 26, versions: 0 },
  beats: [
    { say: "This is your Main folder. You work on these files in the app you already use.", at: "folder" },
    { say: "**Save version** keeps a copy of the whole project as it is now. This is V1.", at: "save", do: "click", set: { versions: 1 } },
    { say: "Keep working. When you save a file, the new file replaces the old one in the folder.", at: "Base.step", do: "press", keys: "Ctrl+S", set: { base: 56 } },
    { say: "V1 has not changed. It still holds the lamp with the narrow base.", at: "v1" },
    { say: "Save a version again when the work reaches a point worth keeping.", at: "save", do: "click", set: { versions: 2 } },
    { say: "Now you have both. You can look at V1 or bring it back at any time.", at: "shelf" },
  ],
  view: (s) => (
    <div className="sc-idea" data-pane="main">
      <div className="sc-panel sc-main" data-t="folder">
        <div className="sc-panelhead">Main folder</div>
        <div className="picture"><Lamp base={s.base} size={92} /></div>
        <div className="sc-files">{FILES.map((name) => <div key={name} className="sc-file" data-t={name}><Doc name={name} />{name}</div>)}</div>
        <div className="sc-pad"><Btn t="save" primary wide>{app.saveVersion}</Btn></div>
      </div>
      <div className="sc-shelf" data-t="shelf">
        <b>Saved versions</b>
        {s.versions > 0 ? <VersionCard t="v1" name="V1" look={{}} text={SUMMARY_1} /> : null}
        {s.versions > 1 ? <VersionCard t="v2" name="V2" look={{ base: 56 }} text={SUMMARY_2} /> : null}
      </div>
    </div>
  ),
});

const saveFirst = defineScene<{ at: "history" | "changes"; summary: string; saved: boolean }>({
  label: "Saving the first version on the Changes page",
  start: { at: "history", summary: "", saved: false },
  beats: [
    { say: "Your project is open. **History** is empty until you save a version.", at: "no-history" },
    { say: "Click **Changes**.", at: "nav-changes", do: "click", set: { at: "changes" } },
    { say: "Nothing is saved yet, so all four files are listed as Added.", at: "changed" },
    { say: "Fill in **What changed**. It is the only line you have to write.", at: "summary", type: { into: "summary", text: SUMMARY_1 } },
    { say: "Click **Save version**.", at: "save", do: "click", set: { saved: true, summary: "" } },
    { say: "The whole project is saved as V1.", at: "message" },
    { say: "The list is empty now. It fills again when you change a file.", at: "clean" },
  ],
  view: (s) => s.at === "history"
    ? <HistoryPage versions={[]} changed />
    : <ChangesPage message={s.saved ? saved("V1") : null} since={s.saved ? "V1" : undefined} changes={s.saved ? [] : ADDED} unchanged={4} summary={s.summary} summaryOn={!s.saved} />,
});

const changeAFile = defineScene<{ editor: boolean; base: number; dirty: boolean; changes: Change[] }>({
  label: "Changing a file in another app and coming back to cAdtree",
  alsoShows: "the app you design in",
  start: { editor: true, base: 26, dirty: false, changes: [] },
  beats: [
    { say: "Base.step is open from the Main folder, in the app you design in.", at: "canvas" },
    { say: "Change the design. Here the base gets wider.", at: "canvas", do: "click", set: { base: 46, dirty: true } },
    { say: "Save the file there, as you always do.", at: "canvas", do: "press", keys: "Ctrl+S", set: { dirty: false } },
    { say: "Close the file, so cAdtree can read it.", at: "os-close", do: "click", set: { editor: false } },
    { say: "Go back to the cAdtree tab. It checks the folder by itself.", at: "tab", do: "click", set: { changes: BASE_CHANGED } },
    { say: "Base.step is listed as Modified.", at: "file-Base.step" },
    { say: "The other three files are the same as in V1.", at: "unchanged" },
  ],
  view: (s) => (
    <>
      <ChangesPage since="V1" changes={s.changes} unchanged={4 - s.changes.length} />
      {s.editor ? <EditorWindow file="Base.step" dirty={s.dirty}><Lamp base={s.base} size={190} /></EditorWindow> : null}
    </>
  ),
});

const noteAndSave = defineScene<{ at: "changes" | "history"; noting: boolean; note: string; summary: string; saved: boolean; tab: "files" | "notes" }>({
  label: "Adding a note to one file, saving V2 and finding it in History",
  start: { at: "changes", noting: false, note: "", summary: "", saved: false, tab: "files" },
  beats: [
    { say: "Click **Add note** next to the file.", at: "note-Base.step", do: "click", set: { noting: true } },
    { say: "Write what the file name cannot say.", at: "note", type: { into: "note", text: NOTE } },
    { say: "Fill in **What changed** for the whole version.", at: "summary", type: { into: "summary", text: SUMMARY_2 } },
    { say: "Click **Save version**. This becomes V2.", at: "save", do: "click", set: { saved: true } },
    { say: "Click **History**.", at: "nav-history", do: "click", set: { at: "history" } },
    { say: "V2 stands above V1. The arrow points to the version before it.", at: "graph" },
    { say: "Click **Notes**.", at: "tab-notes", do: "click", set: { tab: "notes" } },
    { say: "Your note stays with this version.", at: "version-notes" },
  ],
  view: (s) => s.at === "history"
    ? <HistoryPage versions={VERSIONS} selected={2} files={[{ name: "Base.step", kind: "Modified", note: NOTE }]} unchanged={3} tab={s.tab} />
    : (
      <ChangesPage
        message={s.saved ? saved("V2") : null}
        since={s.saved ? "V2" : "V1"}
        changes={s.saved ? [] : BASE_CHANGED}
        unchanged={s.saved ? 4 : 3}
        summary={s.saved ? "" : s.summary}
        summaryOn={!s.saved && s.note === NOTE}
        note={s.noting && !s.saved ? { file: "Base.step", text: s.note, on: s.note !== NOTE } : undefined}
      />
    ),
});

const REFERENCE = "Size sketch.pdf";
const REFERENCE_NOTE = "Sizes we agreed on";
const keepReference = defineScene<{ at: "changes" | "references"; adding: boolean; picking: boolean; picked: boolean; file: string; note: string; added: boolean }>({
  label: "Adding a reference file to the project",
  alsoShows: "a Windows window for choosing a file",
  start: { at: "changes", adding: false, picking: false, picked: false, file: "", note: "", added: false },
  beats: [
    { say: "Click **References**.", at: "nav-references", do: "click", set: { at: "references" } },
    { say: "Click **Add reference…**", at: "add-reference", do: "click", set: { adding: true } },
    { say: "Click **Choose Files**. A Windows window opens.", at: "choose-files", do: "click", set: { picking: true } },
    { say: "Select the file.", at: `os-${REFERENCE}`, do: "click", set: { picked: true } },
    { say: "Click **Open**.", at: "os-select", do: "click", set: { picking: false, file: REFERENCE } },
    { say: "Say what the file is for.", at: "reference-note", type: { into: "note", text: REFERENCE_NOTE } },
    { say: "Click **Add**.", at: "reference-add", do: "click", set: { adding: false, added: true } },
    { say: "The project now holds a copy. The next version you save includes it.", at: `reference-${REFERENCE}` },
  ],
  view: (s) => s.at === "changes"
    ? <ChangesPage since="V2" changes={[]} unchanged={4} />
    : (
      <>
        <ReferencesPage
          message={s.added ? <Msg>Added 1 reference to the project. It is {app.referenceIncluded}</Msg> : null}
          adding={s.adding ? { file: s.file, note: s.note, noteOn: Boolean(s.file) } : undefined}
          references={s.added ? [{ name: REFERENCE, note: REFERENCE_NOTE }] : []}
        />
        {s.picking ? <OsWindow picker="file" title="Open" address="This PC > Documents > Lamp notes" files={[{ name: "Ideas.docx" }, { name: "Photo of the old lamp.jpg" }, { name: REFERENCE, on: s.picked }]} /> : null}
      </>
    ),
});

export const TUTORIAL: TutorialDefinition = {
  id: "save-first-revision",
  title: "Save your first version",
  steps: [
    {
      id: "what-a-version-is",
      title: "See what a version is",
      summary: "A version is a copy of the whole project at one moment, with your notes.",
      scene: whatAVersionIs,
      notes: ["Saving a file in your app does not make a version. You decide when to save one.", "Versions are kept inside the project folder. You do not need to rename or copy files yourself."],
    },
    {
      id: "save-v1",
      title: "Save version V1",
      summary: "The first version keeps every file in the Main folder. Save and close your files before you start.",
      scene: saveFirst,
      notes: ["**More detail** adds two more lines: **Why** and **What you noticed**.", "A version always saves the whole project, not only the files in the list."],
    },
    {
      id: "change-a-file",
      title: "Change a file",
      summary: "Work in the Main folder as usual. cAdtree finds out which files are different.",
      scene: changeAFile,
      notes: ["Modified means that the contents of the file differ from the last version. cAdtree does not say what changed inside it.", "New files are listed as Added, and missing files as Deleted."],
    },
    {
      id: "note-and-v2",
      title: "Add a note and save V2",
      summary: "Notes tell you later why a version exists. You can write one for the version and one for each file.",
      scene: noteAndSave,
      notes: ["Versions are numbered across the whole project: V1, V2, V3.", "You cannot change a version after you save it. Check the lines before you click **Save version**."],
    },
    {
      id: "keep-a-reference",
      title: "Keep a reference with it",
      summary: "A reference is a file that explains the design, such as a sketch, a calculation or a message.",
      scene: keepReference,
      notes: [
        "To link a reference to one file or one version, click **+ Attach reference files** while you save.",
        "cAdtree stores a reference. It does not check what the document says.",
        "Next tutorial: Bring existing work into cAdtree.",
      ],
    },
  ],
};
