import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Copy, MoreHorizontal } from "lucide-react";
import {
  composeFilePaths,
  composeRootPath,
  type ResolveFilePath,
} from "../utils/folder-path";
import { getWorkspacePath } from "../engine/idb-store";
import type { WorkspaceState } from "../engine/workspace-service";
import type { HomeState } from "../engine/home-service";
import { RealFileSystemAdapter } from "../engine/fs-adapter";
import { Modal, Notice } from "./ui";

import {
  FolderAddressDialog,
  rememberFolderAddress,
  type HomeAddress,
} from "./FolderAddressDialog";

type CopyRequest =
  | { kind: "home"; feedback?: string }
  | {
      kind?: "path";
      resolve: ResolveFilePath;
      containingFolder: boolean;
      feedback?: string;
    };
interface ShortcutContext {
  copy: (request: CopyRequest) => void;
  configure: () => void;
  home: boolean;
}
const Shortcuts = createContext<ShortcutContext | null>(null);

export function FilePathShortcutsProvider({
  workspace,
  home,
  contextKey,
  convenienceEpoch,
  homeAddress,
  onHomeAddressChange,
  children,
}: {
  workspace: WorkspaceState | null;
  home?: HomeState | null;
  contextKey?: string;
  convenienceEpoch: number;
  homeAddress?: HomeAddress | null;
  onHomeAddressChange?: (address: HomeAddress) => void;
  children: ReactNode;
}) {
  const workspaceId = home?.identity.homeId ?? workspace?.identity.workspaceId;
  const accessRoot = home?.root ?? workspace?.root;
  const accessHandle =
    accessRoot instanceof RealFileSystemAdapter ? accessRoot.handle : undefined;
  const [setting, setSetting] = useState<{ workspaceId: string; path: string; root?: typeof accessRoot }>({ workspaceId: "", path: "" });
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<CopyRequest | null>(null);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [feedback, setFeedback] = useState("");
  const [manualPath, setManualPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copying = useRef(false);
  const version = useRef(0);
  const folderPath = homeAddress && homeAddress.homeId === workspaceId && homeAddress.root === accessRoot
    ? homeAddress.path
    : setting.workspaceId === workspaceId && setting.root === accessRoot ? setting.path : "";
  useEffect(() => {
    const currentVersion = ++version.current;
    copying.current = false;
    setBusy(false);
    setEditing(false);
    setPending(null);
    setManualPath(null);
    setFeedback("");
    setError("");
    setWarning("");
    setSetting({ workspaceId: workspaceId ?? "", path: "" });
    if (!workspaceId) return;
    if (
      homeAddress?.homeId === workspaceId &&
      homeAddress.root === accessRoot
    ) {
      setSetting({ workspaceId, path: homeAddress.path, root: accessRoot });
      return;
    }
    let cancelled = false;
    void getWorkspacePath(workspaceId, accessHandle)
      .then((path) => {
        if (cancelled || version.current !== currentVersion) return;
        setSetting({ workspaceId, path, root: accessRoot });
      })
      .catch(() => {
        /* Path setup is offered only on request. */
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, accessRoot, convenienceEpoch, contextKey]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const execute = async (request: CopyRequest, root: string) => {
    const currentVersion = version.current;
    let location;
    if (request.kind === "home") {
      if (!home || !workspaceId)
        throw new Error(
          "cAdtree home path unavailable. Open a cAdtree home first.",
        );
    } else {
      location = await request.resolve();
      if (!workspaceId || location.workspaceId !== workspaceId)
        throw new Error(
          "File path unavailable. Open the workspace this project belongs to first.",
        );
      if (currentVersion !== version.current) return;
    }
    // A click can arrive before the initial preference read finishes.
    if (!root) {
      try {
        root = await getWorkspacePath(workspaceId, accessHandle);
      } catch {
        /* Setup also works with session-only preferences. */
      }
      if (currentVersion !== version.current) return;
    }
    if (!root) {
      setInput("");
      setPending(request);
      setEditing(true);
      return;
    }
    const path =
      request.kind === "home"
        ? composeRootPath(root)
        : (() => {
            const paths = composeFilePaths(root, location!);
            return request.containingFolder ? paths.folder : paths.file;
          })();
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(path);
      if (currentVersion === version.current)
        setFeedback(
          request.feedback ??
            (request.kind === "home"
              ? "Home path copied"
              : request.containingFolder
                ? "Folder path copied"
                : "File path copied"),
        );
    } catch {
      if (currentVersion === version.current) setManualPath(path);
    }
  };
  const copy = async (request: CopyRequest) => {
    if (copying.current) return;
    const currentVersion = version.current;
    copying.current = true;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      await execute(request, folderPath);
    } catch (error) {
      if (currentVersion === version.current)
        setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (currentVersion === version.current) {
        copying.current = false;
        setBusy(false);
      }
    }
  };
  const configure = async () => {
    const currentVersion = version.current;
    let path = folderPath;
    if (!path && workspaceId) {
      try {
        path = await getWorkspacePath(workspaceId, accessHandle);
      } catch {
        /* Session-only setup remains available. */
      }
    }
    if (currentVersion !== version.current) return;
    setPending(null);
    setInput(path);
    setError("");
    setEditing(true);
  };
  return (
    <Shortcuts.Provider
      value={{
        copy: (request) => {
          void copy(request);
        },
        configure,
        home: Boolean(home),
      }}
    >
      {children}
      {feedback ? (
        <div className="path-feedback" role="status">
          {feedback}
        </div>
      ) : null}
      {error && !editing ? (
        <Modal title="File path unavailable" onClose={() => setError("")}>
          <Notice type="error">{error}</Notice>
          <button className="button secondary" onClick={() => setError("")}>
            Close
          </button>
        </Modal>
      ) : null}
      {editing && (workspace || home) ? (
        <FolderAddressDialog
          home={Boolean(home)}
          folderName={accessRoot!.name}
          initialValue={input}
          required={Boolean(home || pending)}
          title={home && !pending ? "Edit home folder address" : undefined}
          submitLabel={pending ? "Save and copy" : "Save"}
          note={
            home && !pending && input
              ? "Is this still where your cAdtree home is? Update it if you moved the folder."
              : undefined
          }
          onCancel={() => {
            setEditing(false);
            setPending(null);
            setError("");
          }}
          onSave={async (path) => {
            if (copying.current) return;
            const currentVersion = version.current;
            copying.current = true;
            setBusy(true);
            setError("");
            try {
              const cacheWarning = await rememberFolderAddress(
                workspaceId!,
                path,
                accessHandle,
              );
              if (currentVersion !== version.current) return;
              setSetting({ workspaceId: workspaceId!, path, root: accessRoot });
              if (home)
                onHomeAddressChange?.({
                  homeId: home.identity.homeId,
                  root: home.root,
                  path,
                });
              setWarning(cacheWarning);
              const request = pending;
              setPending(null);
              setEditing(false);
              if (request) await execute(request, path);
            } catch (error) {
              if (currentVersion === version.current)
                setError(
                  error instanceof Error ? error.message : String(error),
                );
            } finally {
              if (currentVersion === version.current) {
                copying.current = false;
                setBusy(false);
              }
            }
          }}
        />
      ) : null}
      {manualPath !== null ? (
        <ManualCopyModal path={manualPath} onClose={() => setManualPath(null)} />
      ) : null}
      {warning && !editing ? (
        <div className="path-storage-warning">
          <Notice onDismiss={() => setWarning("")}>{warning}</Notice>
        </div>
      ) : null}
    </Shortcuts.Provider>
  );
}

function ManualCopyModal({
  path,
  onClose,
}: {
  path: string;
  onClose: () => void;
}) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // Runs after Modal's showModal() effect so focus lands on the path field instead of Close.
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.focus();
    field.select();
  }, []);
  return (
    <Modal title="Copy path manually" onClose={onClose}>
      <p>
        Clipboard access was denied or is unavailable. Select the plain path
        below and press Ctrl+C (Windows/Linux) or Command+C (macOS). No clipboard success has been confirmed.
      </p>
      <label className="field">
        <span>Path to copy</span>
        <textarea
          ref={fieldRef}
          autoFocus
          readOnly
          rows={4}
          value={path}
          onFocus={(event) => event.target.select()}
          onClick={(event) => event.currentTarget.select()}
          spellCheck={false}
        />
      </label>
      <button className="button secondary" onClick={onClose}>
        Close
      </button>
    </Modal>
  );
}

