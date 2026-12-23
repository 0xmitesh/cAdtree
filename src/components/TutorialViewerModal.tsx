import { useEffect, useState, type ComponentType } from "react";
import type { TutorialEntry } from "../tutorials/catalog";
import type { ImageTutorial } from "../tutorials/image-tutorial";
import type { TutorialDefinition } from "../tutorials/types";
import { ImageTutorialViewer } from "./ImageTutorialViewer";
import { Modal, Notice } from "./ui";

type Steps = ComponentType<{ tutorial: TutorialDefinition; initialStep: number; onClose: () => void }>;
type Loaded = { tutorial: TutorialDefinition; Steps: Steps };

/** The tutorial window. The steps, their player and their scenes load when it opens. */
export function TutorialViewerModal({ tutorial, initialStep = 0, onClose }: {
  tutorial: TutorialEntry | ImageTutorial;
  initialStep?: number;
  onClose: () => void;
}) {
  if (!("load" in tutorial)) return <ImageTutorialViewer tutorial={tutorial} initialStep={initialStep} onClose={onClose} />;
  return <SceneTutorial entry={tutorial} initialStep={initialStep} onClose={onClose} />;
}

function SceneTutorial({ entry, initialStep, onClose }: { entry: TutorialEntry; initialStep: number; onClose: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    Promise.all([entry.load(), import("./TutorialSteps")]).then(
      ([tutorial, { TutorialSteps }]) => { if (current) setLoaded({ tutorial, Steps: TutorialSteps }); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [entry, attempt]);
  return (
    <Modal title={entry.title} onClose={onClose}>
      {loaded ? <loaded.Steps tutorial={loaded.tutorial} initialStep={initialStep} onClose={onClose} /> : (
        <div className="tutorial-viewer tutorial-loading">
          {failed
            ? <Notice type="error">This tutorial could not be loaded. Check your internet connection, then try again. If it still fails, reload the page.</Notice>
            : <p role="status">Opening the tutorial...</p>}
          <div className="modal-actions">
            <button type="button" className="button secondary" onClick={onClose}>Close</button>
            {failed ? <button type="button" className="button primary" onClick={() => setAttempt(attempt + 1)}>Try again</button> : null}
          </div>
        </div>
      )}
    </Modal>
  );
}
