import type { TutorialDefinition } from "./start-tutorial";

export const EXPLORE_DESIGN_ALTERNATIVES_TUTORIAL: TutorialDefinition = {
  id: "explore-design-alternatives",
  title: "Explore design alternatives",
  steps: [
    {
      id: "when-to-use-case",
      title: "Try another direction",
      summary: "A design case lets you try an idea without changing Main.",
      points: [
        "A case starts from a saved version and has its own folder and history.",
        "Example: a lighter bracket, while Main keeps the current design.",
      ],
      visuals: [
        {
          src: "/tutorials/explore-design-alternatives/step-1-design-directions.svg",
          alt: "Main continues while the Lightweight bracket case starts from V3 and keeps its own versions.",
          caption: "A design case is a second line of work from a saved version.",
          kind: "concept",
        },
      ],
    },
    {
      id: "choose-saved-revision",
      title: "Start from a saved version",
      summary: "In History, select the version to start from.",
      points: [
        "Choose Create design case from this version.",
      ],
      visuals: [
        {
          src: "/tutorials/explore-design-alternatives/step-2-choose-revision.png",
          alt: "History graph with Main and the Lightweight bracket case",
          caption: "1. In History, select a version.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/explore-design-alternatives/step-2-create-action.png",
          alt: "Version details with Create design case from this version highlighted",
          caption: "2. Click Create design case from this version.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "create-design-case",
      title: "Name the case",
      summary: "Give the case a name. Why is optional.",
      points: [
        "cAdtree creates a folder for the case with the files of that version.",
      ],
      visuals: [
        {
          src: "/tutorials/explore-design-alternatives/step-3-create-dialog.png",
          alt: "Create design case dialog with Stiffer mount as Case name and a short Why",
          caption: "Example: a case named Stiffer mount.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "separate-case-folder",
      title: "Each case has its own folder",
      summary: "Main uses working/main. A case uses working/ followed by its name.",
      points: [
        "With the case open, click Copy working folder path at the top of Changes, or use Settings: Working folder, then Copy path.",
        "Open that folder in your app before you edit.",
      ],
      visuals: [
        {
          src: "/tutorials/explore-design-alternatives/step-4-working-locations.svg",
          alt: "One project with separate folders, working/main and working/Lightweight bracket, and one shared history of saved versions.",
          caption: "Two folders to edit, one project history.",
          kind: "concept",
        },
        {
          src: "/tutorials/explore-design-alternatives/step-4-case-folder-path.png",
          alt: "Changes page of the Lightweight bracket case with Copy working folder path highlighted",
          caption: "Copy the case folder path at the top of Changes.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "switch-active-case",
      title: "Switch cases",
      summary: "Pick a case in the Explorer. The page header shows the case you are in.",
      points: [
        "Switching never moves or overwrites files in another case.",
      ],
      visuals: [
        {
          src: "/tutorials/explore-design-alternatives/step-5-explorer.png",
          alt: "Explorer listing Main and Lightweight bracket under the project",
          caption: "1. Choose a case in the Explorer.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/explore-design-alternatives/step-5-main-active.png",
          alt: "Page header reading Case: Main",
          caption: "2. Main is open.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/explore-design-alternatives/step-5-case-active.png",
          alt: "Page header reading Case: Lightweight bracket",
          caption: "3. The design case is open.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "independent-histories",
      title: "Histories stay separate",
      summary: "Versions you save in a case do not change Main.",
      points: [
        "Under Design cases you can Compare with Main, or Hide case and later Unhide it.",
        "Hiding keeps the case, its folder and its versions.",
      ],
      nextHint: "Next: compare, copy and bring back.",
      visuals: [
        {
          src: "/tutorials/explore-design-alternatives/step-6-independent-history.svg",
          alt: "Main and the design case continue separately from V3: the case saves V4 and V5, and Main saves V6.",
          caption: "Each case keeps its own line of versions.",
          kind: "concept",
        },
        {
          src: "/tutorials/explore-design-alternatives/step-6-saved-histories.png",
          alt: "History graph with Main and Lightweight bracket on separate lines",
          caption: "History shows both lines.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/explore-design-alternatives/step-6-design-cases.png",
          alt: "Design cases list with Compare with Main and Hide case",
          caption: "Manage cases under Design cases.",
          kind: "cadtree",
        },
      ],
    },
  ],
};
