import { app, fill } from "./scenes/app-labels";
import { Btn, Dialog, EditorWindow, Field, Lamp, Msg, OsWindow, VersionCard } from "./scenes/kit";
import { ChangesPage, HistoryPage, HOME, HOME_PATH, PROJECT, WORKSPACE, type Change, type Version } from "./scenes/screens";
import { defineScene, type TutorialDefinition } from "./types";

const CASE = "Taller stand";
const CASES = ["Main", CASE];
const CASE_PATH = `${HOME_PATH}\\${WORKSPACE}\\projects\\${PROJECT}\\working\\${CASE}`;
const FILES = ["Base.step", "Lamp.step", "Parts list.xlsx", "Shade.step"];
const LAMP_CHANGED: Change[] = [{ name: "Lamp.step", kind: "Modified" }];
const SUMMARY_2 = "Wider base, so it does not tip";
const SUMMARY_3 = "Stand 60 mm taller";
const MAIN_VERSIONS: Version[] = [{ n: 1, summary: "First complete lamp" }, { n: 2, summary: SUMMARY_2, parent: 1 }];
const ALL_VERSIONS: Version[] = [...MAIN_VERSIONS, { n: 3, summary: SUMMARY_3, on: CASE, parent: 2 }];
const V2_FILES = [{ name: "Base.step", kind: "Modified" as const }];

const whenACaseHelps = defineScene<{ step: number }>({
  label: "The versions of Main in one row and the versions of a design case in a second row",
  start: { step: 0 },
  beats: [
    { say: "This is Main. V2 is good, but you want to try a taller stand.", at: "v2" },
    { say: "Start a design case from V2. It gets its own copy of the files.", at: "v2", set: { step: 1 } },
    { say: "Try the idea there. Main stays as it is.", at: "lane-case", set: { step: 2 } },
    { say: "Save it on the case. It becomes V3.", at: "v3", set: { step: 3 } },
    { say: "Main can go on too. Here it gets a lighter shade, saved as V4.", at: "lane-main", set: { step: 4 } },
    { say: "Both rows are kept. You decide later what to copy from one to the other.", at: "lanes" },
  ],
  view: ({ step }) => (
    <div className="sc-lanes" data-pane="main" data-t="lanes">
      <div className="sc-lane" data-t="lane-main"><b>Main</b></div>
      {step > 0 ? <div className="sc-lane case" data-t="lane-case"><b>{CASE}</b><span className="sc-muted">design case</span></div> : null}
      {/* From the middle of V2 to the middle of the case card; both cards lie on top of the ends. */}
      {step > 0 ? <div className="sc-elbow" /> : null}
      <VersionCard t="v1" name="V1" look={{}} text="First complete lamp" />
      <VersionCard t="v2" name="V2" look={{ base: 56 }} text={SUMMARY_2} />
      {step > 3 ? <VersionCard t="v4" name="V4" look={{ base: 56, light: true }} text="Lighter shade" /> : null}
      {step > 0 ? <VersionCard t="v3" name={step > 2 ? "V3" : "Case folder"} tone={step > 2 ? "case" : "draft"} look={{ base: 56, stand: step > 1 ? 66 : 46 }} text={step > 2 ? SUMMARY_3 : step > 1 ? "Not saved yet" : "Same files as V2"} /> : null}
    </div>
  ),
});

