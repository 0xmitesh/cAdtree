# Tutorial 5: Compare, copy and bring back

The steps, their drawn scenes and the notes live in `src/tutorials/compare-apply-recover.tsx`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **Compare two versions** - In History, select a version and click Compare. The list shows which files differ, not what changed inside them.
2. **Copy files from a case** - Choose which files go into Main. A file changed on both sides needs Keep mine or Take theirs. The result is saved as a new version.
3. **Bring back an earlier version** - The whole project matches the earlier version again. The versions in between stay.
4. **Get one file from an earlier version** - Get this version replaces one file. The result is an unsaved change.
5. **Discard unsaved changes** - Files go back to the last saved version. A copy of the edits stays in the Discarded folder.
6. **Export a copy to share** - Write a saved version to a folder you choose.

## Scenes

The scenes are drawn in HTML and CSS with made-up names and files. The shared parts are in `src/tutorials/scenes/`.

- Every app label a scene shows is listed in `src/tutorials/scenes/app-labels.ts`. `npm test` fails when the app no longer has one of them.
- Check every action at desktop and phone widths, in dark mode and with reduced motion: `npm run build`, then `node tests/tutorial-check.cjs Compare`.
