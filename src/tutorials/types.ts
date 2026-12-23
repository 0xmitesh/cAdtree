import type { ReactNode } from "react";

export type SceneAction = "click" | "right-click" | "press";

/**
 * One action of a scene. The player shows the state before the action with the pointer on `at`,
 * then performs it. A beat without `do`, `type` or `set` only points something out.
 */
export interface Beat<S> {
  /** The action in words: the visible text equivalent. **Name** marks a button or label on screen. */
  say: string;
  /** The `data-t` name of the element the pointer goes to. It must exist before this action runs. */
  at: string;
  do?: SceneAction;
  /** Keys drawn next to the pointer, for example Ctrl+V. */
  keys?: string;
  /** Text typed letter by letter into one text field of the state. */
  type?: { into: keyof S & string; text: string };
  /** What the action changes. */
  set?: Partial<S>;
}

export interface Scene<S> {
  /** One line that says what the drawing shows. */
  label: string;
  /** Draws a window that belongs to Windows, not to cAdtree. */
  windows?: boolean;
  start: S;
  beats: Beat<S>[];
  view: (state: S) => ReactNode;
}

export type SceneState = Record<string, unknown>;
export type AnyScene = Scene<SceneState>;

/** Checks a scene against its own state type, then lets the player treat all scenes alike. */
export function defineScene<S extends object>(scene: Scene<S>): AnyScene {
  return scene as unknown as AnyScene;
}

export interface TutorialStep {
  id: string;
  title: string;
  /** Shown first: something the reader must have before they start. */
  requirement?: string;
  summary: string;
  scene: AnyScene;
  /** Facts the scene cannot show. */
  notes?: string[];
}

export interface TutorialDefinition {
  id: string;
  title: string;
  steps: TutorialStep[];
}

export function clampStep(index: number, total: number): number {
  return Math.max(0, Math.min(total - 1, index));
}

/** The state before beat `index`; `beats.length` gives the state after the last one. */
export function stateBefore(scene: AnyScene, index: number): SceneState {
  let state = scene.start;
  for (const beat of scene.beats.slice(0, index)) state = afterBeat(state, beat);
  return state;
}

export function afterBeat(state: SceneState, beat: Beat<SceneState>): SceneState {
  return {
    ...state,
    ...(beat.type ? { [beat.type.into]: beat.type.text } : {}),
    ...beat.set,
  };
}
