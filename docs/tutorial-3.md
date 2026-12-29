# Tutorial 3: Bring existing work into cAdtree

The steps, their drawn scenes and the notes live in `src/tutorials/bring-existing-work.tsx`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **Import a folder as a project** - Import existing project makes a copy of an ordinary folder. The folder itself stays unchanged.
2. **Work in the copy** - Open the files in the project's Main folder, and check that their links do not lead back to the old folder. cAdtree does not rewrite links inside files.
3. **Save the first version** - Importing an ordinary folder does not save a version. Save V1 before you change anything.
4. **Import a whole workspace** - Home options, Import existing workspace. This is only for a workspace that cAdtree made.

## Scenes

The scenes are drawn in HTML and CSS with made-up names and files. The shared parts are in `src/tutorials/scenes/`.

- Every app label a scene shows is listed in `src/tutorials/scenes/app-labels.ts`. `npm test` fails when the app no longer has one of them.
- Check every action at desktop and phone widths, in dark mode and with reduced motion: `npm run build`, then `node tests/tutorial-check.cjs Bring`.
