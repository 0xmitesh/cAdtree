import type { CSSProperties, ReactNode } from "react";
import {
  BookOpen, Check, ChevronDown, ChevronsDownUp, CircleAlert, Copy, File, Folder, FolderOpen, GitBranch, GraduationCap,
  HardDrive, History, House, Plus, ScanLine, Settings, X,
  type LucideIcon,
} from "lucide-react";
import { app, type AppText } from "./app-labels";

/**
 * Drawing parts for tutorial scenes. They look like the app but do nothing: plain spans, no controls.
 * `t` names an element so a beat can point at it. Labels take AppText only, so every one is checked
 * against the app; made-up names (projects, files) go into the props that take strings.
 */
type Target = { t?: string };

export function Mark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 29 31" fill="none" stroke="currentColor" strokeWidth="3">
      <path d="M8 25V7M8 18C8 12 21 18 21 7" /><circle cx="8" cy="25" r="3" /><circle cx="8" cy="6" r="3" /><circle cx="21" cy="6" r="3" />
    </svg>
  );
}

export type RailView = "workspaces" | "history" | "changes" | "references" | "settings";
export interface TreeRow { name: string; kind: "home" | "folder" | "case"; on?: boolean; t?: string; /** For a row that is not one level below the row above it. */ depth?: number }

const NAV: [RailView, AppText, LucideIcon][] = [
  ["history", app.navHistory, History],
  ["changes", app.navChanges, ScanLine],
  ["references", app.navReferences, BookOpen],
  ["settings", app.navSettings, Settings],
];

/** The browser tab with cAdtree in it. `project` adds the project part of the rail. */
export function AppWindow({ view, tree = [], project, changed, dialog, children }: {
  view?: RailView; tree?: TreeRow[]; project?: boolean; changed?: boolean; dialog?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="sc-win sc-app" data-pane="main">
      <div className="sc-tabs"><span className="sc-tab" data-t="tab"><Mark size={11} />cAdtree</span></div>
      <div className="sc-body">
        <div className="sc-rail" data-pane="rail">
          <span className="sc-brand"><Mark size={20} /><span>cAdtree<i>.</i></span></span>
          <span className="sc-railcaption">{app.railCaption}</span>
          <span className={`sc-nav${view === "workspaces" ? " on" : ""}`} data-t="nav-workspaces"><FolderOpen size={14} />{app.navWorkspaces}</span>
          {tree.length ? <span className="sc-raillabel">{app.explorer}<ChevronsDownUp size={11} /></span> : null}
          {tree.map((row, index) => <TreeLine key={row.name} row={row} {...treePlace(tree, index)} />)}
          {project ? <>
            <span className="sc-raillabel project">{app.railProject}</span>
            {NAV.map(([id, label, Icon]) => (
              <span key={id} className={`sc-nav${view === id ? " on" : ""}`} data-t={`nav-${id}`}>
                <Icon size={14} />{label}{id === "changes" && changed ? <span className="sc-dot" /> : null}
              </span>
            ))}
          </> : null}
          <div className="sc-railfoot">
            <i />
            <span className="sc-nav"><GraduationCap size={14} />{app.railLearn}</span>
            <span className="sc-local"><HardDrive size={13} /><span className="sc-col"><b>{app.railLocal}</b><span>{app.railLocalText}</span></span></span>
          </div>
        </div>
        <div className="sc-page" data-scroll>
          <div className="sc-scroll">
            {view === "workspaces" ? null : <span className="sc-where"><i />{app.localWorkspace}</span>}
            {children}
          </div>
        </div>
        {dialog}
      </div>
    </div>
  );
}

/** Home, workspace and project rows step in one level each; all cases share the last level. */
function treeDepth(tree: TreeRow[], index: number) {
  return tree[index]?.depth ?? tree.slice(0, index).filter((row) => row.kind !== "case").length;
}

/** The level of a row and how many rows stand one level below it. */
function treePlace(tree: TreeRow[], index: number) {
  const depth = treeDepth(tree, index);
  let inside = 0;
  for (let next = index + 1; next < tree.length && treeDepth(tree, next) > depth; next += 1) if (treeDepth(tree, next) === depth + 1) inside += 1;
  return { depth, inside };
}

function TreeLine({ row, depth, inside }: { row: TreeRow; depth: number; inside: number }) {
  const Icon = row.kind === "home" ? House : row.kind === "case" ? GitBranch : inside || row.on ? FolderOpen : Folder;
  return (
    <span className={`sc-nav sc-tree${row.on ? " on" : ""}`} style={{ paddingLeft: 6 + depth * 11 }} data-t={row.t ?? `tree-${row.name}`}>
      {Array.from({ length: depth }, (_, level) => <i key={level} style={{ left: 11 + level * 11 }} />)}
      {inside ? <ChevronDown size={10} /> : <span className="gap" />}
      <Icon size={12} /><span className="sc-clip sc-grow">{row.name}</span>
      {inside && row.kind !== "home" ? <small>{inside}</small> : null}
    </span>
  );
}