const createCase = defineScene<{ picked?: number; dialog: boolean; name: string; created: boolean }>({
  label: "Creating a design case from a version on the History page",
  start: { picked: 2, dialog: false, name: "", created: false },
  beats: [
    { say: "Open **History** and click the version to start from. Here it is V2.", at: "v2", do: "click" },
    { say: "Click **Create design case from this version**.", at: "create-case", do: "click", set: { dialog: true } },
    { say: "Name the case after the idea you want to try.", at: "case-name", type: { into: "name", text: CASE } },
    { say: "**Why** is optional. It helps you remember the reason later.", at: "case-why" },
    { say: "Click **Create design case**.", at: "confirm", do: "click", set: { dialog: false, created: true } },
    { say: "cAdtree made a new folder with the files of V2 and checked it.", at: "message" },
    { say: "The case is open now. The Explorer lists it under the project.", at: `tree-${CASE}` },
  ],
  view: (s) => (
    <HistoryPage
      message={s.created ? <Msg>{fill(app.caseCreated, CASE, WORKSPACE, `projects/${PROJECT}/working/${CASE}`)}</Msg> : null}
      cases={s.created ? CASES : ["Main"]}
      name={s.created ? CASE : "Main"}
      startedFrom={s.created ? 2 : undefined}
      versions={MAIN_VERSIONS}
      selected={s.picked}
      files={V2_FILES}
      unchanged={3}
      dialog={s.dialog ? (
        <Dialog title={app.createCase} actions={<><Btn>{app.cancel}</Btn><Btn t="confirm" primary off={!s.name}>{app.createCase}</Btn></>}>
          <b>V2 on Main · {SUMMARY_2}</b>
          <span className="sc-help">{fill(app.createCaseText, "4 files", "0 folders")}</span>
          <Field t="case-name" label={app.caseName} value={s.name} on={s.name !== CASE} />
          <Field t="case-why" label={app.createCaseWhy} value="" hint={app.createCaseWhyHint} />
        </Dialog>
      ) : null}
    />
  ),
});

const ownFolder = defineScene<{ explorer: boolean; address: string; addressOn: boolean; editor: boolean; stand: number; dirty: boolean }>({
  label: "Opening the folder of the design case in File Explorer and changing a file there",
  alsoShows: "File Explorer in Windows and the app you design in",
  start: { explorer: false, address: "This PC > Documents", addressOn: false, editor: false, stand: 46, dirty: false },
  beats: [
    { say: "The design case is open. Click **Copy working folder path**.", at: "copy-working", do: "click", set: { explorer: true } },
    { say: "In File Explorer, click the address bar.", at: "os-address", do: "click", set: { address: "", addressOn: true } },
    { say: "Paste the path and press Enter.", at: "os-address", do: "press", keys: "Ctrl+V, Enter", set: { address: CASE_PATH, addressOn: false } },
    { say: "The folder has the name of the case. It holds its own copy of the files.", at: "os-list" },
    { say: "Open Lamp.step from this folder, not the one in Main.", at: "os-Lamp.step", do: "click", set: { explorer: false, editor: true } },
    { say: "Make the stand taller.", at: "canvas", do: "click", set: { stand: 66, dirty: true } },
    { say: "Save the file.", at: "canvas", do: "press", keys: "Ctrl+S", set: { dirty: false } },
    { say: "Only the case has the taller stand. The files in Main are the same as before.", at: "canvas" },
  ],
  view: (s) => (
    <>
      <ChangesPage cases={CASES} name={CASE} since="V2" changes={[]} unchanged={4} />
      {s.explorer ? (
        <OsWindow title="File Explorer" address={s.address} addressOn={s.addressOn} files={s.address === CASE_PATH
          ? FILES.map((name) => ({ name }))
          : [{ name: HOME, folder: true }, { name: "Invoices", folder: true }, { name: "Photos", folder: true }]} />
      ) : null}
      {s.editor ? <EditorWindow file="Lamp.step" dirty={s.dirty}><Lamp base={56} stand={s.stand} size={190} /></EditorWindow> : null}
    </>
  ),
});

