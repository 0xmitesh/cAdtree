import { useRef, useState } from "react";
import { ArrowLeftRight, Cloud, FolderOpen, Plus } from "lucide-react";
import {
  homeWorkspaceGroups,
  type HomeState,
  type HomeWorkspaceEntry,
} from "../engine/home-service";
import type { KnownHome, RememberedHome } from "../engine/idb-store";
import type { HomeRow } from "../app/useHomes";
import type { ProgressUpdate } from "../engine/types";
import { MessageLines, Modal, Notice, OperationProgress } from "./ui";
import { pathBudgetBlockSentence, workspaceNameHint } from "../utils/path-budget-message";
import { CopyPathButton, HomeFolderAddressSetting } from "./FilePathShortcuts";
import { HomeWelcome } from "./HomeWelcome";
import { ChooseFolderPrompt } from "./ChooseFolderPrompt";
import { folderAccessBlock } from "../utils/folder-access";

/** What to say before the folder window opens, here and in the home list. */
export const homeFolderPrompts = {
  start: {
    create: true,
    title: "Choose your new home folder",
    text: "Use a dedicated empty folder, for example a new folder named Cadtree.",
  },
  open: {
    create: false,
    title: "Open your cAdtree home",
    text: "Choose your existing cAdtree home folder.",
  },
};

/** Every status other than "ready" (damaged, incomplete, duplicate) is shown as "Needs attention"; the reason stays on the card. */
const statusWord = (entry: HomeWorkspaceEntry) =>
  entry.status === "ready" ? "Ready" : "Needs attention";

