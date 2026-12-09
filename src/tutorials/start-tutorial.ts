import { BROWSER_SUPPORT } from "../utils/folder-access";

export interface TutorialHierarchyNode {
  label: string;
  detail: string;
  depth: number;
  highlight?: boolean;
}

export type TutorialVisualKind = "cadtree" | "os" | "concept";

export interface TutorialVisualAsset {
  src: string;
  alt: string;
  caption: string;
  kind: TutorialVisualKind;
}

export interface TutorialStep {
  id: string;
  title: string;
  /** Shown before the summary: something the reader must have before they start. */
  requirement?: string;
  summary: string;
  points: string[];
  note?: string;
  nextHint?: string;
  hierarchy?: TutorialHierarchyNode[];
  visuals?: TutorialVisualAsset[];
}

export interface TutorialDefinition {
  id: string;
  title: string;
  steps: TutorialStep[];
}

export const START_TUTORIAL: TutorialDefinition = {
  id: "start-with-cadtree",
  title: "Start with cAdtree",
  steps: [
    {
      id: "create-connect-home",
      title: "Create or open your Cadtree Home",
      requirement: `${BROWSER_SUPPORT} Safari and Firefox do not work.`,
      summary: "Cadtree Home is one folder on your computer that holds your workspaces and projects. Read this before you click: you copy the folder's path inside the folder picker, before you select it.",
      points: [
        "New home: click Start my Cadtree home. In the folder picker, open Documents and make an empty folder named Cadtree.",
        "Existing home: click Open my Cadtree home and find its folder in the picker.",
        "Before you select the folder, right-click it and copy its path. Windows 11: Copy as path (or Ctrl+Shift+C). macOS: hold Option, right-click and choose Copy \"Cadtree\" as Pathname.",
        "Then select that folder. cAdtree asks for its address next, so you can paste it straight away.",
        "No copy option in your picker? Copy the path in File Explorer or Finder first.",
        "Coming back on this computer: click Return to Cadtree (the button shows your home's name). You paste the path again only if cAdtree asks.",
      ],
      visuals: [
        {
          src: "/tutorials/start-with-cadtree/step-2-start-home.png",
          alt: "cAdtree welcome screen with the Start my Cadtree home button highlighted",
          caption: "1. Click Start my Cadtree home, or Open my Cadtree home.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/start-with-cadtree/step-1-windows-picker-copy-as-path.svg",
          alt: "Synthetic Windows Select Folder dialog with the Cadtree folder right-clicked and the cursor on Copy as path, Ctrl+Shift+C",
          caption: "2. In the picker, right-click the folder and choose Copy as path.",
          kind: "os",
        },
        {
          src: "/tutorials/start-with-cadtree/step-2-windows-select-folder.svg",
          alt: "Synthetic Windows Select Folder dialog showing Documents and the empty Cadtree folder selected with a mouse cursor on Select Folder",
          caption: "3. Select that folder.",
          kind: "os",
        },
      ],
    },
    {
      id: "copy-home-address",
      title: "Paste the home path",
      summary: "When cAdtree asks you to complete home setup, paste the path you copied in the folder picker.",
      points: [
        "Windows may add quotation marks around the path. Paste it as it is; cAdtree removes them.",
        "Example: C:\Users\you\Documents\Cadtree. Use the path of your own folder.",
        "Did not copy it? Open How to copy and use a folder address in the same window.",
      ],
      note: "The browser can use the folder you select but cannot read or check its full path. cAdtree uses what you paste when its buttons copy a path, such as Copy home path.",
      visuals: [
        {
          src: "/tutorials/start-with-cadtree/step-2-complete-home-setup.png",
          alt: "Complete home setup dialog with C:\Users\you\Documents\Cadtree in Cadtree home folder address and Complete setup highlighted",
          caption: "Paste the folder path and click Complete setup.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "workspace",
      title: "Create a workspace",
      summary: "A workspace groups related projects, for example by client, product or app.",
      points: [
        "cAdtree creates the workspace folder inside Cadtree Home for you.",
      ],
      visuals: [
        {
          src: "/tutorials/start-with-cadtree/step-3-my-workspaces.png",
          alt: "My workspaces page with the Create workspace button highlighted",
          caption: "1. Click Create workspace.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/start-with-cadtree/step-3-create-workspace-dialog.png",
          alt: "Create workspace dialog with My Workspace entered as the workspace name",
          caption: "2. Name the workspace and create it.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "project",
      title: "Create a project",
      summary: "A project holds the files and saved versions of one design.",
      points: [
        "cAdtree creates the project folder and its Main folder (working/main), then opens the project.",
      ],
      visuals: [
        {
          src: "/tutorials/start-with-cadtree/step-4-workspace-projects.png",
          alt: "Workspace page with the Create project button highlighted",
          caption: "1. Click Create project.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/start-with-cadtree/step-4-create-project-dialog.png",
          alt: "Create project dialog with My Project entered as the project name",
          caption: "2. Name the project and create it.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "main-folder-path",
      title: "Copy the Main folder path now",
      summary: "Right after you create a project, copy the path of its Main folder so you can find it and put your files there.",
      points: [
        "Click Copy Main folder path in the message that appears after you create the project.",
        "To find it again, use Copy working folder path at the top of Changes, or Settings: Working folder, then Copy path.",
        "In File Explorer press Ctrl+L, paste the path and press Enter. In Finder use Go, then Go to Folder.",
        "Put your files in this folder. These are the files you will edit.",
      ],
      visuals: [
        {
          src: "/tutorials/start-with-cadtree/step-5-main-folder-path.png",
          alt: "New project with Copy Main folder path highlighted in the message that appears after creating it",
          caption: "Click Copy Main folder path, then open the folder on your computer.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "ready-to-work",
      title: "Ready to work",
      summary: "Your project is ready. Edit files in the Main folder with the app you use.",
      points: [
        "cAdtree checks the folder for changes when you return to it.",
      ],
      hierarchy: [
        {
          label: "Cadtree Home",
          detail: "C:\\Users\\you\\Documents\\Cadtree",
          depth: 0,
        },
        {
          label: "My Workspace",
          detail: "Workspace folder inside Cadtree Home",
          depth: 1,
        },
        {
          label: "My Project",
          detail: "Project folder inside My Workspace",
          depth: 2,
          highlight: true,
        },
        {
          label: "working/main",
          detail: "Main folder: your files go here",
          depth: 3,
          highlight: true,
        },
      ],
      nextHint: "Next: save your first version.",
    },
  ],
};

export function clampTutorialStep(index: number, totalSteps: number): number {
  if (totalSteps <= 0) return 0;
  return Math.max(0, Math.min(totalSteps - 1, index));
}
