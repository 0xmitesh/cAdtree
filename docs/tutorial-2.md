# Tutorial 2: Save your first version

The steps, their drawn scenes and the notes live in `src/tutorials/save-first-revision.tsx`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **See what a version is** - A version is a copy of the whole project at one moment. Later changes to the files do not change it.
2. **Save version V1** - Fill in What changed, the one required line, and save.
3. **Change a file** - Work in the Main folder with your own app. cAdtree lists the file as Modified.
4. **Add a note and save V2** - Write a note for one file, save, and find both versions in History.
5. **Keep a reference with it** - Add a file that explains the design. The next version includes it.

## Scenes

The scenes are drawn in HTML and CSS with made-up names and files. The shared parts are in `src/tutorials/scenes/`.

- Every app label a scene shows is listed in `src/tutorials/scenes/app-labels.ts`. `npm test` fails when the app no longer has one of them.
- Check every action at desktop and phone widths, in dark mode and with reduced motion: `npm run build`, then `node tests/tutorial-check.cjs Save`.
