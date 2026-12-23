/** The shape of the tutorials that still use pictures. It goes when the last one is rebuilt. */

export interface TutorialHierarchyNode {
  label: string;
  detail: string;
  depth: number;
  highlight?: boolean;
}

export type TutorialVisualKind = "cadtree" | "os" | "concept";

export interface TutorialVisualAsset {
  src: string;
  alt: string;
  caption: string;
  kind: TutorialVisualKind;
}

export interface ImageTutorialStep {
  id: string;
  title: string;
  /** Shown before the summary: something the reader must have before they start. */
  requirement?: string;
  summary: string;
  points: string[];
  note?: string;
  nextHint?: string;
  hierarchy?: TutorialHierarchyNode[];
  visuals?: TutorialVisualAsset[];
}

export interface ImageTutorial {
  id: string;
  title: string;
  steps: ImageTutorialStep[];
}

export function clampTutorialStep(index: number, totalSteps: number): number {
  if (totalSteps <= 0) return 0;
  return Math.max(0, Math.min(totalSteps - 1, index));
}
