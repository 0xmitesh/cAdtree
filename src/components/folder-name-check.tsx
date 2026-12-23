import { useState } from "react";
import { mismatchedFolderName } from "../utils/folder-path";
import { Notice } from "./ui";

/** A dialog can be taller than the window, with its buttons pinned over the bottom of it. */
const reveal = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: "center" });

/** Holds back a typed address that ends in another name than the selected folder, once per address
 * and selected folder (`chosen`), so the user checks it before it is used. It never blocks: a shortcut
 * or link can carry another name. */
export function useFolderNameCheck(
  folderName: string,
  input: string,
  confirmLabel = "Use this address",
  chosen: unknown = folderName,
) {
  const [asked, setAsked] = useState<{ input: string; chosen: unknown } | null>(null);
  const typedName = mismatchedFolderName(input, folderName);
  const asking = typedName !== null && asked?.input === input && asked.chosen === chosen;
  return {
    asking,
    confirmLabel,
    /** True when the caller must stop and let the user check the address first. */
    holdBack() {
      if (typedName === null || asking) return false;
      setAsked({ input, chosen });
      return true;
    },
    notice: asking ? (
      <div ref={reveal}>
        <Notice type="info">
          This address ends in &ldquo;{typedName}&rdquo;, but the folder you selected is &ldquo;{folderName}&rdquo;.
          Check it. If it is right, choose {confirmLabel}.
        </Notice>
      </div>
    ) : null,
  };
}
