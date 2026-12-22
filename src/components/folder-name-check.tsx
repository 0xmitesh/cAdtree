import { useState } from "react";
import { mismatchedFolderName } from "../utils/folder-path";
import { Notice } from "./ui";

/** Holds back a typed address that ends in another name than the selected folder, once per address,
 * so the user checks it before it is used. It never blocks: a shortcut or link can carry another name. */
export function useFolderNameCheck(folderName: string, input: string, confirmLabel = "Use this address") {
  const [asked, setAsked] = useState("");
  const typedName = mismatchedFolderName(input, folderName);
  const asking = typedName !== null && asked === input;
  return {
    asking,
    confirmLabel,
    /** True when the caller must stop and let the user check the address first. */
    holdBack() {
      if (typedName === null || asking) return false;
      setAsked(input);
      return true;
    },
    notice: asking ? (
      <Notice type="info">
        This address ends in &ldquo;{typedName}&rdquo;, but the folder you selected is &ldquo;{folderName}&rdquo;. Check
        it. If it is right, choose {confirmLabel}.
      </Notice>
    ) : null,
  };
}
