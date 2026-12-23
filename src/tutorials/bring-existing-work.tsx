import { app, fill } from "./scenes/app-labels";
import { Btn, Copy, Dialog, EditorWindow, Lamp, ListRow, Msg, OsWindow } from "./scenes/kit";
import { ChangesPage, HOME, MAIN_PATH, MyWorkspaces, PROJECT, WORKSPACE, WorkspacePage, type Change } from "./scenes/screens";
import { defineScene, type TutorialDefinition } from "./types";

const FILES = ["Base.step", "Lamp.step", "Parts list.xlsx", "Shade.step"];
const ADDED = FILES.map((name): Change => ({ name, kind: "Added" }));
const OLD_WORKSPACE = "Client Work";

const importedMessage = (
  <Msg action={<Btn t="copy-main" link icon={Copy}>{app.copyMainPath}</Btn>}>
    {fill(app.importedProject, WORKSPACE, `projects/${PROJECT}/working/main`)} The original "{PROJECT}" {app.importedOriginal}
  </Msg>
);

const importFolder = defineScene<{ dialog: boolean; picking: boolean; picked: boolean; imported: boolean }>({
  label: "Importing an ordinary folder as a new project",
  alsoShows: "a Windows window for choosing a folder",
  start: { dialog: false, picking: false, picked: false, imported: false },
  beats: [
    { say: "Open the workspace the files belong to. Click **Import existing project**.", at: "import-project", do: "click", set: { dialog: true } },
    { say: "Read what will happen. cAdtree makes a copy and leaves your folder as it is.", at: "import-text" },
    { say: "Close the files in your other apps. Then click **Choose project folder**.", at: "confirm", do: "click", set: { picking: true } },
    { say: "Select the folder itself. Here that is Desk Lamp in Documents.", at: `os-${PROJECT}`, do: "click", set: { picked: true } },
    { say: "Click **Select Folder**.", at: "os-select", do: "click", set: { dialog: false, picking: false, imported: true } },
    { say: "The new project opens. It has the name of the folder.", at: "message" },
    { say: "All files are in the project. They are Added, because no version is saved yet.", at: "changed" },
  ],
  view: (s) => s.imported
    ? <ChangesPage message={importedMessage} changes={ADDED} />
    : (
      <>
        <WorkspacePage dialog={s.dialog ? (
          <Dialog title={app.importProject} wide actions={<><Btn>{app.cancel}</Btn><Btn t="confirm" primary>{app.chooseProjectFolder}</Btn></>}>
            <div className="sc-col" style={{ position: "relative", gap: 7 }} data-t="import-text">
              <span>{fill(app.importText, WORKSPACE)}</span>
              <span>{app.importClose}</span>
            </div>
          </Dialog>
        ) : null}>
          <span className="sc-strong">{app.workspaceProjects}</span>
          <div className="sc-panel sc-empty"><div className="sc-strong">{app.firstProject}</div><div className="sc-muted">{app.firstProjectText}</div></div>
        </WorkspacePage>
        {s.picking ? (
          <OsWindow picker="folder" title="Select a folder" address="This PC > Documents" files={[
            { name: HOME, folder: true }, { name: PROJECT, folder: true, on: s.picked }, { name: "Invoices", folder: true }, { name: "Photos", folder: true },
          ]} />
        ) : null}
      </>
    ),
});

const workInCopy = defineScene<{ explorer: boolean; address: string; addressOn: boolean; editor: boolean; linked: boolean; dirty: boolean }>({
  label: "Opening the copy and checking the files it is linked to",
  alsoShows: "File Explorer and the app you design in",
  start: { explorer: false, address: "This PC > Documents", addressOn: false, editor: false, linked: false, dirty: false },
  beats: [
    { say: "Click **Copy Main folder path**. Then open File Explorer.", at: "copy-main", do: "click", set: { explorer: true } },
    { say: "Click the address bar.", at: "os-address", do: "click", set: { address: "", addressOn: true } },
    { say: "Paste the path and press Enter.", at: "os-address", do: "press", keys: "Ctrl+V, Enter", set: { address: MAIN_PATH, addressOn: false } },
    { say: "These are the copies. Open Lamp.step, which uses the other parts.", at: "os-Lamp.step", do: "click", set: { explorer: false, editor: true } },
    { say: "Look at its linked files. Base.step is still read from the old folder.", at: "link-Base.step" },
    { say: "Point the link to the copy, with the command your app has for it.", at: "link-Base.step", do: "click", set: { linked: true, dirty: true } },
    { say: "Save the file.", at: "canvas", do: "press", keys: "Ctrl+S", set: { dirty: false } },
    { say: "Now every part comes from Main. Work here from now on.", at: "links" },
  ],
  view: (s) => (
    <>
      <ChangesPage message={importedMessage} changes={ADDED} />
      {s.explorer ? (
        <OsWindow title="File Explorer" address={s.address} addressOn={s.addressOn} files={s.address === MAIN_PATH
          ? FILES.map((name) => ({ name }))
          : [{ name: HOME, folder: true }, { name: PROJECT, folder: true }, { name: "Invoices", folder: true }, { name: "Photos", folder: true }]} />
      ) : null}
      {s.editor ? (
        <EditorWindow file="Lamp.step" dirty={s.dirty} links={[
          { name: "Base.step", from: s.linked ? "working\\main" : "Documents\\Desk Lamp", old: !s.linked },
          { name: "Shade.step", from: "working\\main" },
        ]}><Lamp size={136} /></EditorWindow>
      ) : null}
    </>
  ),
});