const switchCases = defineScene<{ open: string }>({
  label: "Switching between Main and the design case in the Explorer",
  start: { open: CASE },
  beats: [
    { say: "In the case, Lamp.step is listed as Modified.", at: "file-Lamp.step" },
    { say: "Click Main in the Explorer.", at: "tree-Main", do: "click", set: { open: "Main" } },
    { say: "Main has no changes. Its files were not touched.", at: "clean" },
    { say: "The page header always names the case you are in.", at: "case-line" },
    { say: "Click the case to go back to it.", at: `tree-${CASE}`, do: "click", set: { open: CASE } },
    { say: "Your change is still there. Switching does not move any files.", at: "file-Lamp.step" },
  ],
  view: (s) => <ChangesPage cases={CASES} name={s.open} since="V2" changes={s.open === "Main" ? [] : LAMP_CHANGED} unchanged={s.open === "Main" ? 4 : 3} />,
});

const saveOnCase = defineScene<{ at: "changes" | "history"; summary: string; saved: boolean; list: boolean }>({
  label: "Saving a version on the design case and finding it in History",
  start: { at: "changes", summary: "", saved: false, list: false },
  beats: [
    { say: "The case is open. Fill in **What changed**.", at: "summary", type: { into: "summary", text: SUMMARY_3 } },
    { say: "Click **Save version**.", at: "save", do: "click", set: { saved: true } },
    { say: "V3 is saved on this case, not on Main.", at: "message" },
    { say: "Click **History**.", at: "nav-history", do: "click", set: { at: "history" } },
    { say: "V3 stands on its own line, which starts from V2.", at: "v3" },
    { say: "The latest version of Main is still V2.", at: "v2" },
    { say: "Click **Design cases**.", at: "design-cases", do: "click", set: { list: true } },
    { say: "**Compare with Main** shows which files differ. **Hide case** puts away a case you do not need now.", at: `case-${CASE}` },
  ],
  view: (s) => s.at === "history"
    ? <HistoryPage cases={CASES} name={CASE} startedFrom={2} casesOpen={s.list} versions={ALL_VERSIONS} selected={3} files={LAMP_CHANGED} unchanged={3} />
    : (
      <ChangesPage
        cases={CASES}
        name={CASE}
        message={s.saved ? <Msg>{fill(app.savedVersion, "V3")}</Msg> : null}
        since={s.saved ? "V3" : "V2"}
        changes={s.saved ? [] : LAMP_CHANGED}
        unchanged={s.saved ? 4 : 3}
        summary={s.saved ? "" : s.summary}
        summaryOn={!s.saved}
      />
    ),
});

export const TUTORIAL: TutorialDefinition = {
  id: "explore-design-alternatives",
  title: "Explore design alternatives",
  steps: [
    {
      id: "when-to-use-case",
      title: "See when a design case helps",
      summary: "A design case lets you try an idea without changing Main.",
      scene: whenACaseHelps,
      notes: ["A case starts from a saved version and has its own folder and history.", "Version numbers count for the whole project, so a case and Main do not share a number."],
    },
    {
      id: "create-design-case",
      title: "Create a design case",
      summary: "In History, select the version to start from, then give the case a name.",
      scene: createCase,
      notes: ["You can start from any saved version, not only the latest one.", "Changes you have not saved as a version are not part of the new case."],
    },
    {
      id: "separate-case-folder",
      title: "Work in the folder of the case",
      summary: "Main uses the folder working/main. A case uses working/ followed by its name.",
      scene: ownFolder,
      notes: ["Check the folder before you edit: files in Main and in a case have the same names.", "If a file links to other files, check that the links lead to this folder and not to Main."],
    },
    {
      id: "switch-active-case",
      title: "Switch between cases",
      summary: "Choose Main or a case in the Explorer. cAdtree then shows the files and changes of that one.",
      scene: switchCases,
      notes: ["Switching in cAdtree does not switch the files that are open in your app. Open them from the right folder yourself."],
    },
    {
      id: "independent-histories",
      title: "Save a version on the case",
      summary: "Versions you save in a case do not change Main.",
      scene: saveOnCase,
      notes: ["Hiding keeps the case, its folder and its versions. To get it back, turn on **Show hidden cases** and choose **Unhide**.", "The next tutorial shows how to copy files from a case to Main."],
    },
  ],
};
