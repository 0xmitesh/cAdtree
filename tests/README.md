# tests/

What lives here, and which parts the standard checks run.

## Run by the standard checks

- `browser/*.spec.ts`: Playwright browser tests (`npm run test:ui`).
- `knowledge-lab/*.test.ts(x)`: Knowledge Lab tests (`npm run test:knowledge-lab`); see `knowledge-lab/README.md`.
- Shared helpers and fixtures imported by the unit tests in `src/` (`npm test`) and by the browser tests: `dom.ts`, `test-auth.ts`, `browser-test-auth.ts`, `native-fs.ts`, `file-picker.ts`, `app-controls.ts`, the `*-fixture.ts`, `*-seed.ts` and `*-sample.ts` files, `history-data.ts` and `offline-guide-files.ts`.
- Development entry pages served by `npm run dev`: `preview.html`, `synthetic.html` (the start page of `npm run dev:synthetic`) and `knowledge-lab.html` (`npm run dev:knowledge-lab`).

## Manual scripts (not run by CI)

These are run by hand when needed.

- `tutorial-check.cjs`: play one scene of each tutorial, then go through every action at desktop and phone widths, in dark mode and with reduced motion. It screenshots each action and the home page (supported and unsupported browser) and checks that the target of every action is in view, that the notes fit, and that there are no page errors or sideways scrolling. Add the start of a title to check one tutorial, for example `Compare`. Run `npm run build` first; it needs Google Chrome.
- `project-learning-check.cjs`: an older browser regression of the project view (case context, views, references), with disposable file handles and the test sign-in. It may be stale.
- `folder-access-diagnostic.html`: a stand-alone page that checks whether this browser grants read, or read and write, access to a chosen folder. It performs no writes. Open it from `npm run dev` at `/tests/folder-access-diagnostic.html`.

Evidence and screenshots from these scripts go to `artifacts/`, which git ignores.
