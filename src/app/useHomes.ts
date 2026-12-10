import { useCallback, useEffect, useRef, useState } from "react";
import { RealFileSystemAdapter } from "../engine/fs-adapter";
import { checkHomeFolder, type HomeFolderState, type HomeState } from "../engine/home-service";
import {
  forgetHome,
  getRememberedHome,
  getWorkspacePath,
  listRememberedHomes,
  setHomeStarred,
  type KnownHome,
  type RememberedHome,
} from "../engine/idb-store";

export type HomeStatus = HomeFolderState | "needs-access";
export const HOME_STATUS_WORDS: Record<HomeStatus, string> = {
  ready: "Ready",
  "needs-access": "Needs access",
  unavailable: "Unavailable",
  unreadable: "Cannot read",
  "different-home": "Different home",
};

export interface HomeRow {
  entry: KnownHome;
  address: string;
  status: HomeStatus;
  /** The home connected in this tab. It is never forgotten from under the user. */
  connected: boolean;
  /** This exact folder is the last-used home. Matched by folder, never by ID or name, which copies share. */
  lastUsed: boolean;
}

/** Looks without asking for access and without writing anything. */
async function describe(entry: KnownHome, current: HomeState | null, last: RememberedHome | null): Promise<HomeRow> {
  const root = new RealFileSystemAdapter(entry.rootHandle);
  let connected = false;
  let lastUsed = false;
  let status: HomeStatus = "unavailable";
  let address = entry.address ?? "";
  try {
    connected = current !== null && (await current.root.isSameEntry(root));
    lastUsed = last !== null && (await entry.rootHandle.isSameEntry(last.rootHandle));
    address = (await getWorkspacePath(entry.homeId, entry.rootHandle)) || address;
    status =
      (await root.queryPermission("readwrite")) !== "granted"
        ? "needs-access"
        : await checkHomeFolder(root, entry.homeId);
  } catch {
    // The browser can no longer reach the folder: moved, deleted or on a drive that is not connected.
  }
  return { entry, address, status, connected, lastUsed };
}

/** The list of remembered homes behind the home switcher and welcome page. Opening one stays with App's connectHome. */
export function useHomes({
  home,
  rememberedHome,
  setRememberedHome,
}: {
  home: HomeState | null;
  rememberedHome: RememberedHome | null;
  setRememberedHome: (home: RememberedHome | null) => void;
}) {
  const [homesOpen, setHomesOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<HomeRow[] | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await Promise.all((await listRememberedHomes()).map((entry) => describe(entry, home, rememberedHome)));
      if (request === latest.current) {
        setRows(next);
        setLoading(false);
      }
    } catch {
      if (request !== latest.current) return;
      setRows([]);
      setLoading(false);
      setMessage({ type: "error", text: "This browser could not read its list of homes. You can still choose a home folder." });
    }
  }, [home, rememberedHome]);
  useEffect(() => {
    void load();
  }, [load]);
  const showHomes = () => {
    setMessage(null);
    setLoading(true);
    setHomesOpen(true);
    void load();
  };
  const forget = async (row: HomeRow) => {
    try {
      await forgetHome(row.entry.key);
      setRememberedHome(await getRememberedHome());
      setMessage({ type: "success", text: `Forgot "${row.entry.name}". Its folder and files were not changed.` });
    } catch {
      setMessage({ type: "error", text: `This browser could not forget "${row.entry.name}". Nothing was changed.` });
    }
    await load();
  };
  const toggleStar = async (row: HomeRow) => {
    const nextStarred = row.entry.starredAt === undefined;
    try {
      await setHomeStarred(row.entry.key, nextStarred);
    } catch {
      setMessage({ type: "error", text: `This browser could not save your star for "${row.entry.name}".` });
    }
    await load();
  };
  return { homesOpen, loading, rows, message, showHomes, closeHomes: () => setHomesOpen(false), forget, toggleStar };
}