export function Btn({ t, primary, link, off, wide, fold, icon: Icon, after: After, children }: Target & {
  primary?: boolean; link?: boolean; off?: boolean; wide?: boolean; icon?: LucideIcon; /** An icon behind the text. */ after?: LucideIcon; children: AppText;
  /** The button opens more below it: show the small triangle for shut or open. */
  fold?: "shut" | "open";
}) {
  const look = [primary && "primary", link && "link", off && "off", wide && "wide"].filter(Boolean).join(" ");
  return <span className={`sc-btn ${look}`} data-t={t}>{fold ? <i className={`sc-fold ${fold}`} /> : null}{Icon ? <Icon size={13} /> : null}{children}{After ? <After size={14} /> : null}</span>;
}

export function PageHead({ t, eyebrow, title, sub, actions }: Target & {
  eyebrow?: AppText; title: string; sub?: ReactNode; actions?: ReactNode;
}) {
  return (
    <div className="sc-head">
      <div className="sc-col" data-t={t} style={{ position: "relative" }}>
        {eyebrow ? <span className="sc-eyebrow">{eyebrow}</span> : null}
        <span className="sc-title">{title}<i>.</i></span>
        {sub ? <span className="sc-muted">{sub}</span> : null}
      </div>
      {actions ? <div className="sc-actions">{actions}</div> : null}
    </div>
  );
}

/** The line above every project page: the project and the case that is open. */
export function ProjectLine({ project, name = "Main" }: { project: string; name?: string }) {
  return <div className="sc-context"><b>{project}</b><span data-t="case-line" style={{ position: "relative" }}>{app.caseLabel} <b>{name}</b></span></div>;
}

/** The bar with the result of the last action. `info` is the look of a message with something left to do. */
export function Msg({ t = "message", info, inside, children, action }: Target & {
  info?: boolean; /** The message stands in a dialog, where it has no close mark. */ inside?: boolean; children: ReactNode; action?: ReactNode;
}) {
  const Icon = info ? CircleAlert : Check;
  return <div className={`sc-msg${info ? " info" : ""}`} data-t={t}><Icon size={14} /><span className="sc-grow">{children} {action}</span>{inside ? null : <X size={13} />}</div>;
}

export function Banner({ t, title, children }: Target & { title: AppText; children: ReactNode }) {
  return <div className="sc-banner" data-t={t}><i><Check size={12} /></i><span className="sc-col"><span className="sc-strong sc-big">{title}</span><span className="sc-muted">{children}</span></span></div>;
}

/** A plain list of files with a heading, as the dialogs show it. */
export function FileList({ t, title, names }: Target & { title: ReactNode; names: string[] }) {
  return <div className="sc-col sc-list" data-t={t}><b>{title}</b>{names.map((name) => <span key={name}>{name}</span>)}</div>;
}

export function EmptyPanel({ title, children }: { title: AppText; children: AppText }) {
  return <div className="sc-panel sc-empty"><div className="sc-strong">{title}</div><div className="sc-muted">{children}</div></div>;
}

export function Field({ t, label, value, hint, help, on, required }: Target & {
  label: AppText; value: string; hint?: AppText; help?: AppText; on?: boolean; required?: boolean;
}) {
  return (
    <div className="sc-field">
      <span>{label}{required ? <span className="sc-required"> *</span> : null}</span>
      <span className={`sc-input${on ? " on" : ""}`} data-t={t}>{value || (hint && !on ? <span className="ph">{hint}</span> : null)}</span>
      {help ? <span className="sc-help">{help}</span> : null}
    </div>
  );
}

export function Dialog({ title, children, actions, wide }: { title: AppText; children: ReactNode; actions: ReactNode; wide?: boolean }) {
  return (
    <div className="sc-veil">
      <div className="sc-dialog" style={wide ? { width: "min(470px,100%)" } : undefined}>
        <span className="sc-dialoghead">{title}<X size={15} /></span>
        <div className="sc-dialogbody" data-scroll><div className="sc-scroll">{children}</div></div>
        <div className="sc-dialogfoot">{actions}</div>
      </div>
    </div>
  );
}

/** A checkbox, or a radio button with `radio`, and its text. */
export function Pick({ t, on, radio, children }: Target & { on?: boolean; radio?: boolean; children: ReactNode }) {
  return <span className="sc-pick" data-t={t}><i className={`${radio ? "radio" : ""}${on ? " on" : ""}`}>{on && !radio ? <Check size={10} strokeWidth={4} /> : null}</i>{children}</span>;
}

/** A workspace or a project in a list, with its button. */
export function ListRow({ t, name, text, action }: Target & { name: string; text: ReactNode; action: AppText }) {
  return <div className="sc-panel sc-listrow" data-t={t}><span className="sc-col sc-grow"><span className="sc-strong">{name}</span><span className="sc-muted">{text}</span></span><Btn>{action}</Btn></div>;
}