/** Generic path-copy control for a cAdtree home or folder (prompts for home address if unknown). */
export function CopyPathButton({
  target = "folder",
  resolve,
  label = "Copy path",
  feedback,
  className = "button secondary",
  disabled = false,
}: {
  target?: "home" | "folder";
  resolve?: ResolveFilePath;
  label?: string;
  feedback?: string;
  className?: string;
  disabled?: boolean;
}) {
  const context = useContext(Shortcuts);
  if (!context) return null;
  if (target === "home" ? !context.home : !resolve) return null;
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      onClick={() =>
        context.copy(
          target === "home"
            ? { kind: "home", feedback }
            : { resolve: resolve!, containingFolder: true, feedback },
        )
      }
    >
      <Copy
        size={className.includes("text-button") ? 14 : 15}
        aria-hidden="true"
      />
      <span>{label}</span>
    </button>
  );
}

/** Copies a folder's full address (asks for the home address first when it is unknown). */
export function CopyFolderPathButton({
  resolve,
  label = "Copy path",
  className = "button secondary",
}: {
  resolve: ResolveFilePath;
  label?: string;
  className?: string;
}) {
  return (
    <CopyPathButton
      target="folder"
      resolve={resolve}
      label={label}
      className={className}
    />
  );
}

export function HomeFolderAddressSetting() {
  const context = useContext(Shortcuts);
  if (!context?.home) return null;
  return (
    <button type="button" className="text-button" onClick={context.configure}>
      Edit home folder address
    </button>
  );
}

