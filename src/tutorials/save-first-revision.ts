import type { TutorialDefinition } from "./start-tutorial";

export const SAVE_FIRST_REVISION_TUTORIAL: TutorialDefinition = {
  id: "save-first-revision",
  title: "Save your first version",
  steps: [
    {
      id: "cad-saves-and-revisions",
      title: "File saves and versions",
      summary: "Keep saving as usual in the app you use. Save a version in cAdtree when the work reaches a state worth keeping.",
      points: [
        "A version is a copy of the whole project as it is now, with your notes.",
        "Example: the mounting detail is finished after a clearance review.",
      ],
      visuals: [
        {
          src: "/tutorials/save-first-revision/step-1-saves-and-revisions.svg",
          alt: "Normal work has many file saves; cAdtree keeps fewer meaningful versions, V1 and V2.",
          caption: "A file save is not a version. Save a version at points worth keeping.",
          kind: "concept",
        },
      ],
    },
    {
      id: "open-working-folder",
      title: "Find your Main folder",
      summary: "Copy the Main folder path and open it on your computer. Your files go there.",
      points: [
        "At the top of Changes, click Copy working folder path. Right after you create a project, the message also offers Copy Main folder path.",
        "You can also use Settings: Working folder, then Copy path.",
        "For a file already listed in Changes, open its menu and choose Copy folder path.",
      ],
      visuals: [
        {
          src: "/tutorials/save-first-revision/step-2-main-folder-path.png",
          alt: "Changes page with Copy working folder path highlighted",
          caption: "1. Click Copy working folder path.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/save-first-revision/step-2-windows-address.png",
          alt: "Synthetic Windows File Explorer with the Main folder path pasted into the address bar",
          caption: "2. Paste it into the File Explorer address bar and press Enter.",
          kind: "os",
        },
        {
          src: "/tutorials/save-first-revision/step-2-copy-folder-path.png",
          alt: "Changes file list with a file menu open and Copy folder path highlighted",
          caption: "3. Later, a file's menu also offers Copy folder path.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "make-meaningful-change",
      title: "Add or change your files",
      summary: "Put files in the Main folder, or edit the ones there, and save them in your app.",
      points: [
        "Close files in your app before you save a version.",
      ],
      visuals: [
        {
          src: "/tutorials/save-first-revision/step-3-normal-cad-work.svg",
          alt: "Edit files in the Main folder, save them in your app, then return to cAdtree to review the changes.",
          caption: "Edit, save in your app, then return to cAdtree.",
          kind: "concept",
        },
      ],
    },
    {
      id: "review-changes",
      title: "Review the changes",
      summary: "Open Changes. cAdtree checks the folder when you come back to it.",
      points: [
        "Each file is listed as Added, Modified or Deleted.",
        "A changed file means its contents differ. cAdtree does not say what changed inside it.",
      ],
      note: "A version always saves the whole project. Notes can point at single files.",
      visuals: [
        {
          src: "/tutorials/save-first-revision/step-4-added-files.png",
          alt: "Changes page listing three added files beside the Save version form",
          caption: "The files you added appear in Changes.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "describe-the-change",
      title: "Say what changed",
      summary: "Fill in What changed. It is the one required line.",
      points: [
        "Open More detail to add Why and What you noticed.",
        "Use Add note on a file when the note belongs to that file.",
      ],
      visuals: [
        {
          src: "/tutorials/save-first-revision/step-5-summary.png",
          alt: "Save version form with What changed filled in and More detail open showing Why",
          caption: "1. Write What changed; add Why if it helps.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/save-first-revision/step-5-file-note.png",
          alt: "Changes page with a note written for Bracket.SLDPRT under File notes",
          caption: "2. Add a note to a file when you need one.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "save-revision",
      title: "Save the version",
      summary: "Click Save version. Your first version is V1.",
      points: [
        "Open History to see it with your notes.",
      ],
      visuals: [
        {
          src: "/tutorials/save-first-revision/step-6-save.png",
          alt: "Save version form with the Save version button highlighted",
          caption: "1. Click Save version.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/save-first-revision/step-6-history.png",
          alt: "History showing V1 with its notes and files",
          caption: "2. History keeps V1 and its notes.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "references",
      title: "Keep reference files",
      summary: "Attach the drawings, calculations or messages that explain a version.",
      points: [
        "While saving, use Attach reference files. Later, use References, then Add reference.",
        "A reference is kept with the version or file it belongs to.",
      ],
      note: "cAdtree stores a reference. It does not check what the document says.",
      nextHint: "Next: explore another design direction.",
      visuals: [
        {
          src: "/tutorials/save-first-revision/step-7-references.png",
          alt: "References page with Add reference highlighted",
          caption: "Add reference files in References.",
          kind: "cadtree",
        },
      ],
    },
  ],
};
