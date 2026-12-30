// Offline guide files (AGENTS.md §2) that browser fixtures must not count as changes to the user's data.
// The app writes the home Readme and Index when a writable home is opened, and a project's Map, restore page, file history
// and version files after a successful write to that project. They are derived and never read back.
export const isHomeGuideFile = (path: string): boolean => path === "_README cAdtree.txt" || path === "_INDEX cAdtree.txt";
// Paths are relative to the home: <workspace>/projects/<project>/_MAP cAdtree.txt, .../_VERSIONS cAdtree/V<n>.txt and so on
// (vault/revisions/<id>.txt is guide format 2's listing, still matched for older fixtures).
// Anchored so a file with these names inside working/… is still counted as the user's data.
export const isProjectGuideFile = (path: string): boolean =>
  /^[^/]+\/projects\/[^/]+\/(_MAP cAdtree\.txt|_RESTORE cAdtree\.html|_FILE HISTORY cAdtree\.csv|_VERSIONS cAdtree\/V\d+(?: \(\d\))?\.txt|vault\/revisions\/[^/]+\.txt)$/.test(path);
// The folder that holds the version files (guide format 3): created by the first guide refresh of a project with versions.
export const isProjectGuideFolder = (path: string): boolean => /^[^/]+\/projects\/[^/]+\/_VERSIONS cAdtree$/.test(path);
