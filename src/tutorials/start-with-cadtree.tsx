import { ArrowRight, FolderOpen, House, Plus } from "lucide-react";
import { BROWSER_SUPPORT } from "../utils/folder-access";
import { app, fill } from "./scenes/app-labels";
import { AppWindow, Btn, Copy, Dialog, EmptyPanel, Field, Msg, OsWindow, type OsFile } from "./scenes/kit";
import { ChangesPage, HOME, HOME_PATH, MAIN_PATH, MyWorkspaces, NameDialog, PROJECT, WORKSPACE, WorkspacePage, type Change } from "./scenes/screens";
import { defineScene, type TutorialDefinition } from "./types";

function Welcome({ dialog }: { dialog?: React.ReactNode }) {
  return (
    <AppWindow view="workspaces" dialog={dialog}>
      <div className="sc-welcome">
        <div className="sc-panel sc-path">
          <span className="sc-row"><i><House size={16} /></i><small>{app.openCaption}</small></span>
          <span className="sc-strong">{app.welcomeHome}</span>
          <span className="sc-muted">{app.welcomeText}</span>
          <Btn t="open-home" primary after={FolderOpen}>{app.openHome}</Btn>
        </div>
        <div className="sc-panel sc-path sc-dark">
          <span className="sc-row"><i><Plus size={16} /></i><small>{app.startCaption}</small></span>
          <span className="sc-strong">{app.startTitle}</span>
          <span>{app.startText}</span>
          <Btn t="start-home" after={ArrowRight}>{app.startHome}</Btn>
          <small>{app.startHint}</small>
        </div>
      </div>
    </AppWindow>
  );
}

function SetupDialog({ address, on }: { address: string; on?: boolean }) {
  return (
    <Dialog wide title={app.setupTitle} actions={<><Btn>{app.cancel}</Btn><Btn t="complete" primary off={!address}>{app.completeSetup}</Btn></>}>
      <span data-t="selected" style={{ position: "relative", alignSelf: "flex-start" }}>{app.selectedFolder} <b>{HOME}</b></span>
      <Field t="address" label={app.homeAddress} value={address} help={app.homeAddressHelp} on={on} />
      <span className="sc-btn-row"><Btn t="how-to" link fold="shut">{app.addressHowTo}</Btn></span>
    </Dialog>
  );
}

const chooseHome = defineScene<{ at: "welcome" | "prompt" | "window" | "setup"; made: boolean; folder: string; naming: boolean; menu: boolean }>({
  label: "Creating the home folder from the cAdtree welcome page",
  alsoShows: "a Windows folder window",
  start: { at: "welcome", made: false, folder: "", naming: false, menu: false },
  beats: [
    { say: "Click **Start my cAdtree home**.", at: "start-home", do: "click", set: { at: "prompt" } },
    { say: "cAdtree lists what to do next. Click **Choose folder**.", at: "choose", do: "click", set: { at: "window" } },
    { say: "Your computer opens a folder window. Go to Documents and click **New folder**.", at: "os-new", do: "click", set: { made: true, naming: true } },
    { say: "Name it Cadtree.", at: "os-home", type: { into: "folder", text: HOME }, set: { naming: false } },
    { say: "Right-click the new folder.", at: "os-home", do: "right-click", set: { menu: true } },
    { say: "Click **Copy as path**. You need the path in the next step.", at: "menu-Copy as path", do: "click", set: { menu: false } },
    { say: "With the folder still selected, click **Select Folder**.", at: "os-select", do: "click", set: { at: "setup" } },
    { say: "cAdtree now asks for the path you copied.", at: "address" },
  ],
  view: (s) => (
    <>
      <Welcome dialog={s.at === "prompt" ? (
        <Dialog title={app.chooseHomeTitle} actions={<><Btn>{app.cancel}</Btn><Btn t="choose" primary>{app.chooseFolder}</Btn></>}>
          <span>{app.chooseHomeText}</span>
          <span>{app.windowOpens}</span>
          <ol className="sc-steps"><li>{app.windowStep1}</li><li>{app.windowStep2}</li><li>{app.windowStep3}</li></ol>
        </Dialog>
      ) : s.at === "setup" ? <SetupDialog address="" on /> : null} />
      {s.at === "window" ? (
        <OsWindow picker="folder" title="Select a folder" address="This PC > Documents"
          files={[
            { name: "Invoices", folder: true },
            { name: "Photos", folder: true },
            ...(s.made ? [{ name: s.folder, folder: true, on: true, edit: s.naming, t: "os-home" }] : []),
          ]}
          menu={s.menu ? { items: ["Open", "Copy as path", "Rename", "Properties"], on: "Copy as path" } : undefined} />
      ) : null}
    </>
  ),
});

