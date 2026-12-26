import type { ReactNode } from "react";
import { app, fill, type AppText } from "./app-labels";
import { ArrowLeftRight, Download, Save, StickyNote } from "lucide-react";
import { AppFile, AppWindow, Banner, Btn, Copy, Dialog, Field, FolderOpen, GitBranch, PageHead, Plus, ProjectLine, type TreeRow } from "./kit";

/** Whole cAdtree screens that several tutorials share. The names are made up. */
export const HOME = "Cadtree";
export const HOME_PATH = "C:\\Users\\you\\Documents\\Cadtree";
export const WORKSPACE = "Studio Work";
export const PROJECT = "Desk Lamp";
export const MAIN_PATH = `${HOME_PATH}\\${WORKSPACE}\\projects\\${PROJECT}\\working\\main`;

/** The Explorer. `beside` names the other workspaces of the home. */
export function tree(open: "home" | "workspace" | "project", cases: string[] = ["Main"], current = "Main", workspace = WORKSPACE, beside: string[] = []): TreeRow[] {
  return [
    { name: HOME, kind: "home", on: open === "home" },
    ...(open === "home" ? [] : [{ name: workspace, kind: "folder", on: open === "workspace" } as const]),
    ...(open === "project" ? [
      { name: PROJECT, kind: "folder" } as const,
      ...cases.map((name) => ({ name, kind: "case", on: name === current } as const)),
    ] : []),
    ...beside.map((name) => ({ name, kind: "folder", depth: 1 } as const)),
  ];
}

export function MyWorkspaces({ dialog, menu, beside, children }: {
  dialog?: ReactNode; beside?: string[]; children?: ReactNode;
  /** Home options is open. */
  menu?: boolean;
}) {
  return (
    <AppWindow view="workspaces" tree={tree("home", undefined, undefined, undefined, beside)} dialog={dialog}>
      <PageHead t="page" eyebrow={app.homeEyebrow} title={app.myWorkspaces} sub={<span className="sc-row">{HOME}<Btn link icon={Copy}>{app.copyHomePath}</Btn></span>} actions={<>
        <Btn t="create-workspace" primary icon={Plus}>{app.createWorkspace}</Btn>
        <Btn icon={ArrowLeftRight}>{app.switchHome}</Btn>
        <span className="sc-hasmenu"><Btn t="home-options" link fold={menu ? "open" : "shut"}>{app.homeOptions}</Btn>{menu ? <span className="sc-appmenu"><Btn t="import-workspace" link>{app.importWorkspace}</Btn></span> : null}</span>
      </>} />
      <span>{beside?.length ?? 0} workspace{beside?.length === 1 ? "" : "s"}</span>
      {children}
    </AppWindow>
  );
}

export function WorkspacePage({ message, dialog, name = WORKSPACE, beside, children }: {
  message?: ReactNode; dialog?: ReactNode; name?: string; beside?: string[]; children?: ReactNode;
}) {
  return (
    <AppWindow tree={tree("workspace", undefined, undefined, name, beside)} dialog={dialog}>
      {message}
      <PageHead t="page" eyebrow={app.workspaceEyebrow} title={name} sub={app.workspaceText} actions={<>
        <Btn t="create-project" primary icon={Plus}>{app.createProject}</Btn>
        <Btn t="import-project" icon={FolderOpen}>{app.importProject}</Btn>
      </>} />
      <span className="sc-strong">{app.workspaceProjects}</span>
      {children}
      <span className="sc-help sc-center">{app.workspaceNote}</span>
    </AppWindow>
  );
}

/** A made-up size that stays the same for the same file. */
const sizeOf = (name: string) => `${16 + [...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 70}.0 KB`;

export interface Change { name: string; kind: "Added" | "Modified" | "Deleted" }