export interface FileMenuItem {
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  /** Why the item is disabled (or a hint), shown as its tooltip and description. */
  title?: string;
  onSelect: () => void;
}

let openFileMenu: HTMLDetailsElement | null = null;

/** One "…" menu per file row: Copy file path, Copy folder path and any extra items. */
export function FilePathActions({
  filePath,
  resolve,
  extraItems,
}: {
  filePath: string;
  resolve?: ResolveFilePath;
  extraItems?: FileMenuItem[];
}) {
  const context = useContext(Shortcuts);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const menu = menuRef.current;
    const close = (refocus: boolean) => {
      menu?.removeAttribute("open");
      setMenuOpen(false);
      if (refocus) menu?.querySelector<HTMLElement>("summary")?.focus();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };
    const onPointer = (event: Event) => {
      if (menu && !menu.contains(event.target as Node)) close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [menuOpen]);
  const canCopy = Boolean(context && resolve);
  const extras = extraItems ?? [];
  if (!canCopy && !extras.length) return null;
  const description = filePath;
  const choose = (
    event: React.MouseEvent<HTMLButtonElement>,
    action: () => void,
  ) => {
    const disclosure = event.currentTarget.closest("details");
    disclosure?.removeAttribute("open");
    disclosure?.querySelector<HTMLElement>("summary")?.focus();
    action();
  };
  return (
    <div
      className="file-path-actions"
    >
      <details
        className="file-path-menu"
        ref={menuRef}
        onToggle={(event) => {
          const menu = event.currentTarget;
          setMenuOpen(menu.open);
          if (menu.open) {
            if (openFileMenu && openFileMenu !== menu) openFileMenu.removeAttribute("open");
            openFileMenu = menu;
          } else if (openFileMenu === menu) openFileMenu = null;
        }}
      >
        <summary
          title={`File actions — ${description}`}
          aria-label={`File actions — ${description}`}
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </summary>
        <div className="file-path-menu-items">
          {canCopy ? (
            <>
              <button
                type="button"
                className="text-button"
                aria-label={`Copy file path — ${description}`}
                onClick={(event) =>
                  choose(event, () =>
                    context!.copy({ resolve: resolve!, containingFolder: false }),
                  )
                }
              >
                Copy file path
              </button>
              <button
                type="button"
                className="text-button"
                aria-label={`Copy folder path — ${description}`}
                onClick={(event) =>
                  choose(event, () =>
                    context!.copy({ resolve: resolve!, containingFolder: true }),
                  )
                }
              >
                Copy folder path
              </button>
            </>
          ) : null}
          {extras.map((item) => (
            <button
              type="button"
              className="text-button"
              key={item.label}
              disabled={item.disabled}
              title={item.title}
              aria-description={item.title}
              aria-label={item.ariaLabel ?? item.label}
              onClick={(event) => choose(event, item.onSelect)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}