const finishSetup = defineScene<{ address: string; done: boolean }>({
  label: "Pasting the folder path into Complete home setup",
  start: { address: "", done: false },
  beats: [
    { say: "Press Ctrl+V to paste the path you copied.", at: "address", do: "press", keys: "Ctrl+V", set: { address: `"${HOME_PATH}"` } },
    { say: "Windows may add quotation marks. Leave them; cAdtree removes them.", at: "address" },
    { say: "Click **Complete setup**.", at: "complete", do: "click", set: { done: true } },
    { say: "**My workspaces** opens. Your home is ready.", at: "page" },
  ],
  view: (s) => s.done
    ? <MyWorkspaces><EmptyPanel title={app.firstWorkspace}>{app.firstWorkspaceText}</EmptyPanel></MyWorkspaces>
    : <Welcome dialog={<SetupDialog address={s.address} on />} />,
});

const createWorkspace = defineScene<{ at: "home" | "dialog" | "workspace"; name: string }>({
  label: "Creating a workspace on the My workspaces page",
  start: { at: "home", name: "" },
  beats: [
    { say: "Click **Create workspace**.", at: "create-workspace", do: "click", set: { at: "dialog" } },
    { say: "Type a name, for example a client or a kind of work.", at: "name", type: { into: "name", text: WORKSPACE } },
    { say: "Click **Create workspace**. cAdtree makes the folder.", at: "confirm", do: "click", set: { at: "workspace" } },
    { say: "The new workspace opens. The message shows where its folder is.", at: "message" },
  ],
  view: (s) => s.at === "workspace"
    ? <WorkspacePage message={<Msg>{app.workspaceCreated} {HOME}/{WORKSPACE}/.</Msg>}><EmptyPanel title={app.firstProject}>{app.firstProjectText}</EmptyPanel></WorkspacePage>
    : (
      <MyWorkspaces dialog={s.at === "dialog" ? <NameDialog title="createWorkspace" label="workspaceName" help="workspaceNameHelp" value={s.name} action="confirm" /> : null}>
        <EmptyPanel title={app.firstWorkspace}>{app.firstWorkspaceText}</EmptyPanel>
      </MyWorkspaces>
    ),
});

const projectMessage = (
  <Msg info action={<Btn t="copy-main" link icon={Copy}>{app.copyMainPath}</Btn>}>
    {fill(app.projectCreated, PROJECT, WORKSPACE, `projects/${PROJECT}/working/main`)}
  </Msg>
);

const createProject = defineScene<{ at: "workspace" | "dialog" | "project"; name: string }>({
  label: "Creating a project in the workspace",
  start: { at: "workspace", name: "" },
  beats: [
    { say: "Click **Create project**.", at: "create-project", do: "click", set: { at: "dialog" } },
    { say: "Type the name of the design.", at: "name", type: { into: "name", text: PROJECT } },
    { say: "Click **Create project**. cAdtree makes the project folder.", at: "confirm", do: "click", set: { at: "project" } },
    { say: "The project opens on **Changes**. It starts with one case, Main.", at: "tree-Main" },
    { say: "The message names the Main folder. That is where your files go.", at: "message" },
  ],
  view: (s) => s.at === "project"
    ? <ChangesPage message={projectMessage} changes={[]} />
    : (
      <WorkspacePage dialog={s.at === "dialog" ? <NameDialog title="createProject" label="projectName" help="projectNameHelp" value={s.name} action="confirm" /> : null}>
        <EmptyPanel title={app.firstProject}>{app.firstProjectText}</EmptyPanel>
      </WorkspacePage>
    ),
});

