import type { ReactNode } from "react";
import { app, fill } from "./app-labels";
import { AppWindow, Banner, Btn, Copy, Dialog, Doc, Field, FolderOpen, PageHead, Plus, ProjectLine, type TreeRow } from "./kit";

/** Whole cAdtree screens that several tutorials share. The names are made up. */
export const HOME = "Cadtree";
export const HOME_PATH = "C:\\Users\\you\\Documents\\Cadtree";
export const WORKSPACE = "Studio Work";
export const PROJECT = "Desk Lamp";
export const MAIN_PATH = `${HOME_PATH}\\${WORKSPACE}\\projects\\${PROJECT}\\working\\main`;

export function tree(open: "home" | "workspace" | "project", cases: string[] = ["Main"], current = "Main"): TreeRow[] {
  return [
    { name: HOME, kind: "home", on: open === "home" },
    ...(open === "home" ? [] : [{ name: WORKSPACE, kind: "folder", on: open === "workspace" } as const]),
    ...(open === "project" ? [
      { name: PROJECT, kind: "folder" } as const,
      ...cases.map((name) => ({ name, kind: "case", on: name === current } as const)),
    ] : []),
  ];
}

export function MyWorkspaces({ dialog, children }: { dialog?: ReactNode; children?: ReactNode }) {
  return (
    <AppWindow view="workspaces" tree={tree("home")} dialog={dialog}>
      <PageHead t="page" eyebrow={app.homeEyebrow} title={app.myWorkspaces} sub={HOME} actions={<>
        <Btn t="create-workspace" primary icon={Plus}>{app.createWorkspace}</Btn>
        <Btn>{app.switchHome}</Btn>
        <Btn t="home-options" link>{app.homeOptions}</Btn>
      </>} />
      {children}
    </AppWindow>
  );
}

export function WorkspacePage({ message, dialog, children }: { message?: ReactNode; dialog?: ReactNode; children?: ReactNode }) {
  return (
    <AppWindow tree={tree("workspace")} dialog={dialog}>
      {message}
      <PageHead t="page" eyebrow={app.workspaceEyebrow} title={WORKSPACE} sub={app.workspaceText} actions={<>
        <Btn t="create-project" primary icon={Plus}>{app.createProject}</Btn>
        <Btn t="import-project" icon={FolderOpen}>{app.importProject}</Btn>
      </>} />
      {children}
    </AppWindow>
  );
}

export interface Change { name: string; kind: "Added" | "Modified" | "Deleted" }

/** The Changes page with its file list and the Save version panel. */
export function ChangesPage({ message, dialog, cases, name = "Main", since, changes, extra, summary = "", summaryOn, note }: {
  message?: ReactNode; dialog?: ReactNode; cases?: string[]; name?: string;
  /** The last saved version, for example V1. None before the first save. */
  since?: string; changes: Change[]; extra?: ReactNode;
  summary?: string; summaryOn?: boolean; note?: ReactNode;
}) {
  const count = (kind: Change["kind"]) => changes.filter((change) => change.kind === kind).length;
  return (
    <AppWindow view="changes" tree={tree("project", cases, name)} project changed={changes.length > 0} dialog={dialog}>
      {message}
      <ProjectLine project={PROJECT} name={name} />
      <PageHead t="page" title={app.changes} sub={app.changesText} actions={<Btn t="copy-working" icon={Copy}>{app.copyWorkingPath}</Btn>} />
      <span className="sc-muted" data-t="since"><b>{name}</b> {since ? `${app.since} ${since}` : app.firstVersion}</span>
      {changes.length ? null : since
        ? <Banner t="clean" title={fill(app.noChanges, since)}>{app.noChangesText}</Banner>
        : <Banner t="clean" title={app.readyFirst}>{fill(app.readyFirstText, `${name}'s working folder`)}</Banner>}
      <div className="sc-split">
        <div className="sc-panel sc-grow" data-t="changed">
          <div className="sc-panelhead">
            <span>{changes.length} {app.changedFile}{changes.length === 1 ? "" : "s"}</span>
            <span className="sc-row">
              {(["Added", "Modified", "Deleted"] as const).map((kind) => <span key={kind} className={`sc-badge ${kind}`}>{kind} {count(kind)}</span>)}
            </span>
          </div>
          {extra}
          {changes.map((change) => (
            <div className="sc-file" key={change.name} data-t={`file-${change.name}`}>
              <Doc name={change.name} />
              <span className="sc-col sc-grow"><span className="sc-clip">{change.name}</span><span><span className={`sc-badge ${change.kind}`}>{change.kind}</span></span></span>
              <Btn t={`note-${change.name}`} link>{app.addNote}</Btn>
            </div>
          ))}
          {note}
        </div>
        <div className="sc-panel sc-save">
          <div className="sc-panelhead">{app.saveVersion}</div>
          <div className="sc-pad">
            <Field t="summary" label={app.whatChanged} value={summary} hint={app.whatChangedHint} on={summaryOn} />
            <span className="sc-help">{app.saveClose}</span>
            <Btn t="save" primary wide off={!changes.length || !summary}>{app.saveVersion}</Btn>
          </div>
        </div>
      </div>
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
