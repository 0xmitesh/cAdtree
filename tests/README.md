# tests/

What lives here, and which parts the standard checks run.

## Run by the standard checks

- `browser/*.spec.ts`: Playwright browser tests (`npm run test:ui`).
- `knowledge-lab/*.test.ts(x)`: Knowledge Lab tests (`npm run test:knowledge-lab`); see `knowledge-lab/README.md`.
- Shared helpers and fixtures imported by the unit tests in `src/` (`npm test`) and by the browser tests: `dom.ts`, `test-auth.ts`, `browser-test-auth.ts`, `native-fs.ts`, `file-picker.ts`, `app-controls.ts`, the `*-fixture.ts`, `*-seed.ts` and `*-sample.ts` files, `history-data.ts` and `offline-guide-files.ts`.
- Development entry pages served by `npm run dev`: `preview.html`, `synthetic.html` (the start page of `npm run dev:synthetic`) and `knowledge-lab.html` (`npm run dev:knowledge-lab`).

## Manual scripts (not run by CI)

These are run by hand when needed. They stay here because the tutorial docs (`docs/tutorial-*.md`) cite them by these paths; they will be revisited with the tutorial rework.

- `tutorial-{2,3,4,5}-capture.cjs`: regenerate the tutorial screenshots in `public/tutorials/` from the real app. Run `npm run build` first; they need Google Chrome. Keep only PNGs whose content really changed.
- `tutorial-{4,5}-check.cjs`: check the tutorial viewer at several window sizes. Run `npm run build` first.
- `project-learning-check.cjs`: an older browser regression of the project view (case context, views, references), with disposable file handles and the test sign-in. It may be stale.
- `folder-access-diagnostic.html`: a stand-alone page that checks whether this browser grants read, or read and write, access to a chosen folder. It performs no writes. Open it from `npm run dev` at `/tests/folder-access-diagnostic.html`.

Evidence and screenshots from these scripts go to `artifacts/`, which git ignores.
