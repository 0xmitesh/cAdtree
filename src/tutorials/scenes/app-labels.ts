/**
 * Every cAdtree button, label and message a tutorial scene shows, listed under the file it comes from.
 * `{}` stands for a name, number or path the app fills in.
 * scenes.test.ts fails when a text is no longer in its file, so a scene cannot name a control that is gone.
 */
export const APP_TEXT = {
  "src/app/NavigationRail.tsx": {
    navWorkspaces: "My workspaces",
    navHistory: "History",
    navChanges: "Changes",
    navReferences: "References",
    navSettings: "Settings",
    navLearn: "Learn cAdtree",
    railProject: "PROJECT",
  },
  "src/components/WorkspaceTree.tsx": {
    explorer: "EXPLORER",
  },
  "src/components/HomeWelcome.tsx": {
    welcomeHome: "Welcome home.",
    welcomeText: "Already use cAdtree? Open your home folder to carry on. New here? Choose Start my cAdtree home.",
    openHome: "Open my cAdtree home",
    startTitle: "Start something worth keeping.",
    startText: "Create your cAdtree home: one place for your workspaces, projects and saved design history.",
    startHome: "Start my cAdtree home",
    returnTo: "Return to {}",
  },
  "src/components/HomeWorkspacesView.tsx": {
    chooseHomeTitle: "Choose your new home folder",
    chooseHomeText: "Use a dedicated empty folder, for example a new folder named Cadtree.",
    homeEyebrow: "CADTREE HOME",
    myWorkspaces: "My workspaces",
    createWorkspace: "Create workspace",
    switchHome: "Switch home",
    homeOptions: "Home options",
    firstWorkspace: "Create your first workspace",
    firstWorkspaceText: "Group projects by client, app, or any name that works for you.",
    workspaceName: "Workspace name",
    workspaceNameHelp: "A new folder will be allocated inside {} automatically.",
    cancel: "Cancel",
  },
  "src/components/ChooseFolderPrompt.tsx": {
    chooseFolder: "Choose folder",
    windowOpens: "In the window that opens:",
    windowStep1: "Create or find the folder.",
    windowStep2: "Copy the folder's path.",
    windowStep3: "Select the folder. Paste the path if cAdtree asks for it.",
  },
  "src/components/FolderAddressDialog.tsx": {
    setupTitle: "Complete home setup",
    selectedFolder: "Selected folder:",
    homeAddress: "cAdtree home folder address",
    homeAddressHelp: "Paste the full address of the selected folder.",
    addressHowTo: "How to copy and use a folder address",
    completeSetup: "Complete setup",
  },
  "src/App.tsx": {
    workspaceCreated: "Created workspace at",
    projectCreated: "Created project \"{}\". Put your files in {}/{}/.",
    copyMainPath: "Copy Main folder path",
  },
  "src/components/WorkspaceProjectsView.tsx": {
    workspaceEyebrow: "YOUR LOCAL WORKSPACE",
    workspaceText: "Your projects, together in one workspace.",
    createProject: "Create project",
    importProject: "Import existing project",
    workspaceProjects: "Workspace projects",
    firstProject: "Add your first project",
    firstProjectText: "Create an empty project, or import a checked copy of an existing folder of files. Your original stays untouched.",
    projectName: "Project name",
    projectNameHelp: "A new project folder will be created inside {} automatically.",
  },
  "src/components/ProjectContextHeader.tsx": {
    caseLabel: "Case:",
  },
  "src/components/ChangesCaptureView.tsx": {
    changes: "Changes",
    changesText: "What changed, and why it matters.",
    copyWorkingPath: "Copy working folder path",
    firstVersion: "· First version",
    since: "· Since",
    noChanges: "No changes since {}",
    noChangesText: "Your working folder matches the saved project state.",
    changedFile: "changed file",
    readyFirst: "Ready for your first version",
    readyFirstText: "Put your design files in {}. cAdtree checks it when you come back to this tab or window, so you can save V1 here.",
    saveVersion: "Save version",
    saveVersionText: "Saves the complete project state, with your notes and reference files.",
    whatChanged: "What changed",
    whatChangedHint: "e.g. Refine housing clearance",
    addNote: "Add note",
    saveClose: "Save and close your files in the app you use before saving a version.",
  },
} as const;

type Files = typeof APP_TEXT;
export type AppTextKey = { [F in keyof Files]: keyof Files[F] }[keyof Files];

/** Text that comes from the app, not from the tutorial. Kit components accept nothing else as a label. */
export type AppText = string & { readonly __appText: true };

export const app = Object.assign({}, ...Object.values(APP_TEXT)) as Record<AppTextKey, AppText>;

/** Fills the `{}` places of an app text in order. */
export function fill(text: AppText, ...values: string[]): AppText {
  let index = 0;
  return text.replace(/\{\}/g, () => values[index++] ?? "") as AppText;
}

/** Names on Windows screens that a tutorial may print in bold. */
export const WINDOWS_TEXT = ["New folder", "Copy as path", "Select Folder"] as const;
