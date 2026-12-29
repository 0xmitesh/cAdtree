# Tutorial 4: Explore design alternatives

The steps, their drawn scenes and the notes live in `src/tutorials/explore-design-alternatives.tsx`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **See when a design case helps** - A case starts from a saved version and has its own folder and history. Main stays as it is.
2. **Create a design case** - In History, select a version and click Create design case from this version. Why is optional.
3. **Work in the folder of the case** - Main uses `working/main`; a case uses `working/<case name>`. Open the files from that folder.
4. **Switch between cases** - Choose a case in the Explorer. Switching never moves files.
5. **Save a version on the case** - The version belongs to the case. Compare with Main and Hide case are under Design cases.

## Scenes

The scenes are drawn in HTML and CSS with made-up names and files. The shared parts are in `src/tutorials/scenes/`.

- Every app label a scene shows is listed in `src/tutorials/scenes/app-labels.ts`. `npm test` fails when the app no longer has one of them.
- Check every action at desktop and phone widths, in dark mode and with reduced motion: `npm run build`, then `node tests/tutorial-check.cjs Explore`.
