import { useCallback, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { clampStep, type TutorialDefinition } from "../tutorials/types";
import { Rich, ScenePlayer } from "./ScenePlayer";

/** The steps of one tutorial. Loaded together with its scenes when the tutorial opens. */
export function TutorialSteps({ tutorial, initialStep, onClose }: {
  tutorial: TutorialDefinition;
  initialStep: number;
  onClose: () => void;
}) {
  const total = tutorial.steps.length;
  const [stepIndex, setStepIndex] = useState(() => clampStep(initialStep, total));
  const playOn = useCallback(() => setStepIndex((at) => clampStep(at + 1, total)), [total]);
  const step = tutorial.steps[stepIndex];
  const isLast = stepIndex === total - 1;
  const body = useRef<HTMLDivElement>(null);
  const goTo = (next: number) => {
    setStepIndex(next);
    if (body.current) body.current.scrollTop = 0;
  };
  return (
    <div className="tutorial-viewer" data-tutorial-id={tutorial.id}>
      <div className="tutorial-body" ref={body}>
        <div className="tutorial-step-header">
          <div className="tutorial-step-title" aria-live="polite" aria-atomic="true">
            <p className="eyebrow">Step {stepIndex + 1} of {total}</p>
            <h3>{step.title}</h3>
          </div>
          <ol className="tutorial-step-list" aria-label="Steps">
            {tutorial.steps.map((item, at) => (
              <li key={item.id}>
                <button type="button" aria-label={`Step ${at + 1}: ${item.title}`} title={item.title} aria-current={at === stepIndex ? "step" : undefined} onClick={() => goTo(at)}>{at + 1}</button>
              </li>
            ))}
          </ol>
        </div>
        <p className="tutorial-summary"><Rich text={step.summary} /></p>
        <ScenePlayer scene={step.scene} onEnd={isLast ? undefined : playOn}>
          {step.notes?.length ? (
            <div className="tutorial-notes">
              <h4>Good to know</h4>
              <ul>{step.notes.map((note) => <li key={note}><Rich text={note} /></li>)}</ul>
            </div>
          ) : null}
        </ScenePlayer>
      </div>
      <div className="modal-actions tutorial-modal-actions">
        <button type="button" className="button secondary" onClick={onClose}>Close</button>
        <div className="tutorial-step-nav">
          <button type="button" className="button secondary" disabled={stepIndex === 0} onClick={() => goTo(stepIndex - 1)}>
            <ArrowLeft size={15} aria-hidden="true" />Previous step
          </button>
          {isLast ? (
            <button type="button" className="button primary" onClick={onClose}><Check size={15} aria-hidden="true" />Finish</button>
          ) : (
            <button type="button" className="button primary" onClick={() => goTo(stepIndex + 1)}>
              Next step<ArrowRight size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
