import { useRef, useState } from "react";
import { RealFileSystemAdapter } from "../engine/fs-adapter";
import { checkHomeFolder, type HomeFolderState, type HomeState } from "../engine/home-service";
import {
  forgetHome,
  getRememberedHome,
  getWorkspacePath,
  listRememberedHomes,
  type KnownHome,
  type RememberedHome,
} from "../engine/idb-store";

export type HomeStatus = HomeFolderState | "needs-access";
export interface HomeRow {
  entry: KnownHome;
  address: string;
  status: HomeStatus;
  /** The home connected in this tab. It is never forgotten from under the user. */
  connected: boolean;
}

/** Looks without asking for access and without writing anything. */
async function describe(entry: KnownHome, current: HomeState | null): Promise<HomeRow> {
  const root = new RealFileSystemAdapter(entry.rootHandle);
  let connected = false;
  let status: HomeStatus = "unavailable";
  let address = entry.address ?? "";
  try {
    connected = current !== null && (await current.root.isSameEntry(root));
    address = (await getWorkspacePath(entry.homeId, entry.rootHandle)) || address;
    status =
      (await root.queryPermission("readwrite")) !== "granted"
        ? "needs-access"
        : await checkHomeFolder(root, entry.homeId);
  } catch {
    // The browser can no longer reach the folder: moved, deleted or on a drive that is not connected.
  }
  return { entry, address, status, connected };
}

/** The list of remembered homes behind the home switcher. Opening one stays with App's connectHome. */
export function useHomes({
  home,
  setRememberedHome,
}: {
  home: HomeState | null;
  setRememberedHome: (home: RememberedHome | null) => void;
}) {
  const [homesOpen, setHomesOpen] = useState(false);
  const [rows, setRows] = useState<HomeRow[] | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const latest = useRef(0);
  const load = async () => {
    const request = ++latest.current;
    try {
      const next = await Promise.all((await listRememberedHomes()).map((entry) => describe(entry, home)));
      if (request === latest.current) setRows(next);
    } catch {
      if (request !== latest.current) return;
      setRows([]);
      setMessage({ type: "error", text: "This browser could not read its list of homes. You can still choose a home folder." });
    }
  };
  const showHomes = () => {
    setMessage(null);
    setRows(null);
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
  return { homesOpen, rows, message, showHomes, closeHomes: () => setHomesOpen(false), forget };
}