/** A file as the app lists it: a plain sheet, whatever the file is. */
export function AppFile() {
  return <File className="sc-appfile" size={15} />;
}

/** A file as Windows shows it. */
export function Doc({ name }: { name: string }) {
  return <span className="sc-doc">{name.split(".").pop()!.slice(0, 4).toUpperCase()}</span>;
}

export interface OsFile { name: string; folder?: boolean; on?: boolean; /** The name is being typed. */ edit?: boolean; t?: string }

function OsControls() {
  return <span className="sc-osctl"><span>&#x2212;</span><span>&#x25A1;</span><span data-t="os-close" style={{ position: "relative" }}>&#x2715;</span></span>;
}

/** A drawn File Explorer window. With `picker` it is the window a browser opens to choose a folder or a file. */
export function OsWindow({ title, address, addressOn, files, menu, picker }: {
  title: string; address: string; addressOn?: boolean; files: OsFile[];
  /** Right-click menu: items, and the one under the pointer. */
  menu?: { items: string[]; on?: string }; picker?: "folder" | "file";
}) {
  return (
    <div className="sc-win sc-os" data-pane="os">
      <div className="sc-ostitle"><span className="sc-folder" />{title}<OsControls /></div>
      <div className="sc-osbar">
        <span className={`sc-osaddr${addressOn ? " on" : ""}`} data-t="os-address"><span>{address}</span></span>
        {picker === "folder" ? <span className="sc-osbtn" data-t="os-new"><Plus size={12} />New folder</span> : null}
      </div>
      <div className="sc-oslist" data-t="os-list">
        {files.map((file) => (
          <div key={file.t ?? file.name} className={`sc-osfile${file.on ? " on" : ""}`} data-t={file.t ?? `os-${file.name}`}>
            {file.folder ? <span className="sc-folder" /> : <Doc name={file.name} />}
            <span className={file.edit ? "edit" : "sc-clip"}>{file.name}</span>
          </div>
        ))}
        {menu ? (
          <div className="sc-menu">
            {menu.items.map((item) => <span key={item} className={item === menu.on ? "on" : ""} data-t={`menu-${item}`}>{item}{item === "Copy as path" ? <i className="sc-muted">Ctrl+Shift+C</i> : null}</span>)}
          </div>
        ) : null}
      </div>
      {picker ? <div className="sc-osfoot"><span className="sc-osbtn box main" data-t="os-select">{picker === "folder" ? "Select Folder" : "Open"}</span><span className="sc-osbtn box">Cancel</span></div> : null}
    </div>
  );
}

/** A drawn window of the app the reader designs in. It is no real product. */
export function EditorWindow({ file, dirty, links, children }: {
  file: string; dirty?: boolean; children: ReactNode;
  /** The other files this file uses, and the folder each one is read from. */
  links?: { name: string; from: string; old?: boolean }[];
}) {
  return (
    <div className="sc-win sc-os sc-editor" data-pane="os">
      <div className="sc-ostitle"><Doc name={file} />{file}{dirty ? " (not saved)" : ""}<span className="sc-muted">- your design app</span><OsControls /></div>
      <div className="sc-tools"><i /><i /><i /><i /><i /></div>
      <div className="sc-canvas" data-t="canvas">{children}</div>
      {links ? (
        <div className="sc-linked" data-t="links">
          <b>Linked files</b>
          {links.map((link) => <span key={link.name} className={link.old ? "old" : ""} data-t={`link-${link.name}`}><Doc name={link.name} /><span className="sc-clip">{link.name}</span><i className="sc-clip">{link.from}</i></span>)}
        </div>
      ) : null}
    </div>
  );
}

/** How the made-up lamp looks in one version: the width of its base, the height of its stand, the shade. */
export interface LampLook { base?: number; stand?: number; light?: boolean }

export function Lamp({ base = 26, stand = 46, light, size = 80 }: LampLook & { size?: number }) {
  return (
    <svg className="sc-lamp" viewBox="10 6 60 92" width={size * 0.65} height={size}>
      <rect className="base" height={6} rx={3} style={{ x: 40 - base / 2, y: 90, width: base } as CSSProperties} />
      <rect className="stand" width={3.6} style={{ x: 38.2, y: 90 - stand, height: stand } as CSSProperties} />
      <path className={light ? "shade light" : "shade"} d="M29 0h22l10 24H19z" style={{ transform: `translateY(${74 - stand}px)` }} />
    </svg>
  );
}

/** One saved version as a card that stands in the row of versions. A draft is a folder with work that is not saved. */
export function VersionCard({ t, name, look, text, tone }: Target & { name: string; look: LampLook; text: string; tone?: "case" | "draft" }) {
  return (
    <div className={`sc-card ${tone ?? ""}`} data-t={t}>
      <div className="face"><Lamp {...look} size={74} /></div>
      <b>{name}</b><span className="sc-muted">{text}</span>
    </div>
  );
}

export { ChevronDown, Copy, Folder, FolderOpen, GitBranch, Plus };