/** The Changes page with its file list and the Save version panel. */
export function ChangesPage({ message, dialog, cases, name = "Main", since, changes, unchanged = 0, extra, summary = "", summaryOn, note }: {
  message?: ReactNode; dialog?: ReactNode; cases?: string[]; name?: string;
  /** The last saved version, for example V1. None before the first save. */
  since?: string; changes: Change[]; unchanged?: number; extra?: ReactNode;
  summary?: string; summaryOn?: boolean;
  /** The note being written for one file. */
  note?: { file: string; text: string; on?: boolean };
}) {
  const count = (kind: Change["kind"]) => changes.filter((change) => change.kind === kind).length;
  return (
    <AppWindow view="changes" tree={tree("project", cases, name)} project changed={changes.length > 0} dialog={dialog}>
      {message}
      <ProjectLine project={PROJECT} name={name} />
      <PageHead t="page" title={app.changes} sub={app.changesText} actions={<Btn t="copy-working" icon={Copy}>{app.copyWorkingPath}</Btn>} />
      <div className="sc-strip" data-t="since"><span><b>{name}</b> {since ? `${app.since} ${since}` : app.firstVersion}</span><span>{app.checked} Dec 23, 2026, 10:42 AM {app.upToDate}</span></div>
      {changes.length ? null : since
        ? <Banner t="clean" title={fill(app.noChanges, since)}>{app.noChangesText}</Banner>
        : <Banner t="clean" title={app.readyFirst}>{fill(app.readyFirstText, `${name}'s working folder`)}</Banner>}
      <div className="sc-split">
        <div className="sc-panel sc-grow" data-t="changed">
          <div className="sc-panelhead">
            <span>{changes.length} {app.changedFile}{changes.length === 1 ? "" : "s"}</span>
            {changes.length ? <Btn t="discard-all">{app.discardAll}</Btn> : null}
            <span className="sc-row">
              {(["Added", "Modified", "Deleted"] as const).map((kind) => <span key={kind} className={`sc-badge ${kind}`}>{kind} {count(kind)}</span>)}
            </span>
          </div>
          {extra}
          {changes.map((change) => (
            <div className="sc-file" key={change.name} data-t={`file-${change.name}`}>
              <AppFile />
              <span className="sc-col sc-grow"><span className="sc-clip">{change.name}</span><span><span className={`sc-badge ${change.kind}`}>{change.kind}</span> <span className="sc-help">{sizeOf(change.name)}</span></span></span>
              <b className="sc-more">&#183;&#183;&#183;</b>
              <Btn t={`note-${change.name}`} link icon={StickyNote}>{app.addNote}</Btn>
            </div>
          ))}
          {since && unchanged ? <div className="sc-pad" data-t="unchanged"><Btn link>{`Show ${unchanged} ${app.unchangedFile}${unchanged === 1 ? "" : "s"}` as AppText}</Btn></div> : null}
        </div>
        <div className="sc-panel sc-save">
          <div className="sc-panelhead">{app.saveVersion}<Save size={14} /></div>
          <div className="sc-pad">
            <span className="sc-help">{app.saveVersionText}</span>
            <Field t="summary" label={app.whatChanged} value={summary} hint={app.whatChangedHint} on={summaryOn} required />
            <span className="sc-links"><Btn t="more-detail" link fold="shut">{app.moreDetail}</Btn><Btn t="attach" link>{app.attachReferences}</Btn></span>
            {note ? <div className="sc-note">
              <span className="sc-strong">{app.noteAppliesTo}</span>
              <span className="sc-clip">{note.file}</span>
              <Field t="note" label={app.noteLink} value={note.text} on={note.on} />
            </div> : null}
            <span className="sc-help sc-rule">{app.saveClose}</span>
            <Btn t="save" primary wide icon={Save} off={!changes.length || !summary}>{app.saveVersion}</Btn>
          </div>
        </div>
      </div>
    </AppWindow>
  );
}

export interface Version {
  n: number; summary: string;
  /** The case it was saved on; Main when left out. */
  on?: string;
  /** The version before it. */
  parent?: number;
  /** The version its files came from, for a copy or for one that was brought back. */
  from?: number; how?: "copied" | "brought";
}

