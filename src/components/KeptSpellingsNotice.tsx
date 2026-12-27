import type { KeptSpelling } from "../engine/case-paths";
import { Notice } from "./ui";

const detailFor = (item: KeptSpelling) => {
  switch (item.outcome) {
    case "folder-kept":
      return "folder name stays on disk";
    case "updated":
      return "contents updated";
    case "matches":
      return "contents already match; nothing written";
    case "unselected":
      return "not selected, so nothing is written";
    case "needs-decision":
      return "needs a decision, so nothing is written";
    case "changed-here-only":
      return "changed only here, so nothing is written";
    case "blocked":
      return "blocked, so nothing is written";
  }
};

/**
 * Shows both spellings for every file or folder where only capital letters
 * differ from what is kept on disk.
 */
export function KeptSpellingsNotice({
  spellings,
  fromLabel,
  autoSaved = false,
}: {
  spellings: readonly KeptSpelling[];
  fromLabel: string;
  autoSaved?: boolean;
}) {
  if (!spellings.length) return null;
  const suffix = (item: KeptSpelling) => (item.entry === "folder" ? "/" : "");
  return (
    <Notice>
      <div className="kept-spellings" data-testid="kept-spellings">
        <strong>Names kept as they are on disk</strong>
        <p className="small">
          cAdtree keeps the capital letters currently on disk and only updates file
          contents.{autoSaved ? " The version saved afterwards records the names on disk." : ""}{" "}
          To change only the capital letters, rename the file or folder in your
          file manager. If another tool you use treats capital letters as different
          names, check its links after.
        </p>
        <ul className="application-actions">
          {spellings.map((item) => {
            const disk = `${item.diskPath}${suffix(item)}`;
            const wanted = `${item.wantedPath}${suffix(item)}`;
            return (
              <li key={`${item.entry}:${item.diskPath}:${item.wantedPath}`} className="small">
                <span className="file-path">{disk}</span>{" "}
                <span className="muted">
                  (spelled <span className="file-path">{wanted}</span> in {fromLabel} · {detailFor(item)})
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </Notice>
  );
}
