import { useEffect } from "react";
import { isWriting } from "../engine/locks";

/** The browser asks before the tab closes or reloads while something is being written, and only then. */
export function useLeaveWarning() {
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => {
      if (!isWriting()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, []);
}
