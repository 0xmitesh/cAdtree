import type { TutorialDefinition } from "./start-tutorial";

export const BRING_EXISTING_WORK_TUTORIAL: TutorialDefinition = {
  id: "bring-existing-work",
  title: "Bring existing work into cAdtree",
  steps: [
    {
      id: "create-or-import",
      title: "Create or import?",
      summary: "Create starts new work. Import copies existing work into your Cadtree Home.",
      points: [
        "Import existing workspace is for a workspace that cAdtree already made.",
        "For an ordinary folder of files, open a workspace and choose Import existing project.",
      ],
      visuals: [
        {
          src: "/tutorials/bring-existing-work/step-1-create-or-import.svg",
          alt: "Create workspace and Create project start new managed work. Import existing workspace copies a cAdtree workspace; Import existing project can copy an ordinary CAD folder.",
          caption: "Choose Create for new work; choose Import for existing work.",
          kind: "concept",
        },
      ],
    },
    {
      id: "import-workspace",
      title: "Import an existing workspace",
      summary: "In My workspaces, open Home options and choose Import existing workspace.",
      points: [
        "Select the workspace folder itself, not its parent or a Cadtree Home.",
        "When the copy is ready, the workspace opens.",
      ],
      visuals: [
        {
          src: "/tutorials/bring-existing-work/step-2-import-action.png",
          alt: "My workspaces page with Home options open and Import existing workspace highlighted",
          caption: "1. Open Home options and choose Import existing workspace.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/bring-existing-work/step-2-import-dialog.png",
          alt: "Import existing workspace dialog with Choose workspace folder highlighted",
          caption: "2. Click Choose workspace folder.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/bring-existing-work/step-2-windows-workspace.png",
          alt: "Synthetic Windows folder picker at Documents, Engineering, with Client A selected and a cursor over Select Folder.",
          caption: "3. Select the workspace folder and click Select Folder.",
          kind: "os",
        },
      ],
    },
    {
      id: "workspace-copy",
      title: "What happens to the workspace?",
      summary: "cAdtree makes a checked copy inside Cadtree Home. The original stays unchanged.",
      points: [
        "The copy includes projects, saved versions and unsaved changes.",
        "Work only in the copy. The two are not kept in step.",
      ],
      visuals: [
        {
          src: "/tutorials/bring-existing-work/step-3-workspace-copy.svg",
          alt: "Existing Client A cAdtree workspace stays at Documents/Engineering/Client A. A verified independent copy is registered inside Cadtree Home, including projects, history and working edits.",
          caption: "Import copies and checks the workspace; it does not move the original.",
          kind: "concept",
        },
      ],
    },
    {
      id: "import-project",
      title: "Import an existing project",
      summary: "Inside a workspace, choose Import existing project.",
      points: [
        "Save and close your files first. Select the project folder itself.",
        "An ordinary folder becomes a new project named after it. A complete cAdtree project keeps its saved versions.",
      ],
      visuals: [
        {
          src: "/tutorials/bring-existing-work/step-4-import-action.png",
          alt: "Workspace page with Import existing project highlighted beside Create project",
          caption: "1. Click Import existing project.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/bring-existing-work/step-4-import-dialog.png",
          alt: "Import existing project dialog with Choose project folder highlighted",
          caption: "2. Click Choose project folder.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/bring-existing-work/step-4-windows-project.png",
          alt: "Synthetic Windows folder picker at Documents, Engineering, with Bracket Assembly selected and a cursor over Select Folder.",
          caption: "3. Select the project folder and click Select Folder.",
          kind: "os",
        },
      ],
    },
    {
      id: "managed-working-copy",
      title: "Your files and cAdtree's copy",
      summary: "For an ordinary folder, cAdtree copies your files into the new project's Main folder (working/main).",
      points: [
        "Edit the copy in Main from now on. Your original folder stays unchanged.",
        "Importing an ordinary folder does not save a version. Save the first one yourself.",
      ],
      note: "Check links between files in the copy. cAdtree does not rewrite links inside your files.",
      visuals: [
        {
          src: "/tutorials/bring-existing-work/step-5-managed-files.svg",
          alt: "The original Bracket Assembly folder stays unchanged. The new project inside Cadtree Home contains working/main for editing and a separate vault for saved versions.",
          caption: "Work in working/main. The original is a separate copy.",
          kind: "concept",
        },
      ],
    },
    {
      id: "imported-and-ready",
      title: "Copy the Main folder path now",
      summary: "The imported project opens. Copy its Main folder path so you can find the files you will edit.",
      points: [
        "Click Copy Main folder path in the message, or Copy working folder path at the top of Changes.",
        "You can also use Settings: Working folder, then Copy path.",
        "Open that folder on your computer, then save your first version.",
      ],
      nextHint: "Next: save your first version.",
      visuals: [
        {
          src: "/tutorials/bring-existing-work/step-6-managed-main.png",
          alt: "Imported project's Changes page listing the copied files as Added",
          caption: "1. The copied files appear in Changes.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/bring-existing-work/step-6-main-folder-path.png",
          alt: "Message after the import with Copy Main folder path highlighted",
          caption: "2. Click Copy Main folder path.",
          kind: "cadtree",
        },
      ],
    },
  ],
};
