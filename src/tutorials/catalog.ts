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

export const TUTORIALS: TutorialEntry[] = [START_WITH_CADTREE];
