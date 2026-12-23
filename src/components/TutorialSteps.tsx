import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { clampStep, type TutorialDefinition } from "../tutorials/types";
import { Rich, ScenePlayer } from "./ScenePlayer";
import { Notice } from "./ui";

/** The steps of one tutorial. Loaded together with its scenes when the tutorial opens. */
export function TutorialSteps({ tutorial, initialStep, onClose }: {
  tutorial: TutorialDefinition;
  initialStep: number;
  onClose: () => void;
}) {
  const total = tutorial.steps.length;
  const [stepIndex, setStepIndex] = useState(() => clampStep(initialStep, total));
  const step = tutorial.steps[stepIndex];
  const isLast = stepIndex === total - 1;
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = top.current?.closest("dialog");
    if (dialog) dialog.scrollTop = 0;
  }, [stepIndex]);
  return (
    <div className="tutorial-viewer" data-tutorial-id={tutorial.id} ref={top}>
      <div className="tutorial-step-header">
        <p className="eyebrow" aria-live="polite">Step {stepIndex + 1} of {total}</p>
        <h3>{step.title}</h3>
      </div>
      {step.requirement ? <Notice>{step.requirement}</Notice> : null}
      <p className="tutorial-summary"><Rich text={step.summary} /></p>
      <ScenePlayer key={step.id} scene={step.scene} />
      {step.notes?.length ? (
        <div className="tutorial-notes">
          <h4>Good to know</h4>
          <ul>{step.notes.map((note) => <li key={note}><Rich text={note} /></li>)}</ul>
        </div>
      ) : null}
      <div className="modal-actions tutorial-modal-actions">
        <button type="button" className="button secondary" onClick={onClose}>Close</button>
        <div className="tutorial-step-nav">
          <button type="button" className="button secondary" disabled={stepIndex === 0} onClick={() => setStepIndex(stepIndex - 1)}>
            <ArrowLeft size={15} aria-hidden="true" />Previous step
          </button>
          {isLast ? (
            <button type="button" className="button primary" onClick={onClose}><Check size={15} aria-hidden="true" />Finish</button>
          ) : (
            <button type="button" className="button primary" onClick={() => setStepIndex(stepIndex + 1)}>
              Next step<ArrowRight size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