export function HomeWorkspacesView(props: {
  home: HomeState | null;
  /** Absolute address of the cAdtree home, when known (drives the name hint). */
  homeAddress?: string;
  intro?: boolean;
  remembered: RememberedHome | null;
  homeRows?: HomeRow[];
  busy: boolean;
  progress: ProgressUpdate | null;
  onConnect: (create: boolean) => Promise<void>;
  /** Opens a specific remembered home without choosing a folder again unless permission is needed. */
  onOpenHome?: (home: KnownHome) => Promise<void>;
  /** Stars or unstars a remembered home locally. */
  onToggleStar?: (row: HomeRow) => Promise<void>;
  /** Opens the list of remembered homes. */
  onShowHomes: () => void;
  onReconnect: () => Promise<void>;
  onContinue?: () => Promise<void>;
  onCreate: (name: string) => Promise<void>;
  /** Resolves to false when the folder window was closed without a choice. */
  onBring: () => Promise<boolean | void>;
  onOpen: (entry: HomeWorkspaceEntry) => Promise<void>;
  onCancel: () => void;
  driveBackupAvailable?: boolean;
  signedIn?: boolean;
  onOpenDriveBackup?: () => void;
  onOpenRestoreFromDrive?: () => void;
  onOpenAccount?: () => void;
}) {
  const options = useRef<HTMLDetailsElement>(null);
  const [importing, setImporting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pickerMessage, setPickerMessage] = useState("");
  const [choosing, setChoosing] = useState<keyof typeof homeFolderPrompts | null>(null);
  const nameHint = workspaceNameHint(props.homeAddress, name);
  const run = async (action: () => Promise<void>) => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  // A browser that cannot open folders says so at once, without the instructions first.
  const chooseHome = (kind: keyof typeof homeFolderPrompts) => {
    setError("");
    if (folderAccessBlock()) void run(() => props.onConnect(homeFolderPrompts[kind].create));
    else setChoosing(kind);
  };
  return (
    <div
      className={`page projects-page${props.home && !props.intro ? "" : " home-welcome"}`}
    >
      {props.home && !props.intro ? (
        <div className="page-heading">
          <div>
            <p className="eyebrow">CADTREE HOME</p>
            <h1>
              My workspaces<span className="heading-dot">.</span>
            </h1>
            <div className="home-identity-meta">
              <p>
                {props.home
                  ? props.home.identity.name
                  : "Your designs. Your versions. Your storage."}
              </p>
              {props.home ? (
                <CopyPathButton
                  target="home"
                  label="Copy home path"
                  feedback="Home path copied"
                  className="text-button home-copy-path"
                  disabled={props.busy}
                />
              ) : null}
            </div>
          </div>
          <div className="home-heading-actions">
            {props.home ? (
              <button
                className="button primary"
                disabled={props.busy}
                onClick={() => {
                  setName("");
                  setError("");
                  setCreating(true);
                }}
              >
                <Plus size={16} />
                Create workspace
              </button>
            ) : null}
            <button
              className="button secondary"
              disabled={props.busy}
              onClick={props.onShowHomes}
            >
              <ArrowLeftRight size={15} aria-hidden="true" />
              Switch home
            </button>
            {props.driveBackupAvailable && props.signedIn && props.onOpenDriveBackup ? (
              <button
                type="button"
                className="button secondary"
                disabled={props.busy}
                onClick={props.onOpenDriveBackup}
              >
                <Cloud size={15} aria-hidden="true" />
                Google Drive backup
              </button>
            ) : null}
            <details className="workspace-menu home-options" ref={options}>
              <summary
                onClick={(event) => {
                  if (props.busy) event.preventDefault();
                }}
                aria-disabled={props.busy || undefined}
              >
                Home options
              </summary>
              <div
                className="workspace-menu-content"
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("button")) {
                    options.current?.removeAttribute("open");
                    options.current
                      ?.querySelector<HTMLElement>("summary")
                      ?.focus();
                  }
                }}
              >
                {props.home ? (
                  <>
                    <HomeFolderAddressSetting />
                    <button
                      className="text-button"
                      disabled={props.busy}
                      onClick={() => {
                        setError("");
                        setPickerMessage("");
                        setImporting(true);
                      }}
                    >
                      Import existing workspace
                    </button>
                  </>
                ) : null}
              </div>
            </details>
          </div>
        </div>
      ) : null}
      {props.home && !props.intro && props.driveBackupAvailable && !props.signedIn && props.onOpenAccount ? (
        <div
          className="panel drive-backup-callout"
          role="region"
          aria-label="Google Drive backup"
        >
          <div>
            <strong>Back up saved versions to your Google Drive</strong>
            <p className="small muted">
              Sign in with a free cAdtree account to back up or restore this
              cAdtree home. Your computer remains the primary copy.
            </p>
          </div>
          <button
            type="button"
            className="button secondary"
            disabled={props.busy}
            onClick={props.onOpenAccount}
          >
            Sign in
          </button>
        </div>
      ) : null}
      {error ? <Notice type="error"><MessageLines text={error} /></Notice> : null}
      {!props.home || props.intro ? (
        <HomeWelcome
          remembered={props.remembered}
          homeRows={props.homeRows}
          busy={props.busy}
          onStart={() => chooseHome("start")}
          onOpen={() => chooseHome("open")}
          onReturn={() => void run(props.onReconnect)}
          onContinue={props.onContinue}
          onOpenHome={props.onOpenHome ? (saved) => void run(() => props.onOpenHome!(saved)) : undefined}
          onToggleStar={props.onToggleStar}
          onShowHomes={props.onShowHomes}
          driveBackupAvailable={props.driveBackupAvailable}
          signedIn={props.signedIn}
          onRestoreFromDrive={props.onOpenRestoreFromDrive}
          onSignIn={props.onOpenAccount}
        />
      ) : (
        <>
          <div className="section-heading">
            <p>
              {homeWorkspaceGroups(props.home.workspaces).length} workspace
              {homeWorkspaceGroups(props.home.workspaces).length === 1 ? "" : "s"}
            </p>
          </div>
          {!props.home.workspaces.length ? (
            <div className="panel projects-empty">
              <h2>Create your first workspace</h2>
              <p>
                Group projects by client, app, or any name that works for
                you.
              </p>
            </div>
          ) : (
            <div className="home-workspaces">
              {homeWorkspaceGroups(props.home.workspaces).map((entries) => {
                const entry = entries.find((e) => e.workspace) ?? entries[0];
                return (
                  <article
                    className="panel workspace-project"
                    key={entry.workspaceId ?? entry.key}
                  >
                    <div className="project-row">
                      <div className="project-copy">
                        <h3>{entry.name}</h3>
                        <p>
                          {entry.workspace
                            ? `${entry.workspace.projects.length} project${entry.workspace.projects.length === 1 ? "" : "s"} · ${statusWord(entry)}`
                            : statusWord(entry)}
                        </p>
                        {entry.status !== "ready" && !entry.workspace ? (
                          <p className="small">
                            {entry.status === "incomplete"
                              ? "Not finished · the folder was kept"
                              : "Unavailable"}
                          </p>
                        ) : null}
                      </div>
                      {entry.workspace ? (
                        <button
                          className="button secondary"
                          disabled={props.busy}
                          onClick={() => void run(() => props.onOpen(entry))}
                        >
                          <FolderOpen size={16} />
                          Open workspace
                        </button>
                      ) : null}
                    </div>
                    {entry.issues.length ? (
                      <Notice type="error">{entry.issues.join(" ")}</Notice>
                    ) : null}
                    {entry.status !== "ready" ||
                    entries.length > 1 ||
                    entries.some(
                      (e) =>
                        e.recordedDirectory && e.recordedDirectory !== e.directory,
                    ) ? (
                      <details className="disclosure">
                        <summary>
                          Location details
                          {entries.length > 1
                            ? ` · ${entries.length} locations`
                            : ""}
                        </summary>
                        {entries.map((e) => (
                          <div key={e.key}>
                            <p className="file-path">
                              {props.home!.root.name}/
                              {e.directory ?? "Folder not recorded"} ·{" "}
                              {statusWord(e)}
                            </p>
                            {e.recordedDirectory && e.recordedDirectory !== e.directory ? (
                              <p>
                                Registered as {e.recordedDirectory} (renamed or
                                moved)
                              </p>
                            ) : null}
                            {e !== entry && e.issues.length ? (
                              <p>{e.issues.join(" ")}</p>
                            ) : null}
                          </div>
                        ))}
                      </details>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
          {props.home.workspaces.length ? (
            <p className="muted small home-copy-note">
              Your saved versions are in this home folder, on the same disk as
              your working files. For a second copy, copy the home folder to
              another drive
              {props.driveBackupAvailable
                ? ", or use Google Drive backup, which covers saved versions only"
                : ""}
              .
            </p>
          ) : null}
        </>
      )}
      <OperationProgress progress={props.progress} onCancel={props.onCancel} />
      {choosing ? (
        <ChooseFolderPrompt
          title={homeFolderPrompts[choosing].title}
          onCancel={() => setChoosing(null)}
          onChoose={() => {
            setChoosing(null);
            void run(() => props.onConnect(homeFolderPrompts[choosing].create));
          }}
        >
          <p>{homeFolderPrompts[choosing].text}</p>
        </ChooseFolderPrompt>
      ) : null}
      {importing ? (
        <ChooseFolderPrompt
          title="Import existing workspace"
          chooseLabel="Choose workspace folder"
          asksForPath={false}
          busy={props.busy}
          notice={pickerMessage || undefined}
          error={error ? <MessageLines text={error} /> : undefined}
          onCancel={() => setImporting(false)}
          onChoose={() =>
            void run(async () => {
              setPickerMessage("");
              if ((await props.onBring()) === false)
                setPickerMessage("Folder selection was cancelled. Choose a workspace folder when you are ready.");
              else setImporting(false);
            })
          }
        >
          <p>
            Create a checked copy inside {props.home?.root.name},
            including changes you have not saved as a version yet. The original
            workspace and its files remain untouched.
          </p>
          <p>Workspace groups do not grant collaboration permissions.</p>
        </ChooseFolderPrompt>
      ) : null}
      {creating ? (
        <Modal
          title="Create workspace"
          busy={props.busy}
          onClose={() => setCreating(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await props.onCreate(name);
                setCreating(false);
              });
            }}
          >
            <fieldset disabled={props.busy}>
              <label className="field">
                <span>Workspace name</span>
                <input
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {nameHint?.block ? (
                <p className="field-help" role="alert">{pathBudgetBlockSentence(nameHint.block)}</p>
              ) : nameHint?.text ? (
                <p className="field-help">{nameHint.text}</p>
              ) : null}
              <p>
                A new folder will be allocated inside {props.home?.root.name}{" "}
                automatically.
              </p>
              {error ? <Notice type="error"><MessageLines text={error} /></Notice> : null}
              <div className="modal-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setCreating(false)}
                >
                  Cancel
                </button>
                <button className="button primary" disabled={Boolean(nameHint?.block)}>Create workspace</button>
              </div>
            </fieldset>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