const SUMMARY = "Files as they were imported";
const saveImported = defineScene<{ summary: string; saved: boolean }>({
  label: "Saving the first version of the imported project",
  start: { summary: "", saved: false },
  beats: [
    { say: "The import did not save a version. The page says First version.", at: "since" },
    { say: "Fill in **What changed**.", at: "summary", type: { into: "summary", text: SUMMARY } },
    { say: "Click **Save version**.", at: "save", do: "click", set: { saved: true, summary: "" } },
    { say: "V1 is saved. It is the point you can compare with and go back to.", at: "message" },
  ],
  view: (s) => (
    <ChangesPage
      message={s.saved ? <Msg>{fill(app.savedVersion, "V1")}</Msg> : null}
      since={s.saved ? "V1" : undefined}
      changes={s.saved ? [] : ADDED}
      unchanged={4}
      summary={s.summary}
      summaryOn={!s.saved}
    />
  ),
});

const projects = (count: number) => <>{count} project{count === 1 ? "" : "s"} · {app.ready}</>;

const importWorkspace = defineScene<{ menu: boolean; dialog: boolean; picking: boolean; picked: boolean; imported: boolean }>({
  label: "Importing a workspace that cAdtree made before",
  alsoShows: "a Windows window for choosing a folder",
  start: { menu: false, dialog: false, picking: false, picked: false, imported: false },
  beats: [
    { say: "Start in **My workspaces**. Click **Home options**.", at: "home-options", do: "click", set: { menu: true } },
    { say: "Click **Import existing workspace**.", at: "import-workspace", do: "click", set: { menu: false, dialog: true } },
    { say: "Click **Choose workspace folder**.", at: "confirm", do: "click", set: { picking: true } },
    { say: "Select the workspace folder itself, not the folder around it.", at: `os-${OLD_WORKSPACE}`, do: "click", set: { picked: true } },
    { say: "Click **Select Folder**.", at: "os-select", do: "click", set: { dialog: false, picking: false, imported: true } },
    { say: "cAdtree copies the workspace, checks the copy and opens it.", at: "message" },
    { say: "Its projects are here, with their saved versions and unsaved changes.", at: "projects" },
  ],
  view: (s) => s.imported
    ? (
      <WorkspacePage name={OLD_WORKSPACE} beside={[WORKSPACE]} message={<Msg>{app.importedWorkspace} {HOME}/{OLD_WORKSPACE}/. {app.importedWorkspaceOriginal}</Msg>}>
        <span className="sc-strong">{app.workspaceProjects}</span>
        <div className="sc-col" style={{ position: "relative", gap: 8 }} data-t="projects">
          <ListRow name="Garden Bench" text={app.ready} action={app.openProject} />
          <ListRow name="Wall Shelf" text={app.ready} action={app.openProject} />
        </div>
      </WorkspacePage>
    )
    : (
      <>
        <MyWorkspaces menu={s.menu} beside={[WORKSPACE]} dialog={s.dialog ? (
          <Dialog title={app.importWorkspace} actions={<><Btn>{app.cancel}</Btn><Btn t="confirm" primary>{app.chooseWorkspaceFolder}</Btn></>}>
            <span>{fill(app.importWorkspaceText, HOME)}</span>
            <span className="sc-help">{app.selectInWindow}</span>
          </Dialog>
        ) : null}>
          <ListRow name={WORKSPACE} text={projects(1)} action={app.openWorkspace} />
        </MyWorkspaces>
        {s.picking ? (
          <OsWindow picker="folder" title="Select a folder" address="This PC > Backup drive (E:)" files={[
            { name: OLD_WORKSPACE, folder: true, on: s.picked }, { name: "Photos", folder: true }, { name: "Scans", folder: true },
          ]} />
        ) : null}
      </>
    ),
});

export const TUTORIAL: TutorialDefinition = {
  id: "bring-existing-work",
  title: "Bring existing work into cAdtree",
  steps: [
    {
      id: "import-folder",
      title: "Import a folder as a project",
      summary: "**Create project** starts empty. **Import existing project** starts with a copy of files you already have.",
      scene: importFolder,
      notes: [
        "A folder that already is a cAdtree project keeps its name and its saved versions.",
        "Your original folder stays where it is, unchanged.",
      ],
    },
    {
      id: "work-in-the-copy",
      title: "Work in the copy",
      summary: "The project has its own copy of your files in its Main folder. Check that the copies use each other.",
      scene: workInCopy,
      notes: [
        "cAdtree does not rewrite links inside your files. Only the app that made them can.",
        "The copy and the old folder are not kept in step. Changes in the old folder do not reach cAdtree.",
      ],
    },
    {
      id: "save-imported-files",
      title: "Save the first version",
      summary: "Importing an ordinary folder does not save a version. Save one before you change anything.",
      scene: saveImported,
      notes: ["A version saves the whole project. If a later change goes wrong, you can bring these files back."],
    },
    {
      id: "import-workspace",
      title: "Import a whole workspace",
      summary: "Do you have a workspace that cAdtree made, for example on a backup drive? Copy it into this home in one go.",
      scene: importWorkspace,
      notes: [
        "This is only for a workspace that cAdtree made. For an ordinary folder, use **Import existing project**.",
        "The original workspace stays unchanged. Keep working only in the copy.",
      ],
    },
  ],
};
