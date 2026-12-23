# cAdtree

cAdtree™ keeps a version history for files that stay on your computer. You keep working in the apps you already use (SolidWorks, AutoCAD, or anything else that saves files); cAdtree saves versions of your project folder, lets you branch off to try alternatives, and records why you made each change.

It is made for people without enterprise file-management systems: individual engineers, students, freelancers and small teams, and also designers, artists, scientists and accountants. It is inspired by Git, but you don't need to know Git. It runs entirely in the browser, with nothing to install, and your files are never uploaded.

## Status

Early. cAdtree is in a building phase and has no stable release yet. It works only in **desktop browsers like Chrome and Edge**, because they let a web page work on a folder you choose. Safari and Firefox don't. The home page says so, and shows a clear notice in a browser that cannot open folders. So far it is being tested mainly with SolidWorks parts, assemblies and drawings on Windows.

cAdtree does not read or compare the contents of CAD files. It can tell you that a file changed (its checksum, a short fingerprint of its contents, is different), not what changed inside it.

## What it does today

- **Save versions.** Each version asks for a "What changed" line, with optional detail on why and what you noticed.
- **Design cases.** Start from a saved version and work on an alternative in its own folder, without disturbing the main line.
- **Copy files from a case.** Bring one case's changes into another, after reviewing the list. Files changed on both sides need a deliberate choice.
- **Bring back.** Make a case (or Main) match one of its earlier versions.
- **Discard.** Put unsaved changes back to the latest saved version. What was replaced is kept in a `Discarded` folder.
- **Get this version.** Take a single file from an earlier version.
- **Export a copy.** Write out any version, optionally with its references, to share or inspect.
- **References.** Pin supporting documents to a version or a file.
- **Recover without cAdtree.** Plain-text guides (Readme, Index, Map) and a self-contained restore page sit next to your files, so you can get them back even if you never open cAdtree again.

Signing in is optional and is not needed for local work. It doesn't upload your files.

## Run it locally

Requires Node 24.12 or newer.

```
npm ci
npm run dev        # http://127.0.0.1:2500
```

Checks:

```
npm run lint
npm test
npm run test:knowledge-lab
npm run build
npm run test:ui    # Playwright; run `npx playwright install chromium` first
```

### Optional sign-in

Sign-in is off unless you configure it. With no configuration the app hides the Account control, never loads Firebase and makes no Firebase network calls; everything local works the same.

To offer sign-in in your own build, use your own Firebase project (never someone else's):

1. Create a Firebase project and add a Web app.
2. Under Authentication, enable the providers you want (Google, Email/Password).
3. Under Authentication > Settings > Authorized domains, list only the domains you serve the app from (`127.0.0.1` for local development).
4. Copy `.env.example` to `.env.local` (git-ignored) or set the same variables in your hosting environment, and fill in `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID` from the web app's config snippet. All four are required.
5. Restart `npm run dev`, or rebuild: Vite reads them at start and build time.

### Public pages (SEO and /for-agents)

`site/` holds the public website pages that are built next to the app: `/about/`, `/features/`, `/how-it-works/`, three use-case pages, `/local-first/`, `/faq/` and `/for-agents/`, plus `sitemap.xml`, `robots.txt`, `llms.txt` and `llms-full.txt`. They are plain HTML with no JavaScript, styled by the app's own `src/index.css`, so search engines and AI crawlers read them as they are. `site/site-plugin.ts` adds them to the build, fills in their shared rail, footer, head tags and icons, and serves them from `npm run dev` at the same addresses. The app itself stays at `/`.

Canonical links, the sitemap and `llms.txt` need the live address. Set it when building, for example `CADTREE_SITE_URL=https://your-domain npm run build`. Without it they use the placeholder `https://cadtree.example`.

`AGENTS.md` and `DEVELOPMENT.md` describe the architecture and the rules the code must follow. `USER_GUIDE.md` is the guide for people using the app.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Licence

cAdtree is licensed under the GNU Affero General Public License v3.0 (see [LICENSE](LICENSE)). Code in any directory named `ee/` is not covered by the AGPL and is licensed separately under the terms in that directory's own LICENSE file. There is no such directory yet.

"cAdtree" is an unregistered trademark (cAdtree™). The name and logo are not licensed for use by forks.
