import type { TutorialDefinition } from "./start-tutorial";

export const COMPARE_APPLY_RECOVER_TUTORIAL: TutorialDefinition = {
  id: "compare-apply-recover",
  title: "Compare, copy and bring back",
  steps: [
    {
      id: "compare-before-deciding",
      title: "Compare before deciding",
      summary: "Before you bring work from a case into Main, compare the saved versions.",
      points: [
        "In the example, Lightweight bracket starts at V3 and reaches V5. Main continues to V6.",
      ],
      visuals: [
        {
          src: "/tutorials/compare-apply-recover/step-1-compare-directions.svg",
          alt: "Main and Lightweight bracket share V3. The case continues through V4 to V5; Main continues to V6. Compare V6 with V5 before deciding.",
          caption: "Compare saved versions before deciding what to reuse.",
          kind: "concept",
        },
      ],
    },
    {
      id: "compare-saved-revisions",
      title: "Compare two versions",
      summary: "In History, select a version and click Compare.",
      points: [
        "Choose From and To. Swap reverses them.",
        "Compare shows which files differ, with the notes saved on each version.",
      ],
      visuals: [
        {
          src: "/tutorials/compare-apply-recover/step-2-compare-action.png",
          alt: "History with version details and Compare highlighted",
          caption: "1. Click Compare.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/compare-apply-recover/step-2-compare-dialog.png",
          alt: "Compare saved versions from V6 on Main to V5 on Lightweight bracket",
          caption: "2. Choose From and To and read the differences.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "understand-the-differences",
      title: "What a difference means",
      summary: "A difference means a file was added, removed or its contents changed.",
      points: [
        "It does not prove the shape changed, or that the parts still fit. Check them in your app.",
      ],
      visuals: [
        {
          src: "/tutorials/compare-apply-recover/step-3-file-evidence.svg",
          alt: "A comparison of V6 and V5 shows file differences and notes, not geometry or fit.",
          caption: "File differences are evidence, not an engineering check.",
          kind: "concept",
        },
      ],
    },
    {
      id: "copy-from-case",
      title: "Copy files from a case",
      summary: "To reuse work, select a version of the case and choose Copy files from that case.",
      points: [
        "Tick the files you want. A file changed on both sides needs Keep mine or Take theirs.",
        "Copy files writes them and saves a new version for you.",
      ],
      note: "Copied parts may not fit newer assemblies. Open the result in your app and check it.",
      visuals: [
        {
          src: "/tutorials/compare-apply-recover/step-4-copy-action.png",
          alt: "Version details with Copy files from Lightweight bracket highlighted",
          caption: "1. Choose Copy files from the case.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/compare-apply-recover/step-4-copy-dialog.png",
          alt: "Copy files dialog listing changed, added and removed files with tick boxes",
          caption: "2. Review the list and click Copy files.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/compare-apply-recover/step-4-copy-saved.png",
          alt: "History showing the new version V7 with a dashed link from the case",
          caption: "3. The result is saved. A dashed line shows where it came from.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "bring-back",
      title: "Bring back an earlier version",
      summary: "To make a case match one of its earlier versions, select it and choose Bring back.",
      points: [
        "Review the list, then click Bring back. A new version is saved, and later versions stay in History.",
        "If you have unsaved changes, choose Save my changes first or Discard them.",
      ],
      visuals: [
        {
          src: "/tutorials/compare-apply-recover/step-5-bring-back-action.png",
          alt: "Version details with Bring back onto Main highlighted",
          caption: "1. Choose Bring back onto Main.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/compare-apply-recover/step-5-bring-back-dialog.png",
          alt: "Bring back dialog listing the files that will be restored, replaced or removed",
          caption: "2. Review and click Bring back.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "one-file",
      title: "Get or discard single files",
      summary: "Pick a file in History to see its versions, then use Get this version for just that file.",
      points: [
        "Get this version leaves an unsaved change. Save it, or Discard it.",
        "Discard puts unsaved files back to the latest version. Replaced contents are kept in the project's Discarded folder.",
      ],
      visuals: [
        {
          src: "/tutorials/compare-apply-recover/step-6-get-version.png",
          alt: "History filtered to one file with Get this version highlighted",
          caption: "1. Choose the file, then Get this version.",
          kind: "cadtree",
        },
        {
          src: "/tutorials/compare-apply-recover/step-6-discard.png",
          alt: "Changes page with one changed file and Discard all highlighted",
          caption: "2. Discard undoes unsaved changes.",
          kind: "cadtree",
        },
      ],
    },
    {
      id: "export-and-offline",
      title: "Export a copy",
      summary: "Export a copy writes any saved version to a folder you choose, to look at or share.",
      points: [
        "You can include that version's references.",
        "Without cAdtree, open _RESTORE cAdtree.html in the project folder to get your files back.",
      ],
      nextHint: "You have finished the tutorials.",
      visuals: [
        {
          src: "/tutorials/compare-apply-recover/step-7-export.png",
          alt: "Export a copy dialog with the complete project selected",
          caption: "Choose what to export, then choose a folder.",
          kind: "cadtree",
        },
      ],
    },
  ],
};
