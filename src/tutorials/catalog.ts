import type { TutorialDefinition } from "./types";

/** What the Learn cards need. The steps and their scenes load only when a tutorial opens. */
export interface TutorialEntry {
  id: string;
  title: string;
  description: string;
  /** Shown on the card before the tutorial is loaded; a test keeps it equal to the real count. */
  steps: number;
  load: () => Promise<TutorialDefinition>;
}

export const START_WITH_CADTREE: TutorialEntry = {
  id: "start-with-cadtree",
  title: "Start with cAdtree",
  description: "Set up cAdtree home, create a workspace and create your first project.",
  steps: 5,
  load: () => import("./start-with-cadtree").then((module) => module.TUTORIAL),
};

export const SAVE_FIRST_VERSION: TutorialEntry = {
  id: "save-first-revision",
  title: "Save your first version",
  description: "Save versions of your project, add notes and keep reference files with it.",
  steps: 5,
  load: () => import("./save-first-revision").then((module) => module.TUTORIAL),
};

export const BRING_EXISTING_WORK: TutorialEntry = {
  id: "bring-existing-work",
  title: "Bring existing work into cAdtree",
  description: "Copy an existing folder or workspace into cAdtree.",
  steps: 4,
  load: () => import("./bring-existing-work").then((module) => module.TUTORIAL),
};

export const EXPLORE_ALTERNATIVES: TutorialEntry = {
  id: "explore-design-alternatives",
  title: "Explore design alternatives",
  description: "Try another idea in a design case while Main stays the same.",
  steps: 5,
  load: () => import("./explore-design-alternatives").then((module) => module.TUTORIAL),
};

export const COMPARE_AND_RECOVER: TutorialEntry = {
  id: "compare-apply-recover",
  title: "Compare, copy and bring back",
  description: "Compare versions, copy from a case and bring back earlier work.",
  steps: 6,
  load: () => import("./compare-apply-recover").then((module) => module.TUTORIAL),
};

export const TUTORIALS: TutorialEntry[] = [START_WITH_CADTREE, SAVE_FIRST_VERSION, BRING_EXISTING_WORK, EXPLORE_ALTERNATIVES, COMPARE_AND_RECOVER];