const ROW = 54;
const LANES = ["#087f80", "#6d5bb5", "#b0691f"];
const savedAt = (n: number) => `Dec ${14 + n}, 2026, 10:${10 + n * 7} AM`;

/** Lines point from each version down to the one before it; dashed lines show where copied files came from. */
function Graph({ versions, cases, selected }: { versions: Version[]; cases: string[]; selected?: number }) {
  const rows = [...versions].sort((a, b) => b.n - a.n);
  const at = (n: number) => {
    const row = rows.findIndex((version) => version.n === n);
    const lane = Math.max(0, cases.indexOf(rows[row]?.on ?? "Main"));
    return { x: 22 + lane * 28, y: row * ROW + ROW / 2, color: LANES[lane % LANES.length] };
  };
  const line = (from: number, to: number) => {
    const a = at(from);
    const b = at(to);
    return a.x === b.x ? `M${a.x} ${a.y + 13}V${b.y - 17}` : `M${a.x} ${a.y + 13}V${b.y - 40}C${a.x} ${b.y - 26} ${b.x} ${b.y - 32} ${b.x} ${b.y - 17}`;
  };
  return (
    <div className="sc-graph" style={{ height: rows.length * ROW }}>
      <svg width={22 + cases.length * 28} height={rows.length * ROW} fill="none">
        {rows.map((version) => {
          const { x, y, color } = at(version.n);
          const parent = version.parent ? at(version.parent) : null;
          const source = version.from ? at(version.from) : null;
          return (
            <g key={version.n} stroke={color} strokeWidth={2}>
              {parent ? <><path d={line(version.n, version.parent!)} /><path d={`M${parent.x - 4} ${parent.y - 20}h8l-4 6z`} fill={color} stroke="none" /></> : null}
              {source ? <path d={source.x === x ? `M${x - 13} ${y}C${x - 24} ${y + 20} ${x - 24} ${source.y - 20} ${x - 13} ${source.y}` : `M${x + 13} ${y}C${source.x} ${y} ${source.x} ${source.y - 30} ${source.x} ${source.y - 15}`} stroke={source.color} strokeDasharray="4 3" strokeWidth={1.5} /> : null}
              <circle cx={x} cy={y} r={12} fill={version.n === selected ? color : "#fff"} />
              <text x={x} y={y + 3.5} textAnchor="middle" fill={version.n === selected ? "#fff" : color} stroke="none" fontSize={10} fontWeight={700}>V{version.n}</text>
            </g>
          );
        })}
      </svg>
      <div className="sc-grow">
        {rows.map((version) => {
          const on = version.on ?? "Main";
          return (
            <div key={version.n} className={`sc-version${version.n === selected ? " on" : ""}`} style={{ height: ROW - 4 }} data-t={`v${version.n}`}>
              <span className="sc-row"><span className="sc-muted">{on}</span>{rows.find((other) => (other.on ?? "Main") === on) === version ? <span className="sc-badge Added">{app.latest}</span> : null}</span>
              <span className="sc-strong sc-clip">{version.summary}</span>
              <span className="sc-help sc-clip">{version.from ? fill(version.how === "brought" ? app.broughtBack : app.copiedFrom, `V${version.from}`) : savedAt(version.n)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface HistoryFile { name: string; kind: Change["kind"]; note?: string }

/** The History page: the graph on the left and the selected version on the right. */
export function HistoryPage({ message, dialog, cases = ["Main"], name = "Main", changed, startedFrom, casesOpen, versions, selected, files = [], unchanged = 0, tab = "files" }: {
  message?: ReactNode; dialog?: ReactNode; cases?: string[]; name?: string; changed?: boolean;
  /** The version the open case started from, on Main. */
  startedFrom?: number;
  /** The Design cases list above the graph is open. */
  casesOpen?: boolean;
  versions: Version[]; selected?: number; files?: HistoryFile[]; unchanged?: number; tab?: "files" | "notes";
}) {
  const version = versions.find((item) => item.n === selected);
  const on = version?.on ?? "Main";
  const newest = (from: string) => Math.max(0, ...versions.filter((item) => (item.on ?? "Main") === from).map((item) => item.n));
  // A new case has no version of its own yet, so the one it started from is its latest.
  const mine = on === name || (!newest(name) && selected === startedFrom);
  const latest = version && (selected === newest(on) || mine && on !== name);
  const count = (kind: Change["kind"]) => String(files.filter((file) => file.kind === kind).length);
  return (
    <AppWindow view="history" tree={tree("project", cases, name)} project changed={changed} dialog={dialog}>
      {message}
      <ProjectLine project={PROJECT} name={name} />
      <PageHead t="page" title={app.navHistory} sub={<>{app.historyText}<span className="sc-row sc-filter">File <span className="sc-input"><span className="ph">{app.allFiles}</span></span></span></>} actions={<span className="sc-switch"><b>{app.graph}</b><span>{app.list}</span></span>} />
      {cases.length > 1 ? <span className="sc-links"><Btn t="design-cases" link fold={casesOpen ? "open" : "shut"}>{app.designCases}</Btn></span> : null}
      {casesOpen ? (
        <div className="sc-panel" data-t="cases">
          <div className="sc-pad"><span className="sc-help">{app.casesText}</span>
            {cases.filter((item) => item !== "Main").map((item) => (
              <div className="sc-caserow" key={item} data-t={`case-${item}`}>
                <span className="sc-col sc-grow"><span className="sc-strong">{item}</span><span className="sc-muted">{app.caseActive} {item === name ? app.currentCase : null}</span></span>
                <Btn t="compare-with-main">{app.compareWithMain}</Btn><Btn t="hide-case">{app.hideCase}</Btn>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {startedFrom ? <div className="sc-panel sc-origin" data-t="origin"><b>{name}</b><Btn link>{fill(app.startedFrom, `V${startedFrom}`, "Main")}</Btn></div> : null}
      {versions.length ? (
        <div className="sc-split">
          <div className="sc-panel sc-grow" data-t="graph">
            <div className="sc-panelhead"><span>{versions.length} version{versions.length === 1 ? "" : "s"} <span className="sc-muted">{app.projectStates}</span></span></div>
            <div className="sc-lanekeys">{cases.map((item, lane) => <span key={item} style={{ color: LANES[lane % LANES.length] }}><GitBranch size={11} />{item}{item === name ? " •" : ""}</span>)}</div>
            <Graph versions={versions} cases={cases} selected={selected} />
          </div>
          {version ? (
            <div className="sc-panel sc-detail" data-t="detail">
              <div className="sc-pad">
                <span className="sc-row"><span className="sc-grow sc-muted">V{version.n} {latest ? <span className="sc-badge Added">{app.latestOnCase}</span> : null}</span><Btn t="compare" icon={ArrowLeftRight}>{app.compare}</Btn></span>
                <span className="sc-strong sc-big" data-t="detail-title">{version.summary}</span>
                <span className="sc-help">{on} &#160; {savedAt(version.n)}</span>
                {!mine ? <Btn t="copy-files">{fill(app.copyFilesFrom, on)}</Btn> : latest ? null : <Btn t="bring-back">{fill(app.bringBackOnto, name)}</Btn>}
              </div>
              <div className="sc-tabrow"><span className={tab === "files" ? "on" : ""} data-t="tab-files">{app.tabFiles}</span><span>{app.tabReferences}</span><span className={tab === "notes" ? "on" : ""} data-t="tab-notes">{app.tabNotes}</span></div>
              {tab === "files" ? (
                <div className="sc-pad" data-t="version-files">
                  <span className="sc-row"><span className="sc-strong sc-grow">{version.parent ? app.tabFiles : app.baseline}</span><span className="sc-help">{files.length + unchanged} {app.inThisVersion}</span></span>
                  <span className="sc-help">{version.parent ? <>{app.comparedWith} V{version.parent} {fill(app.comparedCounts, count("Added"), count("Modified"), count("Deleted"))}</> : app.baselineText}</span>
                  {files.map((file) => (
                    <div className="sc-col" key={file.name} data-t={`version-${file.name}`} style={{ position: "relative", gap: 3 }}>
                      <span className="sc-row"><AppFile />{file.name}</span>
                      <span className="sc-row sc-under"><span className={`sc-badge ${file.kind}`}>{version.parent ? file.kind : app.baseline}</span><span className="sc-help">{sizeOf(file.name)}</span>{file.note ? <Btn link>{app.noteLink}</Btn> : null}{latest && mine ? null : <Btn t={`get-${file.name}`} link>{app.getVersion}</Btn>}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="sc-pad" data-t="version-notes">
                  <span className="sc-strong">{app.fileSpecificNotes}</span>
                  {files.filter((file) => file.note).map((file) => <div className="sc-col" key={file.name}><b>{file.name}</b><span className="sc-help">{app.noteLink}</span><span>{file.note}</span></div>)}
                </div>
              )}
              <div className="sc-pad sc-foot">
                <Btn t="create-case" wide icon={GitBranch}>{app.createCaseFrom}</Btn>
                <Btn t="export" wide>{app.exportCopy}</Btn>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="sc-panel sc-empty" data-t="no-history">
          <div className="sc-strong">{app.noHistory}</div><div className="sc-muted">{app.noHistoryText}</div>
          <Btn t="review-changes" primary>{app.reviewChanges}</Btn>
        </div>
      )}
    </AppWindow>
  );
}

/** The References page, with its Add reference panel when `adding` is given. */
export function ReferencesPage({ message, adding, references }: {
  message?: ReactNode; adding?: { file: string; note: string; noteOn?: boolean }; references: { name: string; note: string }[];
}) {
  return (
    <AppWindow view="references" tree={tree("project")} project>
      {message}
      <ProjectLine project={PROJECT} />
      <PageHead t="page" title={app.navReferences} sub={app.referencesText} actions={adding ? null : <Btn t="add-reference" primary icon={Plus}>{app.addReferenceOpen}</Btn>} />
      {adding ? (
        <div className="sc-panel" data-t="add-panel">
          <div className="sc-panelhead">{app.addReference}</div>
          <div className="sc-pad">
            <div className="sc-field">{app.referenceFiles}<span className="sc-row sc-plain"><span className="sc-btn" data-t="choose-files">Choose Files</span>{adding.file || "No file chosen"}</span></div>
            <Field t="reference-note" label={app.referenceNote} value={adding.note} hint={app.referenceNoteHint} on={adding.noteOn} />
            <span className="sc-help" data-t="reference-scope" style={{ position: "relative" }}>{app.referenceScope}</span>
            <span className="sc-row"><Btn t="reference-add" primary off={!adding.file}>{app.referenceAdd}</Btn><Btn link>{app.cancel}</Btn></span>
          </div>
        </div>
      ) : null}
      <Field label={app.searchReferences} value="" hint={app.searchReferencesHint} />
      <span className="sc-muted">{references.length} reference file{references.length === 1 ? "" : "s"}</span>
      {references.length ? references.map((reference) => (
        <div className="sc-panel sc-pad" key={reference.name} data-t={`reference-${reference.name}`}>
          <span className="sc-row sc-strong"><Download size={13} />{reference.name}</span>
          <span>{reference.note}</span>
          <span className="sc-help">{app.referenceUse}</span>
        </div>
      )) : <span className="sc-muted">{app.noReferences}</span>}
    </AppWindow>
  );
}

export function NameDialog({ title, label, help, value, action }: {
  title: "createWorkspace" | "createProject"; label: "workspaceName" | "projectName"; help: "workspaceNameHelp" | "projectNameHelp"; value: string; action: string;
}) {
  return (
    <Dialog title={app[title]} actions={<><Btn>{app.cancel}</Btn><Btn t={action} primary off={!value}>{app[title]}</Btn></>}>
      <Field t="name" label={app[label]} value={value} on />
      <span className="sc-help">{fill(app[help], title === "createWorkspace" ? HOME : WORKSPACE)}</span>
    </Dialog>
  );
}