const FILES = ["Base.step", "Lamp.step", "Parts list.xlsx", "Shade.step"];
const putFiles = defineScene<{ explorer: boolean; address: string; addressOn: boolean; files: OsFile[]; changes: Change[] }>({
  label: "Opening the Main folder in File Explorer and putting files in it",
  alsoShows: "a Windows folder window",
  start: { explorer: false, address: "This PC > Documents", addressOn: false, files: [{ name: HOME, folder: true }, { name: "Invoices", folder: true }], changes: [] },
  beats: [
    { say: "Click **Copy Main folder path** in the message.", at: "copy-main", do: "click", set: { explorer: true } },
    { say: "Open File Explorer and click its address bar.", at: "os-address", do: "click", set: { addressOn: true, address: "" } },
    { say: "Press Ctrl+V, then Enter. The Main folder opens.", at: "os-address", do: "press", keys: "Ctrl+V, Enter", set: { address: MAIN_PATH, addressOn: false, files: [] } },
    { say: "Copy your files into this folder. From now on you edit them here.", at: "os-list", do: "press", keys: "Ctrl+V", set: { files: FILES.map((name) => ({ name })) } },
    { say: "Go back to the cAdtree tab. It checks the folder by itself.", at: "tab", do: "click", set: { explorer: false, changes: FILES.map((name) => ({ name, kind: "Added" as const })) } },
    { say: "Your files are listed as Added. You are ready to save a version.", at: "changed" },
  ],
  view: (s) => (
    <>
      <ChangesPage message={s.changes.length ? null : projectMessage} changes={s.changes} />
      {s.explorer ? <OsWindow title="File Explorer" address={s.address} addressOn={s.addressOn} files={s.files} /> : null}
    </>
  ),
});

export const TUTORIAL: TutorialDefinition = {
  id: "start-with-cadtree",
  title: "Start with cAdtree",
  steps: [
    {
      id: "home-folder",
      title: "Choose your home folder",
      summary: "cAdtree home is one folder on your computer. All your workspaces and projects live in it.",
      scene: chooseHome,
      notes: [
        `${BROWSER_SUPPORT} Safari and Firefox do not work.`,
        "Already have a home? Click **Open my cAdtree home** and choose that folder instead.",
        "The browser may ask before cAdtree can view and edit files in the folder. Allow it.",
        "On a Mac, select the folder and press Option+Command+C to copy its path.",
      ],
    },
    {
      id: "home-path",
      title: "Paste the path of your home",
      summary: "The browser lets cAdtree use the folder but does not say where it is. The path you paste fills that gap.",
      scene: finishSetup,
      notes: [
        "cAdtree uses this path when a button copies a folder path for you. It can compare only the last folder name with the folder you chose, so paste the path of that same folder.",
        "Did not copy it? **How to copy and use a folder address** in this window explains how.",
      ],
    },
    {
      id: "workspace",
      title: "Create a workspace",
      summary: "A workspace groups projects that belong together, for example by client, product or app.",
      scene: createWorkspace,
      notes: ["You can make more workspaces at any time. Each one is a folder inside your home."],
    },
    {
      id: "project",
      title: "Create a project",
      summary: "A project holds the files of one design and every version you save of it.",
      scene: createProject,
      notes: ["The project gets a folder with the same name. A character that Windows does not allow in folder names, such as a colon, becomes a dash."],
    },
    {
      id: "main-folder",
      title: "Put your files in the Main folder",
      summary: "Main is the working folder of your project. You edit the files there with the app you already use.",
      scene: putFiles,
      notes: [
        "To find the folder again, click **Copy working folder path** on the Changes page.",
        "Next time on this computer, click **Return to Cadtree** on the welcome page. The button shows the name of your home.",
        "Next tutorial: Save your first version.",
      ],
    },
  ],
};
