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
    importWorkspace: "Import existing workspace",
    chooseWorkspaceFolder: "Choose workspace folder",
    importWorkspaceText: "Create a checked copy inside {}, including changes you have not saved as a version yet. The original workspace and its files remain untouched.",
    openWorkspace: "Open workspace",
    cancel: "Cancel",
  },
  "src/components/ChooseFolderPrompt.tsx": {
    chooseFolder: "Choose folder",
    windowOpens: "In the window that opens:",
    windowStep1: "Create or find the folder.",
    windowStep2: "Copy the folder's path.",
    windowStep3: "Select the folder. Paste the path if cAdtree asks for it.",
    selectInWindow: "In the window that opens, select the folder. cAdtree will not ask for its path.",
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
    importedWorkspace: "Copy ready and checked. Continue working in",
    importedWorkspaceOriginal: "The original workspace was left unchanged; keep working only in this copy.",
    importedProject: "Continue working in this copy: {}/{}.",
    importedOriginal: "was left unchanged and is not tracked by this project. Open the new copy in the app you use and check its references. Save the first version yourself.",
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
    chooseProjectFolder: "Choose project folder",
    importText: "Import a checked copy inside {}. An ordinary folder of files becomes a new project named after the folder. A complete cAdtree project keeps its name, file identities and saved history. The original folder and its files remain untouched.",
    importClose: "Save and close your files in the app you use before selecting the folder. Continue working in the new copy after import and check that its links to other files still work.",
    openProject: "Open project",
    ready: "Ready",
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
    upToDate: "· Up to date",
    discardAll: "Discard all…",
    unchangedFile: "unchanged file",
    attachReferences: "+ Attach reference files",
    fileNotes: "File notes",
    noteAppliesTo: "Note applies to",
  },
  "src/components/NoteEditor.tsx": {
    moreDetail: "More detail",
    why: "Why",
    noticed: "What you noticed",
  },
  "src/components/HistoryRecoveryView.tsx": {
    historyText: "A clear view of how your design evolved.",
    graph: "Graph",
    list: "List",
    noHistory: "Your design history starts here",
    noHistoryText: "Save your first version to preserve the complete project.",
    reviewChanges: "Review changes",
    latestOnCase: "Latest on this case",
    compare: "Compare",
    bringBackOnto: "Bring back onto {}…",
    copyFilesFrom: "Copy files from {}…",
    tabReferences: "Saved references",
    tabFiles: "Changed files",
    baseline: "First version",
    inThisVersion: "in this version",
    baselineText: "The first complete project state; no earlier version to compare.",
    comparedWith: "Compared with",
    comparedCounts: "· {} added · {} modified · {} deleted",
    noteLink: "Note",
    getVersion: "Get this version",
    createCaseFrom: "Create design case from this version",
    exportCopy: "Export a copy",
    tabNotes: "Notes",
    fileSpecificNotes: "File-specific notes",
    startedFrom: "Started from {} on {}",
    showHiddenCases: "Show hidden cases",
  },
  "src/components/RevisionGraph.tsx": {
    projectStates: "· complete project states",
    latest: "Latest",
    copiedFrom: "copied from {}",
    broughtBack: "brought back {}",
  },
  "src/components/ReferencesView.tsx": {
    referencesText: "Find the sources saved with your project and see where they belong.",
    addReferenceOpen: "Add reference…",
    addReference: "Add reference",
    referenceFiles: "Reference files",
    referenceNote: "Note (optional)",
    referenceNoteHint: "What is this reference for?",
    referenceScope: "Applies to the whole project. It is included whenever you save a version. To link a reference to one specific file, attach it when you save a version.",
    referenceAdd: "Add",
    noReferences: "No references yet. Use Add reference, or attach files when you save a version.",
    referenceUse: "Applies to the whole project. It is included in the next version you save.",
  },
  "src/app/useCaptureActions.ts": {
    savedVersion: "Saved {} on this case.",
  },
  "src/components/CreateBranchDialog.tsx": {
    createCase: "Create design case",
    createCaseText: "Creates an independent working copy with {} and {}, including empty folders. The saved version itself is shared and is not copied again.",
    caseName: "Case name",
    createCaseWhy: "Why",
    createCaseWhyHint: "Optional: why are you trying this?",
  },
  "src/components/DesignCases.tsx": {
    designCases: "Design cases",
    casesText: "Hiding a case keeps its folder and saved history. Main can't be hidden.",
    caseActive: "Active",
    currentCase: "· Current case",
    compareWithMain: "Compare with Main",
    hideCase: "Hide case",
    unhideCase: "Unhide",
  },
  "src/app/useBranchActions.ts": {
    caseCreated: "Created and verified \"{}\". Open {}/{} in the app you use.",
  },
  "src/app/useReferenceActions.ts": {
    referenceIncluded: "included whenever you save a version.",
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

/** Names on Windows and browser screens that a tutorial may print in bold. */
export const WINDOWS_TEXT = ["New folder", "Copy as path", "Select Folder", "Choose Files", "Open"] as const;
