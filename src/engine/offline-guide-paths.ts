/**
 * Paths and constants of the offline guide (pure, no imports from the services).
 * Kept apart from offline-guide.ts so path-budget.ts can list them without an import cycle
 * (offline-guide.ts needs workspace-service, which needs path-budget). offline-guide.ts re-exports them.
 */

/** Version of the guide text layout. Bump when the layout changes. */
export const OFFLINE_GUIDE_FORMAT_VERSION = 3;

/** File name of a project's Map, directly inside the project folder (the leading `_` sorts it first). */
export const PROJECT_MAP_FILENAME = '_MAP cAdtree.txt';

/** File name of a project's restore page, directly inside the project folder, next to the Map. */
export const PROJECT_RESTORE_PAGE_FILENAME = '_RESTORE cAdtree.html';

/** Folder of the per-version files (`V3.txt`), directly inside the project folder, next to the Map. */
export const PROJECT_VERSIONS_FOLDER = '_VERSIONS cAdtree';

/** File name of a project's file history (CSV, one row per file change), directly inside the project folder. */
export const PROJECT_FILE_HISTORY_FILENAME = '_FILE HISTORY cAdtree.csv';

/** File names of the home-level guide files, directly inside the home folder. */
export const HOME_README_FILENAME = '_README cAdtree.txt';
export const HOME_INDEX_FILENAME = '_INDEX cAdtree.txt';

/** Largest version number and clash counter the path-budget template covers (`V999999 (9).txt`). */
export const VERSION_FILE_MAX_NUMBER = 999_999;
export const VERSION_FILE_MAX_CLASH = 9;

/** Relative to the home folder. These sit outside every project, so they are not part of the path-budget reserve. */
export const homeReadmePath = (): string[] => [HOME_README_FILENAME];
export const homeIndexPath = (): string[] => [HOME_INDEX_FILENAME];

/** Relative to the project folder. */
export const projectMapPath = (): string[] => [PROJECT_MAP_FILENAME];
export const restorePagePath = (): string[] => [PROJECT_RESTORE_PAGE_FILENAME];
export const fileHistoryPath = (): string[] => [PROJECT_FILE_HISTORY_FILENAME];

/**
 * One version's file, relative to the project folder: `_VERSIONS cAdtree/V3.txt`. Version numbers are
 * project-wide, so they are unique in a healthy project; a second version with the same number (only after a
 * damaged save was put back) gets `V3 (2).txt`.
 */
export const versionFilePath = (displayNumber: number, clash = 1): string[] => [
  PROJECT_VERSIONS_FOLDER,
  clash > 1 ? `V${displayNumber} (${clash}).txt` : `V${displayNumber}.txt`,
];

/**
 * Where guide format 2 kept a version listing, relative to the vault folder. No longer written (format 3 writes
 * versionFilePath instead); vault-service still points to one when an older home has it.
 */
export const revisionListingPath = (revisionId: string): string[] => ['revisions', `${revisionId}.txt`];
