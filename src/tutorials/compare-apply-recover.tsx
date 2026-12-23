import type { ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import { app, fill, type AppText } from "./scenes/app-labels";
import { Btn, ChevronDown, Dialog, Field, Msg, OsWindow, Pick } from "./scenes/kit";
import { ChangesPage, HistoryPage, HOME, PROJECT, type Change, type HistoryFile, type Version } from "./scenes/screens";
import { defineScene, type TutorialDefinition } from "./types";

const CASE = "Taller stand";
const CASES = ["Main", CASE];
const LAMP = "Lamp.step";
const PARTS = "Parts list.xlsx";
const SHADE = "Shade.step";
const SHADE_NOTE = "Thinner material";
const KEPT = "2026-12-23 14.05";
const EXPORTED = `${PROJECT} - Main - V7`;

const VERSIONS: Version[] = [
  { n: 1, summary: "First complete lamp" },
  { n: 2, summary: "Wider base, so it does not tip", parent: 1 },
  { n: 3, summary: "Stand 60 mm taller", on: CASE, parent: 2 },
  { n: 4, summary: "Lighter shade", parent: 2 },
  { n: 5, summary: "Longer cable for the tall stand", on: CASE, parent: 3 },
  { n: 6, summary: `Copied 1 file from ${CASE}`, parent: 4, from: 5, how: "copied" },
  { n: 7, summary: "Brought back V2", parent: 6, from: 2, how: "brought" },
];
/** What the Files tab lists for each version, compared with the version before it. */
const CHANGED: Record<number, HistoryFile[]> = {
  2: [{ name: "Base.step", kind: "Modified" }],
  4: [{ name: PARTS, kind: "Modified" }, { name: SHADE, kind: "Modified", note: SHADE_NOTE }],
  5: [{ name: PARTS, kind: "Modified" }],
  7: [LAMP, PARTS, SHADE].map((name) => ({ name, kind: "Modified" })),
};
const versionText = (n: number) => `V${n} · ${VERSIONS[n - 1].on ?? "Main"} · ${VERSIONS[n - 1].summary}`;

/** The History page of Main with the versions up to `last`. */
function MainHistory({ last, picked, message, dialog }: { last: number; picked?: number; message?: ReactNode; dialog?: ReactNode }) {
  const files = picked ? CHANGED[picked] ?? [] : [];
  return <HistoryPage cases={CASES} versions={VERSIONS.slice(0, last)} selected={picked} files={files} unchanged={4 - files.length} message={message} dialog={dialog} />;
}

function Endpoint({ t, side, text, version, options, on }: { t: string; side: AppText; text: AppText; version: number; options?: boolean; on?: boolean }) {
  return (
    <div className="sc-field">
      <span>{side} <span className="sc-help">· {text}</span></span>
      <span className={`sc-input${on ? " on" : ""}`} data-t={t}>
        <span className="sc-clip">{versionText(version)}</span><ChevronDown size={12} />
        {options ? <span className="sc-options">{[5, 4, 3, 2, 1].map((n) => <span key={n} className={n === version ? "on" : ""} data-t={`option-${n}`}>{versionText(n)}</span>)}</span> : null}
      </span>
    </div>
  );
}

function CompareDialog({ from, list }: { from: number; list: boolean }) {
  // V3 to V5 changed one file; V4 to V5 differs in three.
  const files = from === 4 ? [LAMP, PARTS, SHADE] : [PARTS];
  return (
    <Dialog title={app.compareTitle} wide actions={<Btn t="close-comparison">{app.compareClose}</Btn>}>
      <span className="sc-help">{app.compareText}</span>
      <div className="sc-ends">
        <Endpoint t="from" side={app.compareFrom} text={app.compareStart} version={from} options={list} on={list} />
        <Btn icon={ArrowLeftRight}>{app.compareSwap}</Btn>
        <Endpoint t="to" side={app.compareTo} text={app.compareState} version={5} />
      </div>
      <span className="sc-help">{app.compareNotes}</span>
      <span data-t="counts" style={{ position: "relative" }}><b>0</b> added &#160; <b>0</b> deleted &#160; <b>{files.length}</b> modified &#160; <b>{4 - files.length}</b> unchanged</span>
      {files.map((name) => (
        <div className="sc-col" key={name} data-t={`compared-${name}`} style={{ position: "relative", gap: 4 }}>
          <span className="sc-row"><b className="sc-grow">{name}</b><span className="sc-badge Modified">Modified</span></span>
          <div className="sc-pair">
            {[from, 5].map((n, index) => (
              <span key={n}>
                <span>{index ? app.compareTo : app.compareFrom} · V{n}</span>
                {n === 4 && name === SHADE
                  ? <><b>{app.compareFileNotes} V4</b><span>{SHADE_NOTE}</span></>
                  : <span className="sc-help">{app.compareNoNotes}</span>}
              </span>
            ))}
          </div>
        </div>
      ))}
    </Dialog>
  );
}

const compareVersions = defineScene<{ picked?: number; dialog: boolean; from: number; list: boolean }>({
  label: "Comparing a version of a case with a version of Main",
  start: { picked: undefined, dialog: false, from: 3, list: false },
  beats: [
    { say: "In **History**, click a version. V5 was saved on the case Taller stand.", at: "v5", do: "click", set: { picked: 5 } },
    { say: "Click **Compare**.", at: "compare", do: "click", set: { dialog: true } },
    { say: "**From** starts as the version before it. To compare with Main, open the list.", at: "from", do: "click", set: { list: true } },
    { say: "Choose V4, the latest version of Main.", at: "option-4", do: "click", set: { from: 4, list: false } },
    { say: "Three files differ between V4 and V5. One is the same.", at: "counts" },
    { say: "Each file is listed. This one was changed on both sides since they split.", at: `compared-${PARTS}` },
    { say: "Notes you saved with a file are shown next to it.", at: `compared-${SHADE}` },
  ],
  view: (s) => <MainHistory last={5} picked={s.picked} dialog={s.dialog ? <CompareDialog from={s.from} list={s.list} /> : null} />,
});

const copyFromCase = defineScene<{ picked?: number; dialog: boolean; kept: boolean; done: boolean }>({
  label: "Copying one file from a case into Main",
  start: { picked: undefined, dialog: false, kept: false, done: false },
  beats: [
    { say: "Main is open. Click the version of the case that has the files you want.", at: "v5", do: "click", set: { picked: 5 } },
    { say: "Click **Copy files from Taller stand…**.", at: "copy-files", do: "click", set: { dialog: true } },
    { say: "Only the case changed the lamp, so its box is already ticked.", at: `row-${LAMP}` },
    { say: "Both sides changed the parts list. You choose which one Main gets.", at: `row-${PARTS}` },
    { say: "Here Main has the right list, so click **Keep mine**.", at: "mine", do: "click", set: { kept: true } },
    { say: "Click **Copy files**.", at: "confirm", do: "click", set: { dialog: false, done: true } },
    { say: "The lamp is copied into Main and saved as V6.", at: "message" },
    { say: "In the graph, a dashed line shows that V6 has files from V5.", at: "v6" },
  ],
  view: (s) => (
    <MainHistory
      last={s.done ? 6 : 5}
      picked={s.picked}
      message={s.done ? <Msg action={<Btn link>{fill(app.bringBackAction, "V4")}</Btn>}>{fill(app.savedAs, "V6", "V4")}</Msg> : null}
      dialog={s.dialog ? (
        <Dialog title={fill(app.copyTitle, CASE)} wide actions={<><Btn>{app.cancel}</Btn><Btn t="confirm" primary off={!s.kept}>{app.copyConfirm}</Btn></>}>
          <span className="sc-help">{fill(app.copyText, CASE, "V5", "Main")}</span>
          <span className="sc-help">{fill(app.copyBase, "V2")}</span>
          <span>{s.kept ? app.copyChosen : <>1 file was {app.copyChoose}</>}</span>
          <span className="sc-row"><Pick t={`row-${LAMP}`} on>{LAMP} <span className="sc-badge">{app.copyChanged}</span></Pick></span>
          <div className="sc-both" data-t={`row-${PARTS}`}>
            <span className="sc-row">{PARTS} <span className="sc-badge warn">{app.copyBoth}</span></span>
            <span className="sc-row"><Pick t="mine" radio on={s.kept}>{app.copyMine}</Pick></span>
            <span className="sc-row"><Pick t="theirs" radio>{app.copyTheirs}</Pick></span>
          </div>
          <Field t="why" label={app.whyOptional} value="" hint={app.copyWhyHint} />
        </Dialog>
      ) : null}
    />
  ),
});

const bringBack = defineScene<{ picked?: number; dialog: boolean; done: boolean }>({
  label: "Bringing an earlier version of Main back",
  start: { picked: undefined, dialog: false, done: false },
  beats: [
    { say: "You want Main to be as it was in V2. Click V2.", at: "v2", do: "click", set: { picked: 2 } },
    { say: "Click **Bring back onto Main…**.", at: "bring-back", do: "click", set: { dialog: true } },
    { say: "cAdtree lists the files that will change. Nothing is written yet.", at: "files" },
    { say: "**Why** is optional. It is saved with the new version.", at: "why" },
    { say: "Click **Bring back**.", at: "confirm", do: "click", set: { dialog: false, done: true } },
    { say: "The files of Main match V2 again. This is saved as V7.", at: "message" },
    { say: "V7 is added on top. V4 and V6 are still there if you need them.", at: "v7" },
  ],
  view: (s) => (
    <MainHistory
      last={s.done ? 7 : 6}
      picked={s.picked}
      message={s.done ? <Msg action={<Btn link>{fill(app.bringBackAction, "V6")}</Btn>}>{fill(app.savedAs, "V7", "V6")}</Msg> : null}
      dialog={s.dialog ? (
        <Dialog title={fill(app.bringBackTitle, "V2", "Main")} wide actions={<><Btn>{app.cancel}</Btn><Btn t="confirm" primary>{app.bringBackConfirm}</Btn></>}>
          <b>3 files {app.bringBackChange}</b>
          <span className="sc-help">{fill(app.bringBackText, "Main", "V2")}</span>
          <div className="sc-col" data-t="files" style={{ position: "relative", gap: 3 }}>
            <b>{app.bringBackReplaced} (3)</b>
            {[LAMP, PARTS, SHADE].map((name) => <span key={name}>{name}</span>)}
          </div>
          <Field t="why" label={app.whyOptional} value="" hint={app.bringBackWhyHint} />
        </Dialog>
      ) : null}
    />
  ),
});

const getOneFile = defineScene<{ picked?: number; dialog: boolean; got: boolean; changes: boolean }>({
  label: "Getting one file from an earlier version",
  start: { picked: undefined, dialog: false, got: false, changes: false },
  beats: [
    { say: "You only want the lighter shade from V4. Click V4.", at: "v4", do: "click", set: { picked: 4 } },
    { say: "Next to Shade.step, click **Get this version**.", at: `get-${SHADE}`, do: "click", set: { dialog: true } },
    { say: "Click **Get this version** to confirm.", at: "confirm", do: "click", set: { dialog: false, got: true } },
    { say: "That file is now in your working folder. The other files stay as they are.", at: "message" },
    { say: "Click **Changes**.", at: "nav-changes", do: "click", set: { changes: true } },
    { say: "It is an unsaved change. Save a version if you want to keep it.", at: `file-${SHADE}` },
  ],
  view: (s) => s.changes
    ? <ChangesPage cases={CASES} since="V7" changes={[{ name: SHADE, kind: "Modified" }]} unchanged={3} />
    : (
      <MainHistory
        last={7}
        picked={s.picked}
        message={s.got ? <Msg>{fill(app.gotVersion, "V4", SHADE)}</Msg> : null}
        dialog={s.dialog ? (
          <Dialog title={app.getTitle} actions={<><Btn>{app.cancel}</Btn><Btn t="confirm" primary>{app.getTitle}</Btn></>}>
            <span>Put <b>{SHADE}</b> from V4 {app.getText}</span>
          </Dialog>
        ) : null}
      />
    ),
});

const EDITS: Change[] = [{ name: "Base.step", kind: "Modified" }, { name: PARTS, kind: "Modified" }];

const discardChanges = defineScene<{ dialog: boolean; done: boolean }>({
  label: "Discarding all unsaved changes",
  start: { dialog: false, done: false },
  beats: [
    { say: "You changed two files since V7 and do not want these edits.", at: "changed" },
    { say: "Click **Discard all…**.", at: "discard-all", do: "click", set: { dialog: true } },
    { say: "Both files will go back to how they were in V7.", at: "files" },
    { say: "Your edits are copied to the Discarded folder first.", at: "kept" },
    { say: "Click **Discard**.", at: "confirm", do: "click", set: { dialog: false, done: true } },
    { say: "The edits are gone from the working folder. The message says where the copy is.", at: "message" },
    { say: "The working folder matches V7 again.", at: "clean" },
  ],
  view: (s) => (
    <ChangesPage
      cases={CASES}
      since="V7"
      changes={s.done ? [] : EDITS}
      unchanged={s.done ? 4 : 2}
      message={s.done ? <Msg action={<Btn link>{app.copyFolderPath}</Btn>}>{fill(app.discarded, "2", "changes")} {fill(app.discardedCopy, `Discarded/${KEPT}`)}</Msg> : null}
      dialog={s.dialog ? (
        <Dialog title={fill(app.discardTitle, "Main")} wide actions={<><Btn>{app.cancel}</Btn><Btn t="confirm" primary>{app.discardConfirm}</Btn></>}>
          <b>2 changes {app.discardCount}</b>
          <span className="sc-help">{app.discardText}</span>
          <span data-t="kept" style={{ position: "relative" }}>{fill(app.discardCopy, KEPT)}</span>
          <div className="sc-col" data-t="files" style={{ position: "relative", gap: 3 }}>
            <b>{app.discardPutBack} (2)</b>
            {EDITS.map(({ name }) => <span key={name}>{name}</span>)}
          </div>
        </Dialog>
      ) : null}
    />
  ),
});

const TARGET = "To share";

const exportCopy = defineScene<{ dialog: boolean; picker: boolean; on: boolean; chosen: boolean; done: boolean; explorer: boolean }>({
  label: "Exporting a copy of a version to a folder",
  start: { dialog: false, picker: false, on: false, chosen: false, done: false, explorer: false },
  beats: [
    { say: "Click the version you want to share, then **Export a copy**.", at: "export", do: "click", set: { dialog: true } },
    { say: "**Complete project** copies every file of this version.", at: "all" },
    { say: "Click **Choose folder…**.", at: "choose", do: "click", set: { picker: true } },
    { say: "Click the folder where the copy should go.", at: `os-${TARGET}`, do: "click", set: { on: true } },
    { say: "Click **Select Folder**.", at: "os-select", do: "click", set: { picker: false, chosen: true } },
    { say: "Click **Export a copy**.", at: "confirm", do: "click", set: { done: true } },
    { say: "cAdtree wrote the copy and checked it.", at: "ready", set: { explorer: true } },
    { say: "In File Explorer, the new folder holds the files and a short text about the version.", at: "os-list" },
  ],
  view: (s) => (
    <>
      <MainHistory
        last={7}
        picked={7}
        dialog={s.dialog ? (
          <Dialog title={app.exportTitle} wide actions={s.done ? <Btn>{app.exportClose}</Btn> : <><Btn>{app.cancel}</Btn><Btn t="confirm" primary off={!s.chosen}>{app.exportTitle}</Btn></>}>
            <b>{PROJECT} · Main · V7</b>
            <span className="sc-help">{app.exportText}</span>
            <b>{app.exportContents}</b>
            <span className="sc-row"><Pick t="all" radio on>{app.exportAll}</Pick><Pick radio>{app.exportSelected}</Pick></span>
            <span className="sc-row"><Pick>{app.exportReferences}</Pick></span>
            <span>{app.exportFolder} <b>{EXPORTED}/</b></span>
            <span>{app.exportSaveIn} <b>{s.chosen ? TARGET : app.exportNoFolder}</b></span>
            <span className="sc-row"><Btn t="choose">{s.chosen ? app.exportChange : app.exportChoose}</Btn></span>
            {s.done ? <Msg t="ready">{fill(app.exportReady, TARGET, EXPORTED)} 4 saved files and _CADTREE_REVIEW.txt.</Msg> : null}
          </Dialog>
        ) : null}
      />
      {s.picker ? <OsWindow picker="folder" title="Select a folder" address="This PC > Documents" files={[{ name: HOME, folder: true }, { name: "Photos", folder: true }, { name: TARGET, folder: true, on: s.on }]} /> : null}
      {s.explorer ? <OsWindow title="File Explorer" address={`Documents > ${TARGET} > ${EXPORTED}`} files={["_CADTREE_REVIEW.txt", "Base.step", LAMP, PARTS, SHADE].map((name) => ({ name }))} /> : null}
    </>
  ),
});

export const TUTORIAL: TutorialDefinition = {
  id: "compare-apply-recover",
  title: "Compare, copy and bring back",
  steps: [
    {
      id: "compare-saved-versions",
      title: "Compare two versions",
      summary: "See which files differ between two saved versions, on Main or on a case.",
      scene: compareVersions,
      notes: [
        "cAdtree shows that a file changed. It does not say what changed inside it.",
        "Modified does not prove the shape changed, or that the parts still fit. Open the files in your app to check.",
      ],
    },
    {
      id: "copy-files-from-case",
      title: "Copy files from a case",
      summary: "When an idea works, copy its files into Main. You choose the files, and the result is saved as a new version.",
      scene: copyFromCase,
      notes: [
        "cAdtree copies whole files. It does not mix two versions of one file.",
        "Copied files may not fit the newer files in Main. Open them in your app and check.",
        "It does not rewrite links inside your files.",
      ],
    },
    {
      id: "bring-back-version",
      title: "Bring back an earlier version",
      summary: "Bring back changes the whole project to match an earlier version of the same case.",
      scene: bringBack,
      notes: [
        "Close the files in your app first.",
        "If you have unsaved changes, choose **Save my changes first** or **Discard them**.",
      ],
    },
    {
      id: "get-one-file",
      title: "Get one file from an earlier version",
      summary: "When you need one file and not the whole project, get only that file.",
      scene: getOneFile,
      notes: [
        "If the file has unsaved edits, cAdtree keeps a copy of them in the Discarded folder of the project.",
        "To undo it, discard the change as the next step shows.",
      ],
    },
    {
      id: "discard-changes",
      title: "Discard unsaved changes",
      summary: "Put files back to the last saved version when you do not want your edits.",
      scene: discardChanges,
      notes: ["You can also discard one file or folder in the list of changes.", "cAdtree does not delete the copies in the Discarded folder."],
    },
    {
      id: "export-copy",
      title: "Export a copy to share",
      summary: "Export a copy writes a saved version to a folder you choose. Your project stays as it is.",
      scene: exportCopy,
      notes: [
        "Turn on **Include references** to add the reference files of that version.",
        "No cAdtree at hand? Open _RESTORE cAdtree.html in the project folder to get files back from saved versions.",
      ],
    },
  ],
};
