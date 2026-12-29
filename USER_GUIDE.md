# cAdtree — home and managed workspace guide

Your designs. Your versions. Your storage.

## Run locally

cAdtree works only in desktop browsers like Chrome and Edge. The home page says so, and shows a notice at the top when this browser cannot open folders. Use a current standalone desktop Microsoft Edge or Google Chrome tab on Windows, macOS or Linux. Folder access is checked by browser capability, not by operating-system name. Use HTTPS or localhost; an embedded preview, Safari or Firefox cannot provide this folder workflow. If access is denied or revoked, allow local folder access in the browser site settings and explicitly reconnect the home. Cancelling a picker makes no connection or version. From the source folder:

```powershell
npm ci
npm run dev
```

Open `http://127.0.0.1:2500/`. The development server listens only on your computer. If it is already running, refresh the page instead of starting another server on the same port.

For the production build:

```powershell
npm run build
npm run preview -- --host=127.0.0.1 --port=2501 --strictPort
```

Open `http://127.0.0.1:2501/`. The build is written to `dist/` (`index.html` and its bundled `assets/`); to host it elsewhere, serve that directory over localhost or HTTPS. Opening the HTML directly as a computer file is not the supported folder-access workflow.

## Choose your cAdtree home

The hierarchy is **cAdtree home → Workspaces → Projects → Design cases and versions**. Workspaces can represent clients, CAD tools, organisations, or other groups. They are organisational folders; no accounts, collaboration roles, or access controls are added. You do not need to sign in to use cAdtree: everything on your own computer works without an account. The **Account** control at the bottom of the left navigation lets you sign in anyway. Signing in unlocks optional backup of saved versions to your own Google Drive (when configured in your build); sharing and an AI knowledge base are not available yet.

1. The welcome screen introduces saved design history, separate cases and recovery. Choose **Start my cAdtree home** for a new beginning. cAdtree first says what to do in the folder window; choose **Choose folder** to open it. In the native folder picker, create/select a dedicated empty folder, suggested name **Cadtree**, and copy its path before selecting it (on Windows, right-click the folder and choose **Copy as path**, or press Ctrl+Shift+C). Unrelated populated storage is rejected. **Open my cAdtree home** opens an existing recognized home; it and **Import existing workspace** show the same kind of note first. Once this browser remembers a home, the same two choices read **Start another home** and **Add existing home**. Home management options appear after connecting a home.
2. In **Complete home setup**, enter the selected folder’s full **cAdtree home folder address**, for example `D:\Cadtree`. Paste the path you copied; surrounding quotes are removed for you. This is required before the home is connected. Cancel or Back leaves the selected folder untouched; Back lets you choose a different folder, which clears the address. The browser grants folder access but does not share its full absolute address, so cAdtree can compare only the last folder name of your entry with the selected folder. If they differ, it asks you to check the address before using it.
3. On **My workspaces**, **Copy home path** copies the cAdtree home folder's full address. Choose **Create workspace** and enter a readable name. cAdtree creates a folder with that name inside the home automatically (characters a folder name can't hold become `-`). No second parent picker is needed. A repeated name gets its own identity and a folder with a counter, such as `Client ABC (2)`.
4. **Open workspace** opens its projects. Use **Explorer** to move between connected workspaces, or **My workspaces** to return home. Switching never removes another workspace's registration.
5. The home shows actual discovered project counts and connection state. Missing, damaged, duplicate, and incomplete locations remain visible; no identity is guessed from a folder name.

Select the **cAdtree logo** to revisit the introduction. **My workspaces** returns to your connected home's workspace overview. **Learn cAdtree** in the sidebar opens the tutorials from any screen, including after creating a new home before any workspace or project exists. Returning from the introduction keeps the connected home available without another folder prompt.

The sidebar's **Explorer** presents an expandable **cAdtree home → Workspace → Project → Case** tree in the same theme. Workspaces are selected through this tree, without a duplicate workspace shortcut above it. Use a chevron to expand/collapse a folder; select its name to open it. Selecting the current workspace returns to its overview while retaining the loaded project context and drafts. Selecting a case explicitly changes the active working context. Moving keyboard focus or expanding folders does not change the active case or the version being inspected. The tree contains product navigation rather than editable vault internals.

The Explorer pane stays in the same sidebar position and retains its height when a project opens. **History**, **Changes**, and **Settings** appear in the project area beneath the tree. The tree scrolls independently when expanded folders exceed its available space.

Use Up/Down to move through visible items, Right/Left to expand/collapse or move to a child/parent, Home/End for the first/last item, and Enter/Space to open the focused item. On smaller screens, **Browse folders** opens the explorer in a dialog. Unavailable locations remain labelled and cannot be opened through the tree. Each tree selection validates its workspace/project identities and case binding before installing the new context.

```text
Cadtree/
  .cadtree-home.json                 portable home identity
  .cadtree-home/workspaces/          checked registrations and publication markers
  _README cAdtree.txt                offline guide: how to recover files without cAdtree
  _INDEX cAdtree.txt                 offline guide: your workspaces and projects
  Personal SolidWorks/               a workspace: its identity and projects
  Client ABC/
  Client ABC (2)/                    a second workspace with the same name
  AutoCAD/
```

## Create or import a project inside a workspace

Choose **Create project**, enter a name, and confirm. cAdtree creates an empty managed project and its Main working folder inside the workspace automatically and opens **Changes**. Use **Copy Main folder path** in the notice or **Copy working folder path** on **Changes** to copy `working/main`'s address, put your files there, and save your first version explicitly when cAdtree lists them.

Choose **Import existing project**, then **Choose project folder**. Save and close CAD documents before selecting the original CAD folder. Its folder name becomes the project name; copying and verification begin after selection, without a second name or submit step. The original stays untouched. Continue editing the managed Main copy and check CAD references. Import creates no version automatically.

A project or workspace shows **Location details** (technical identities and paths) only when it needs attention or has extra or moved locations. History, Changes, Settings, and case controls belong to an opened project.

Typical layout, relative to the selected workspace:

```text
.cadtree-workspace.json
projects/Packaging Gripper/
  .cadtree/                      portable project and case locations
  _MAP cAdtree.txt               offline guide: cases, versions and how to recover
  _RESTORE cAdtree.html          offline restore page (open it in Chrome or Edge)
  vault/                         shared immutable version history and objects
  working/main/                  Main's editable CAD files
  working/Lightweight bracket/   a case's independent editable CAD files
  Discarded/                     copies of discarded changes (created when needed)
```

Project and case folders also use the names you typed, with ` (2)` on a clash. `main` is reserved for Main's folder.

Names that Windows reserves for devices (`CON`, `PRN`, `AUX`, `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9`, with or without an extension such as `COM0.txt`) cannot be saved on any computer, so projects stay portable to Windows. A working file or folder with one of these names is reported as an error when cAdtree scans it, on Mac and Linux too. Rename it in your CAD app or file manager, then save again.

Scan/capture starts at the active `working/.../` leaf. The enclosing project container, other cases, vault, and management records are not scanned as part of that leaf.

cAdtree checks the working folder for changes by itself: when you return to the browser tab or window, and after Apply or Bring back. It also re-reads the home and workspace lists when you return to those pages, so there are no Scan or Refresh buttons. A quiet **Checking files…** line shows while it runs; it never blocks what you do next (your own action stops it), keeps the previous list on screen until the new one is ready, and only reads files. To go quicker it reuses the stored fingerprint of a file whose size and modified time did not change; **Save version** always reads and fingerprints every file again.

In **Changes**, the **Save version** panel asks for one line: **What changed** (required). Open **More detail** to add **Why** and **What you noticed**; both are optional. Each changed file can also have its own **Note** (with its own **More detail**). There is no separate Description field. Versions saved earlier with a Description still show it under **Notes** in History, in Compare and in the files' history. **Save now** (after a Bring back or Copy that was not saved) fills **What changed** and, if you gave a reason, opens **More detail** with **Why** filled in.

cAdtree skips untracked system and temporary files when scanning a working folder: `.DS_Store`, `Thumbs.db`, `desktop.ini`, macOS `._name` companion files that sit beside `name`, and the helper files that apps create next to an open document (lock files such as `~$part.SLDPRT` or `.~lock.sheet.ods#`, and files ending in `.tmp`, `.bak`, `.dwl`, `.dwl2` or `.sv$`). The Changes view lists them as skipped and never saves them in a version, so a lock file never blocks saving. A file that is already part of a version is tracked normally, even with one of these names. If a regular file is open in another app and cAdtree cannot read it, saving waits: close it there, then try again.

## Work with cases

Select a saved version in History and choose **Create design case from this version**. For a managed project, enter a name and, if you like, a **Why** (optional, but it helps you remember what the case was for). cAdtree creates its working folder, `working/<case name>`, automatically, restores and verifies the full baseline, saves its portable binding, and activates the case. Creation adds no version.

Use the **Explorer** to select the case. Open that case's displayed folder in the app you use. Selecting a case never replaces another folder's files or changes which files are open.

The first changed capture uses the selected source version as its parent and receives the next project-wide version number. Each project's case selection and each case's draft summary, overall notes, and file notes are preserved during same-session project/workspace switching. If your browser allows tab storage, reloading keeps this text. Only Save version adds it to the project's history. Inspecting old versions and clicking graph ancestry labels are independent of the active case selector.

## Return to or copy historical files

There are four ways to use an earlier saved version. None of them rewrites history.

- **Bring back onto Main…** (the button names the active case). Select an earlier version of the active case in **History** and choose it. The dialog **Bring back V3 onto Main** lists every file that will change ("12 files will change"), grouped as brought back, replaced and removed, plus folders. Bringing back is all or nothing; to get a single file, use Get this version. Add a **Why (optional)**, close the files in the app you use and choose **Bring back**. cAdtree changes the working files and saves the result as a new version by itself; the message says, for example, **Saved as V6. To undo, bring back V5.** with a **Bring back V5** button that opens Bring back for V5. History shows **Brought back V3** (with your reason, if you gave one). Nothing is lost: the previous version stays in history. If the case has unsaved changes, the dialog shows **Save my changes first** and **Discard them** instead of the button; **Discard them** opens **Discard all** for that case (a copy of your edits is kept, see **Discard unsaved changes**) and then returns to Bring back. Renamed files cannot be brought back yet. When a single file differs only in A-Z capital letters (for example `Bracket.SLDPRT` and `BRACKET.SLDPRT` in the same folder, with the same tracking record or no tracking), cAdtree keeps the name on disk, restores the saved contents into it (or writes nothing when the contents match), and shows both spellings in the review. Renamed folders, other alphabets, ambiguous pairs, and separate tracking records stay blocked: the dialog says why and nothing changes. Use **Create design case** to open that version in its own folder.
- **Get this version.** In **History**, choose **Get this version** next to a file in a version's **Changed files** list, or next to the file you picked with the file picker. cAdtree checks your working folder first, then asks, for example, **Put Parts/bracket.SLDPRT from V3 into your working folder? It will show as an unsaved change.** If the version belongs to a different case from the one you are working on, the question names both: **Get V3 of Parts/bracket.SLDPRT from Lighter collar. It goes into Main's working folder as an unsaved change.** If the file has unsaved edits, it adds **Your current edits will be kept in Discarded/<date time>.** If only A-Z capital letters differ from the file on disk (same folder, unique match, and matching tracking record in the latest saved version when tracking is on), cAdtree keeps the name on disk and names both spellings in the review. After you confirm, the message says **V3 of Parts/bracket.SLDPRT is in your working folder. Save to keep it, or Discard to undo.** Nothing is saved by itself. Whenever a file is replaced, its previous bytes are kept in `Discarded/<date time>/` in the project folder. A missing folder on the way is created. It is not offered for a file that already matches the latest version of the case, and a file renamed since that version can't be put back yet (use Export a copy). When you save, the file keeps its identity as long as you did not change it after getting it.
- **Export a copy.** Select a version and choose **Export a copy**; there you choose a folder to save in, pick the complete project or just the files you want, and export them into a separate folder named `<Project> - <Case> - V3` (a clash gets `(2)`). Use it to look at, share, or recover files, including files deleted later. See **Export a copy of a saved version**.
- **Create design case.** Select a version and choose **Create design case from this version** to continue from it independently.

Export creates neither a case nor a version. An export of selected files may omit other files the documents depend on, and cAdtree does not change links inside your documents.

## Discard unsaved changes

On **Changes**, **Discard all…** (next to the count of changed files) puts every unsaved change of the case back to its latest saved version. To discard one file, open its **…** menu and choose **Discard**; folder changes listed under **Folder changes** have their own **Discard**, which discards the folder and everything inside it. A file you matched as a rename has no Discard of its own: use **Discard all**, or undo the match first. Other unsaved files are not touched.

The confirmation checks the folder again (every file is read) and lists what will happen: files put back to the saved version, files removed because they are not in it, deleted files brought back, and folders removed or brought back. When something you edited or added will be replaced or removed, it says **A copy of your edits will be kept in a folder like Discarded/2026-11-20 14.05 in the project folder.** (the exact name is in the message afterwards) (bringing back deleted files alone needs no copy). Close the files in the app you use and choose **Discard**. If the files changed after you opened the confirmation, nothing is changed and the dialog shows the new list: **Changes differ from what you saw; review again.**

Afterwards Changes is checked again and the message says, for example, **Discarded 3 changes. A copy is in Discarded/2026-11-20 14.05.** with **Copy folder path** (the home folder address is asked for if it is not known yet). The copy keeps the original folder layout and a `_DISCARDED cAdtree.txt` note that says what was discarded and how to put a file back: copy it into the case's working folder. A file whose copy would make the path too long is listed as **kept inside cAdtree only** (the note gives its path in the vault). cAdtree never deletes anything in `Discarded/`. A second discard in the same minute gets `(2)`; after nine, cAdtree asks you to wait a minute and try again.

Discard does not save a version. Disabled Discard buttons show why when you point at them. It is not offered for a hidden case, while an earlier Bring back, Copy or Discard on the case is unfinished. If only A-Z capital letters differ on a single file (same folder, unique match), Discard restores the saved contents into the name on disk (or writes nothing if the contents already match); after Discard all, Changes still lists both spellings with a notice that only the capitals differ and the contents match, plus how to clear it (rename back in your file manager, or in a project with rename tracking confirm the rename under **Renamed files** first if it is the same document - using **Match to a new file...** if its contents changed - and then save a version). If you rename a single file by hand with unchanged contents, Changes already suggests it under **Renamed files** so you can confirm it is the same file before saving. An interrupted discard shows **Put files back as they were**, which works like the one for an interrupted Bring back or Copy.

## Use more than one home

You can keep several cAdtree homes, for example one for work and one for your own projects, or one on an external drive. cAdtree remembers every home you start or open in this browser.

Choose **Switch home** beside **Create workspace**, or **See all my homes** on the welcome screen. **Your cAdtree homes** lists each home with its folder name, its saved address and its state:

- **Open now:** the home you are working in.
- **Ready:** choose **Open** to switch to it.
- **Needs access:** your browser wants your permission again, usually after it was closed. Choose **Allow access and open** and accept the browser's question.
- **Unavailable:** cAdtree cannot find the folder. It may have been moved, renamed or deleted, or its drive is not connected. Reconnect the drive and choose **Try again**. If you moved the folder, choose **Add existing home** and select it in its new place, then forget the old entry.
- **Cannot read:** the folder is there, but its home record is missing or damaged. cAdtree changes nothing. Restore the record, for example from a backup, then choose **Try again**.
- **Different home:** the folder now holds another home. To use that one, choose **Add existing home** and select the folder; it replaces this entry.

**Add existing home** adds a home you already have. **Start a new home** sets one up in an empty folder. Both first say what to do in the folder window; choose **Choose folder** to open it, or **Cancel** to go back to the list. Copy the folder's path there (on Windows, right-click the folder and choose **Copy as path**, or press Ctrl+Shift+C) and paste it if cAdtree asks for the address. Adding a folder that is already listed does not list it twice. A copy of a home is a different folder, so it is listed separately with its own address.

**Forget** only removes a home from this list. It never changes, moves or deletes anything in the folder, and you can add the home again at any time. You cannot forget the home you have open.

Switching homes saves no version and changes no files. Edits in your working folders stay where they are. Notes you have typed but not saved are kept for their own home while this tab stays open. Save before closing the tab.

## Reopen and reconnect

Reloading an open project returns to the same case and page when access is available. If your browser needs permission, choose **Continue with <project>** and allow access. If you dismiss or deny permission or cancel opening, you can try again with the same button. Your tab keeps its place. Leaving the project or forgetting the home stops automatic reopening. It also stops if cAdtree finds that the home, workspace, project or case is missing, has a different identity or is damaged and cannot open. On a fresh visit, choose **Continue with <project>** to open the last project. **Forget** removes the home and its shortcut from this browser. Existing projects can reopen without a home address. Until you give that address, cAdtree cannot check the full path length.

Draft text stays in this tab when browser storage is available. Reload cannot keep attached files or unsaved reference selections. Check the reminders and reattach files or repeat your changes before saving. Saving or choosing **Discard all** clears the draft. Discarding a file or folder removes notes for the files actually discarded, including files inside the folder. Your summary and overall notes stay, even after discarding the last file.

To browse workspaces, choose **Return to <home folder name>** (for example **Return to Cadtree**), or **Add existing home** and select the home once. **All homes** lists every remembered home (see **Use more than one home**). Return goes to the home you used last. cAdtree reads its on-disk workspace catalogue, projects, and all intact case locations. Renew browser permission when requested. The saved home address is reused only for the same selected directory entry. A copied home with the same portable ID needs its own address; an older unbound Windows setting is reused only when remembered access proves the original location. Otherwise the required address step appears, while the old preference text is retained. If it is missing, complete the required address step before connecting; cancelling leaves the on-disk home untouched. IndexedDB remembers handles, local addresses and last context; it is not the authoritative catalogue.

After clearing browser convenience data, select the home again. Do not locate each workspace, project, or case separately. Missing, moved, inaccessible, or invalidly mapped folders remain unavailable; cAdtree never recreates or rebinds them by name. Restore the recorded location or permission, then return to cAdtree (it re-reads the home and workspace by itself) or use **Reconnect workspace**. Usable history remains inspectable while writes are blocked.

## Bring existing workspaces such as cam 2 or autocad into Cadtree

1. Open the target cAdtree home and choose **Home options → Import existing workspace**, then **Choose workspace folder**.
2. Select the existing workspace folder once. Save/close CAD documents and avoid editing that workspace during copying.
3. cAdtree coordinates same-origin writers, validates the projects and stored historical content, copies the complete workspace tree to a fresh child folder, and rechecks both copies before publishing it.
4. Continue work only in the displayed **Cadtree/<new managed folder>/** location. Originals remain untouched. Workspace/project/case identities, historical record bytes, checksums, notes, relative project layouts, recovery folders, empty directories, and uncaptured working edits are preserved. No version is invented.

An already published workspace identity is not copied again. Open its managed location from My workspaces. Use Import existing workspace to bring other existing workspaces into the home.

An interrupted migration retains a registered incomplete destination. Retrying allocates a fresh folder and keeps the earlier attempt under that workspace's **Location details**. An ambiguous/corrupt publication or duplicate established identity must be inspected before another copy can be made. cAdtree does not delete, repair, or clean up user storage automatically.

## Incomplete or damaged operations

Cancellation, read failures, unstable source files, and failed writes leave identified incomplete destinations. They are not presented as ready projects/cases. Retry uses fresh storage and never deletes the old directory automatically. If final publication cannot be confirmed, reopen first before retrying.

An established case with a broken publication marker remains visible as damaged, keeps its identity/name reserved, and remains part of folder-isolation checks. Its historical records are not repaired or rewritten automatically. Settings explains integrity failures and interrupted attempts.

A version is finished only when its marker file in `vault/completed/` is written. If that file is missing but the version's own record is still whole, the version leaves History and cAdtree names it as incomplete, with its number and What changed line. Settings → Troubleshooting shows which file is missing. If you have that file in a backup, put it back before you save on that case again. If a later version or a design case was made from it, the message names them, and cAdtree keeps the whole project read-only: nothing can be saved, no design case created and no copy exported until the file is back. The `_RESTORE cAdtree.html` page in the project folder can still rebuild a saved version into an empty folder. Once a later save on the same case has taken its place, leave the file out: putting it back would leave two latest versions. If something was also made from it, cAdtree cannot lift that block yet.

### Troubleshooting: "A damaged copy of a file was set aside"

After a save, cAdtree can say **A damaged copy of a file was set aside in the saved versions folder. Nothing was lost.** It means that, while saving, cAdtree found a broken copy of one of your files in the project's `vault/objects/` folder (for example, left half-written by a crash or a full disk) and that no saved version or reference used that copy. cAdtree moved the broken copy to `vault/quarantine/` inside the project, wrote a fresh, checksum-verified copy from your working file, and finished the save.

Nothing was lost: your working files were not touched, and no saved version was changed. The new version is complete and verified. You do not need to do anything. cAdtree never deletes the set-aside copy. After you have confirmed that the new version is fine, you can delete the files in `vault/quarantine/` yourself, or keep them as evidence. If a damaged copy belongs to a saved version, cAdtree does not replace it: the save stops with an integrity error instead. If the notice appears again and again, check the disk that holds the project and your backups.

### Troubleshooting: damaged or missing saved files

**Settings → Troubleshooting → Verify all file contents** (or **Verify file contents** on one version in History) reads the stored files and compares their checksums. If a stored file is missing or damaged, cAdtree names the version, the file and its place in the project folder. It remembers this: the next time you open the project it reads those files again and shows the same warning until they are correct. It does not check the other stored files on open, so run a check when you want to know about damage that has not been found yet.

A version with a damaged file can't be exported or used to start a design case. **Bring back** or **Copy files** that needs the damaged file stops before it changes your working files, and cAdtree then asks you to put the files back as they were. You can still use **Get this version** for its other files, and you can keep saving. A save that needs a damaged stored file stops with an error.

cAdtree does not repair saved files. If you have an exact copy of the file (for example in a backup), put it in the project folder at the path shown, under that exact name, and verify again. cAdtree confirms it is the same file by its checksum.

## Path length limits

Windows, and the browser's folder access on top of it, cannot open very long paths. cAdtree keeps every folder and file it creates under **240 characters** of full path, counted from the drive (for example `C:\Cadtree\Client ABC\projects\Packaging Gripper\...`). It measures the longest path that could appear later in that location: its own deepest internal files, and your longest CAD file path when it is known.

- **Keep your cAdtree home short.** A home such as `C:\Cadtree` leaves the most room. On macOS or Linux something like `/Users/<you>/Cadtree` works the same way; the limit still applies because the same folders may be opened on Windows.
- **Name hints.** When you create a workspace, project or design case, the name field shows "{n} characters left" once fewer than 30 remain. If the name would go over, the message appears under the field and the create button is disabled. Names that get a counter, such as `Name (2)`, need four more characters; cAdtree checks again when you create.
- **Warnings.** From 200 characters the action still works, and the confirmation adds a note such as "This location uses 212 of 240 characters." Shorter names leave room for design cases and deeper folders.
- **If an action is blocked,** nothing is created. The message says how many characters over the limit you are, shows the deepest path it measured, and tells you which name to shorten. Either shorten that name, or move your cAdtree home closer to the drive. If you moved the home folder, update its address in **Home options > Edit home folder address**.
- **Home address prompt.** The browser cannot tell cAdtree where the home folder is, so cAdtree asks you to paste its full address. If the address is missing, the next time you create or bring in a workspace, create or import a project, or create a design case, cAdtree asks for it once ("Add your cAdtree home address"). Save continues what you were doing; Cancel stops it without creating anything. Workspaces that are not directly inside your cAdtree home cannot be measured, so they are not checked and do not ask.
- **Long home address during setup.** If the address you enter for a new home is long, setup shows a warning but you can still save it.
- **Bring back, Copy files, Discard and Get this version** check the full path of everything they would write or remove before they change anything. If one is longer than this computer can write, they stop, name it and say what to do. Saving still works; the **Save version** panel warns about new and changed files with such paths. Without a home address, cAdtree cannot check.
- **"Path too long" after a create or save.** If a folder or file still cannot be written because its real path is too long (for example a CAD file nested deeper than cAdtree could measure, or a home address that is out of date), cAdtree shows "Path too long: {full path} ({n} characters; this computer's limit is {max})". Shorten the folder or file names along that path, or move your cAdtree home closer to the drive. Nothing is silently changed; retry after shortening.

## Copy folder and file paths

Home setup uses the native folder picker followed by a required absolute address entry. Windows drive addresses, Windows UNC addresses and absolute POSIX addresses are supported. The entered root determines separators; platform detection does not rewrite it. Quotes around pasted addresses, spaces, Unicode and drive/filesystem roots are accepted. POSIX case, Unicode spelling and literal backslashes are preserved. Use the expanded absolute address: `~`, `$HOME`, `${HOME}` and `%USERPROFILE%` shorthand are not expanded. Once configured, managed workspaces, projects and cases use that home root automatically. Edit a moved or mistaken root under **My workspaces → Home options → Edit home folder address**. This is the canonical local setting for managed descendants.

This address never authorizes or redirects filesystem operations. The browser cannot verify the typed absolute root against its handle; check it describes the same home. The descendant mappings and actual file existence are validated before copying. The setting stays in this browser/device, associated with the home identity and selected folder handle, and never enters portable records. A migrated workspace never inherits its old external absolute path. External recovery locations without known roots never receive invented paths. Clearing browser convenience data also clears these settings. If preference storage fails, an entered address remains usable for this session with a warning; it must be entered again after reopening. If a copy unexpectedly has no configured address, the same required setup dialog appears and completes the pending copy after successful setup.

On **My workspaces**, **Copy home path** copies the full address of your cAdtree home folder. On **Changes**, **Copy working folder path** copies the active case's working folder (such as `working/main` after creating a project). Beside a file in Changes, the **…** menu (**File actions**) holds **Copy folder path**, which copies the full absolute path of its immediate containing folder, without the filename. For `Parts\Bracket.SLDPRT`, it copies the `Parts` folder; for a file directly in the case working folder, it copies that working folder. Use this in your platform's file manager to open the folder, then open the file manually. **Copy file path** in the same menu includes the filename instead.

Without a saved root, the **Set up folder-path copying** dialog offers **Cancel** or **Save and copy**. Saving completes the original request. Canceling leaves your workspace usable and copies nothing. **Folder path copied** appears only after clipboard success; denied/unavailable access offers a selectable plain path for manual copying with Ctrl+C on Windows/Linux or Command+C on macOS.

History's version details do not offer folder-path shortcuts: they would point at the current working copy, which can differ from (or no longer contain) the saved file. Use Changes for file-location shortcuts, or export the version for the exact saved files.

For exact historical bytes, export the version or selected files. Vault objects are never presented as editable CAD-file locations.

Shortcuts copy plain text only. They do not open a file manager, launch SolidWorks, switch cases, save versions, or change CAD files.

### Get and use a folder address

| Platform | Copy the selected folder's address | Open a copied folder path |
| --- | --- | --- |
| Windows | In File Explorer or the folder window, right-click the folder and choose Copy as path, or press Ctrl+Shift+C. | Paste into File Explorer's address bar and press Enter. |
| macOS | Select the folder in Finder and press Option+Command+C (Copy as Pathname). | In Finder press Shift+Command+G, paste, then Return. |
| Linux | Open the folder in your file manager and copy its location bar (usually Ctrl+L). | Paste into the file manager's location bar and press Enter. |

Choose the folder itself before copying its address. The browser cannot verify this text against the granted directory. If the OS moves a directory while retaining its handle, the browser cannot discover its new absolute address: update the home address explicitly. The address grants no access and never enters project metadata. cAdtree's **Explorer** remains its own navigation panel.

## Qualifications still needed

Automated Chrome tests exercise real browser filesystem handles in origin-private storage, actual IndexedDB persistence, reload/reconnection, cleared-convenience rediscovery, loaded-session offline scan/capture, dialog focus, and desktop/mobile layouts. The directory picker is replaced in those tests. Native OS picker/permission renewal, a full browser-process restart with local-disk handles, large-project performance, and real SolidWorks assembly/drawing reference resolution still require manual qualification. Cold offline app startup remains deferred. Begin with disposable self-contained files and keep real production folders out of development fixtures.

Byte-perfect storage and recovery do not prove SolidWorks reference correctness. Prepare a self-contained CAD source with the CAD application's own workflow where needed; this MVP does not discover or rewrite proprietary references.


### Compact project navigation

The project name appears above History, Changes, and Settings. The current case is shown as text (**Case: …**) beside the project name on History, Changes and Settings; the Explorer is the one place to switch cases and working folders (on narrow screens, open **Browse folders**). Selecting a saved version or highlighting graph ancestry only changes the history inspection; it does not switch working folders.

Drag the desktop sidebar’s right edge to resize it. You can also focus **Resize sidebar** with Tab and use Left/Right arrows, Home (minimum), or End (maximum). Width is remembered locally and bounded to leave room for the main content. The tree keeps its position and scrolls independently above the project navigation. Narrow screens retain **Browse folders**.

Settings is short. **Folder connections** lists a working folder only when a connection is missing or needs repair; otherwise it says that all folders are connected. **Troubleshooting** (closed by default) holds the working-folder location and **Reconnect workspace**, **Verify all file contents**, incomplete attempts, advanced record information and **Reset folder connections**. If an incomplete attempt or a damaged record exists, Settings shows a one-line hint that opens Troubleshooting. If cAdtree couldn't update the offline guide files after a change, Settings says so in plain words and tries again after your next save. When a connection is missing, an actionable message also appears in the project view. Errors, integrity warnings, incomplete operations, and progress remain visible when relevant.


### Home options

After connecting a home, **Home options** appears beside **Create workspace** and provides **Edit home folder address** and **Import existing workspace**. **Switch home** is the button next to it. It is absent from the welcome screen. Import-specific copy and original-file protections are explained inside the import flow. Switching homes moves no files and deletes no home. Each home retains its own address. There is no permanent management block beneath the workspace cards.

### File history

Use **File** beside the Current case indicator in History. **All files** keeps the existing complete project history. Click the box and pick a file, or type part of its path to narrow the list (case does not matter); use the arrow keys and Enter to choose, Escape to close the list, and the clear button (or **All files**) to return to the complete history. Every file is listed once, by its latest known name. Selecting it shows its addition, byte modifications, deletion, and reintroduction across Main and cases. Files deleted from the latest version remain in the list; the same filename in two directories is two files. Reverting to earlier bytes remains a separate modification.

Files tracked by component identity are followed across confirmed renames. A file saved before tracking is listed by its path, and its renames appear as deletion/addition; the page says so when you select it. If two entries would otherwise look the same (for example, a deleted file and a different file that later took its name), a short ID is added to tell them apart.

In file history, the existing case buttons filter the selected case's recorded ancestry. Click the selected button again or **Show all cases** to clear the filter. In All files, a case button selects that case's latest version, scrolls it into view and lightly marks only the versions saved on that case (not the earlier history it branched from); click it again to clear the mark. Nothing is faded. Both Graph and List show the newest version first. Neither filtering, file selection, nor version inspection changes the active case. Select a case in Explorer to change the working folder. File selection resets when you open a different project.

The graph follows actual parents and skips unchanged versions. Dashed **Unchanged** or **File not present** nodes preserve where cases started and are counted separately from change events. An unchanged parent opened through a deleted file's **View in parent version** shortcut is also context only. Version numbers remain project-wide, so gaps are expected. Case labels identify where the recorded version belongs; file-state labels may point to an earlier version when a case has not changed the file since then.

The details panel keeps the project summary, version number and case, and adds the selected file's status and any notes recorded for it at that version. Export and bring-back work from a complete saved project version. Deleted files must be taken from an earlier version, never from their deletion event. Missing, damaged, cyclic, or ambiguous parent records are labelled **History unavailable**, rather than inferred as deletion or unchanged content. Byte changes do not necessarily indicate geometry changes. No CAD parsing, new records, or storage changes are involved.

Development regression: `npm run test:ui -- tests/browser/file-history.spec.ts` runs the actual App against isolated browser-storage fixtures created by `tests/file-history-seed.ts` through the existing engine. The fixture covers ten Main versions with four pin events, an older fork, unchanged captures, a revert, deleted historical paths, and deletion/reintroduction, saved without component tracking so the picker lists paths. It is development-only and is not included in production. The existing `npm run dev:synthetic` preview also exposes File history with its multi-workspace samples; `tests/preview.tsx` remains an isolated component harness.

### Compare two saved versions

In History, inspect a saved version and choose **Compare** in its details. **To** starts with that inspected version. **From** starts with its recorded parent when that parent is available; otherwise choose a baseline. Each selector identifies the project version number, case and summary. Any two saved versions from this project can be compared, including nonadjacent versions and different cases. **Swap** reverses the direction. Selecting endpoints and closing the dialog leave the case, history selection, file filter, graph/list mode and recovery selection intact. Opening another project resets comparison state.

Results describe **From → To**. Added files exist only in To; deleted files exist only in From; modified files share a relative path but have different content hashes; unchanged files share a path and hash. Timestamps do not create changes. Changed files appear first, and unchanged files can be expanded. File paths remain distinct even when their basenames match. Byte differences remain grouped by path. Comparing a version with itself is valid and shows no differences.

If opened from File history, comparison initially focuses on that selected path. The scope is labelled explicitly; choose **Show all files** for the complete project or **Focus on selected file** to return. A path absent in both endpoints is explained. **Project folder changes** always covers the complete project, including empty folders, independently of file scope.

**Overall notes** shows the complete project notes for both endpoints in labelled From/To panels and remains available in file scope. It starts expanded and can be collapsed. Each file's From/To panels also show presence, saved size, and per-file notes recorded at that endpoint, labelled by version. Content hashes (SHA-256) and the component-identity notice (continuity across different paths or different components at the same path) are kept in a closed **Technical details** section inside the dialog. Missing overall or per-file notes are stated explicitly. These notes do not summarize intervening changes. Comparison reads saved manifests and hashes only; it does not scan working folders, verify all stored binary contents, analyze geometry, or assess CAD compatibility. Previously verified contents are labelled separately from verified metadata. Missing, damaged or ambiguous selected endpoints show an explicit unavailable result. Two healthy endpoints can still be compared when intervening ancestry is unavailable.

Comparison is read-only: it cannot apply, merge or bring back files. Close it to use the existing History controls if needed. Complete project versions, portable records and storage formats remain unchanged.

Development regression: `npm run test:ui -- tests/browser/comparison.spec.ts` loads the actual App using `tests/comparison-seed.ts`. The isolated browser-storage fixture contains an older five-file case and a twenty-file Main version, endpoint notes, equal basenames, deleted historical files and empty folders. The test fingerprints the managed home before and after comparison interactions. The fixture is development-only and is not included in production. `npm run dev:synthetic` also provides Compare in the existing populated preview.

### Copy files from a design case

Inspect a saved version of a design case in History and choose **Copy files from <case>…**. The files go into the active case (for example Main). Opening and closing the dialog does not switch the case or change history inspection. Ordinary **Compare** remains read-only and separate.

The dialog lists the files the case changed since it started from the shared version, all ticked; untick any you don't want. Files the case did not change, and files that already match, are not listed: Main's own newer files stay as they are. For a file changed in both the case and the active case, choose **Keep mine** or **Take theirs**; there is no default, and **Copy files** stays disabled until you choose for each. A file renamed in one case is shown greyed (**Renamed in one case; can't copy yet.**). Folders follow their files: a folder the case added is created unless you untick every file in it, and a folder the case removed is removed only if everything in it goes too. Byte hashes describe content, not geometry or CAD compatibility.

The dialog says what it compares with, for example **Compared with V7, from an earlier copy.** If you have copied from this case before, cAdtree counts that copy: choices you made then are not asked again, and a file you unticked or kept as yours is not offered again unless the case changes it again. To take such a file anyway, use **Get this version** on it. If you undid a copy with **Bring back**, that copy no longer counts. If everything in that version is already in your case, cAdtree says there is nothing new to copy.

For a single file whose leaf name differs only in A-Z capital letters (same folder, unique match, same tracking record or no tracking), Copy keeps the name on disk, copies the contents into it, and shows both spellings in the review. Renamed folders, other alphabets, ambiguous pairs, and separate tracking records stay blocked: the dialog says why, and you can untick them and copy the rest.

Add a **Why (optional)**, close the files in the app you use and choose **Copy files**. If a read-only connection needs write access, the button asks for permission; denied access stops without a change. If the case has unsaved changes, the dialog shows **Save my changes first** and **Discard them** (which keeps a copy, see **Discard unsaved changes**) instead of the button: cAdtree never discards your edits without asking or sweeps them in. Under the project writer lock, cAdtree checks the folder again, writes the files (verified saved files and a record of the previous files first) and then saves the result as a new version, for example **Copied 3 files from Lightweight bracket**. The message says **Saved as V7. To undo, bring back V6.** with a **Bring back V6** button. A changed baseline or plan is rejected and nothing is written.

The version keeps the normal parent and the next project-wide number. History shows one line, **Copied from V3 on <case>** (with your reason, if any), and draws a dashed line from the version to its source in the graph (the List view says "copied from V3"). The version's **Troubleshooting** section lists the copied files and choices. Copying does not delete or hide the case or claim a merge. Open the result in CAD to check references and rebuild; save again if you adjust anything.

If the files were written but the save failed, a notice says, for example, **Brought back V3, but it wasn't saved: <reason>. Your working files are fine.** Choose **Save now**: it opens the normal save on Changes with the summary and Why filled in, and that save records where the files came from (once). Another Bring back or Copy on the case waits until it is saved.

#### Interrupted Bring back or Copy

Cancellation, permission loss, source-object failure, working-write failure or an uncertain acknowledgement can leave an unfinished operation. cAdtree never reports a partial result as success. Reconnecting/reloading reads operation records from the vault independently of browser preferences. Another Bring back or Copy and ordinary saving are blocked until the operation is undone or its unavailable records are looked at manually. Do not retry by deleting operation folders. To keep working meanwhile, choose **Create design case** in the notice: it starts from the case's last saved version in its own folder and leaves the blocked case as it is. It is not offered when the records block every case.

Choose **Put files back as they were** (the same button for an interrupted Bring back, Copy, Discard or Get this version), save and close the files in the app you use and confirm. If the operation stopped before it changed any file, recovery changes nothing: your files stay as they are and the case is free again. Otherwise recovery checks every affected path. Already-restored before-states are accepted. Recognized applied bytes, and any file that is missing, are restored from verified saved files or kept copies. Folders the operation added are removed only if they are empty, and folders it removed come back.

A crash or closed tab can leave empty files behind. An empty file where the operation was adding one is removed, after a copy of it is kept, and the message says so. An empty file where a file was before is filled again only when the records show that an earlier **Put files back** found it missing and was writing it. Every other empty file is treated like any other unexpected file. The browser can also leave a swap file (`name.crswap`). cAdtree never removes one: nothing shows who wrote it, and it blocks nothing. The message names it, and a folder that holds one stays.

Unexpected later bytes, case/directory collisions and truncated/unknown files are not overwritten. Readable unexpected bytes are copied to fresh records storage while the live files remain untouched. The message lists the paths left as they are. To finish, move them out of the case's folder to a place you choose and choose **Put files back as they were** again: cAdtree then puts the earlier files back. Unrelated files and folders remain.

A crash can also leave the newest record of an operation empty. cAdtree then cannot tell how far the operation got, even if it finished, and says so. Saving stays blocked until you put the files back, which returns them to how they were before the operation. If something was saved or changed on the case after that record, or an empty record sits in the middle of the sequence, cAdtree treats the records as damaged and leaves the files as they are.

Its **Details** show `vault/applications/<branch-id>/<operation-id>/`, affected paths, before/applied hashes and where to find the previous files once staging finishes. Unexpected copies use the same action index under `unexpected/<recovery-id>/`. A damaged plan or event sequence needs a manual look at its records; there is no force-clear or automatic deletion of failed records. Restore readable valid records from an independent backup where necessary before attempting automated recovery. These records are kept even after recovery and saving.

#### Durability and limits

Each operation has an additive versioned, checksummed `plan.json` plus an exclusive append-only, checksum-linked `events/` sequence. The compact plan stores endpoint identities, choices, reason and affected-file metadata; it does not duplicate a complete project inventory or create another history database. Saved files are checked directly in `vault/objects/`. Files without a saved version are copied to `before/`. Older operations may also have `source/` copies. A persisted/read-back intent precedes each working change, and written bytes/deletions are verified afterwards. Before version publication, a capture event records its exact version ID, manifest hash, reviewed change signature and final file states. The existing verified completion record determines whether that link was consumed. A failed save keeps the files and the pending link (Save now); a retry of the same reviewed save reconciles an already published version instead of publishing another. No historical manifest or checksum rule is changed. Existing managed project adoption and workspace/home migration copy this records with the vault.

In **Settings > Project storage**, choose **Review copies** to see duplicate files from finished changes, their sizes and the total. Close other apps that could change the project. **Remove permanently** checks the copies and their saved versions again, then removes only verified duplicates. They do not go to the Recycle Bin. Review again if interrupted. Unsaved work without a matching saved version, unexpected files kept during recovery and the entire Discarded folder stay in place.

The write and the save use one project writer lock, bounded file streams, progress and cancellation. Same-origin Web Locks do not lock CAD applications, sync software or another browser. The operation is not multi-file atomic. Checks narrow external-writer races but cannot eliminate the interval between a read and a write/delete; retained before-state records are essential. A real backup remains necessary. Browser APIs cannot guarantee hardware-level durability during sudden power loss.

Existing destination folders remain and required parent folders are added; folder rows follow their files as described above. File/directory and case-insensitive path collisions block readiness; folder-to-file conversions requiring directory removal remain blocked. Shared ancestry and destination baseline validation stay conservative. Ordinary Compare can remain available for healthy endpoints even when application ancestry is unavailable. There is no geometry merge, CAD parser, automatic case closure or compatibility check.

Development checks use disposable origin-private browser storage with substituted directory pickers. `npm run test:ui -- tests/browser/application.spec.ts` runs the actual desktop/mobile Copy files flow (saved automatically), reload and an interrupted write; `tests/application-fixture.ts` changes only the named synthetic fixture. `npm run test:ui -- tests/browser/apply-preview.spec.ts` checks that opening and choosing in the dialog alone stays read-only. `npm test` includes focused failure injection, permission/cancellation/recovery, source record publication/retry and copy/migration coverage. Native Windows pickers/permissions, physical disk failures, real CAD applications and assemblies, other browsers and physical mobile devices still require qualification. `npm run dev:synthetic` exposes the current application in the labelled populated development preview; no seed controls enter production.

### Hide and unhide design cases

Use **History → Design cases** to hide a case you no longer need to see. The **Design cases** section starts closed; click it to open it. Main can't be hidden. Hiding is an organizational action, independent of applying selected changes; applying files never hides a case.

Choose **Hide case** and confirm. cAdtree checks the case's folder again (every file is read and hashed). If the case has unsaved changes, the confirmation tells you how many ("This case has 3 unsaved changes. They stay in its folder and show again when you unhide it."); confirm again to hide it anyway. If the files change between the warning and your confirmation, cAdtree asks you to review again. Files that can't be read, an unfinished Bring back or Copy, or one that isn't saved yet ("Finish saving first") stop the operation. No working files are saved, discarded or restored. If you hide the case you are working on, cAdtree switches you to Main. Session draft summaries, overall notes and per-file notes survive hide/unhide and switching cases and can be recovered on reload when tab storage is available.

A hidden case leaves the History graph and list and the Explorer. Its versions stay in History only where a shown case started from them or copied files from them, so no line starts from nowhere; they are shown faded. Turn on **Show hidden cases** to show hidden cases faded. It is one switch: History and the Explorer both have it, and turning it on or off in one changes the other. History's Design cases panel then lists hidden cases with **Unhide** and, if the case had unsaved changes when it was hidden, a badge such as "3 unsaved changes". In the Explorer a shown hidden case can be opened to look at; it opens read-only. Hidden versions keep their File history, Compare, notes and Copied from source record, and can still be sources for applying selected changes, creating a new case and export.

A hidden case is read-only. When you open one, a notice at the top says you can look but not change it. History, Compare, File history, Export a copy and creating a new case from one of its versions still work. Save version, Discard and Get this version are switched off with the reason, and Bring back and Copy files open their review but show the reason and can't be confirmed; it can't receive a new save or application. If you turn Show hidden cases off while a hidden case is open, it stays open until you choose another case. **Unhide** restores Active status with the same identity, history, baseline and folder; it does not switch cases or restore files, and the unsaved changes show again in Changes when you switch to the case. A missing connection still needs reconnection before work resumes. A child case stays independent when its parent is hidden, and hidden case names stay reserved. Hidden folders stay in all existing folder-isolation checks.

Lifecycle changes write only separate, versioned/checksummed records in `vault/case-lifecycle/<branch-id>.<sequence>.json` (a hidden case's record says `"archived"`, the value earlier releases of cAdtree used, and records `unsavedAtHide`). Original case records and their ready-marker hashes, versions, objects, notes, origins, application records and folder mappings are unchanged. Existing projects without lifecycle metadata default to Active. Present malformed, unreadable, unsupported or contradictory lifecycle records are shown as unavailable and block affected working writes, rather than being assumed Active. Unassignable lifecycle-folder damage blocks working writes project-wide. Inspect or restore valid retained metadata before retrying; cAdtree provides no force-clear, automatic repair or cleanup. Adoption and workspace/home migration retain these records.

The existing project writer lock serializes lifecycle changes with app writers. Each change is reloaded, validated, persisted exclusively and read back before success. Repeated requests for the same current outcome do not add another record; a stale request for a different outcome requires refresh. A failed acknowledgement can still be recognized through verified readback. Partial records remain explicit unavailable records. No hardware-level atomicity or protection against external CAD/sync writers is claimed. Hiding does not change OS permissions: external tools can still edit a folder, and normal checks apply when the case is unhidden. Older app builds do not enforce this lifecycle feature.

Development regression: `npm run test:ui -- tests/browser/case-lifecycle.spec.ts` exercises the actual App on desktop and mobile with disposable browser-storage fixtures. It checks hide/discovery, hidden history/Compare/source review, reload/unhide, unchanged project bytes outside lifecycle metadata, and desktop session draft preservation including per-file notes. Native Windows picker/permission behavior, real CAD operation and sudden physical-disk failures are separate qualification work.

### Compare a case with Main

The design cases panel lists each case with **Compare with Main** and **Hide case** (or, for a hidden case shown with **Show hidden cases**, **Unhide**). It has no separate activity or divergence section.

Choose **Compare with Main** to open the existing saved comparison with **From = Main's latest saved version** and **To = the case's latest saved version**, across all project files, so **Added**, **Modified** and **Deleted** describe what the case changed relative to Main. The dialog says so: **Shows how <case> differs from Main. If Main changed after <case> started, those changes show up here too.** (the line goes away if you change or swap the versions). Close it to return to the case information. This does not switch the case, scan folders, alter drafts, apply files, or write project records. Working edits are excluded. Existing comparison notes and metadata/content verification distinctions still apply.

If a case's or Main's current saved baseline cannot be established, **Compare with Main** is disabled; ordinary History → Compare keeps its endpoint-only rules for explicitly selected healthy saved versions.

## Renamed files

New projects track each saved document with a permanent component ID. A component is one tracked file, independent of file format; it is not a body, assembly occurrence or configuration. Continue naming and saving normally. An ordinary edit, including a property-only edit, keeps its ID; byte hashes still change. cAdtree does not distinguish geometry from property changes.

The **Renamed files** panel appears in **Changes** only when a rename may have happened, or when you have a pending decision. A missing file whose bytes match a new file is suggested as a possible rename, with that file already selected; multiple matches are labelled ambiguous and you choose explicitly. If a file was renamed and edited, open the **…** menu on the deleted file in **Changes**, choose **Match to a new file…**, and pick its new path if you know it is the same document. **Confirm rename** records the rename for the next successful version; **Cancel rename** removes it (a **New file** choice has **Cancel new-file choice**). Leaving paths unmatched records deletion/addition. Confirmation does not physically rename files or fix links inside your documents. A fresh scan and baseline check at capture rejects stale decisions.

**Save As** or duplication gives the new file a distinct ID when the original remains, even with identical bytes. If an unrelated document replaced a tracked file at its existing path, open the **…** menu on that file in **Changes**, choose **Treat as a new file**, and confirm. Its next successful version gets a new ID; the previous history remains available. This can save an identity-only version with unchanged bytes. Deletion never erases component history. A file reappearing after a saved deletion receives a new ID; linking a reappearance to an older deleted component is not offered in this release.

Use **History → File** and pick the file to follow a document across confirmed names and cases, including deleted/replaced components. It is listed once, by its latest name; a short ID is shown only to tell apart entries with the same name. Each historical version shows its original path and existing notes. Selecting a file never switches your case. Files without component records are listed by path instead. Export always uses the selected version's historical filenames: before a rename, caliper.SLDPRT; afterward, cliper.SLDPRT. An exported copy is not a registered case.

New projects are enrolled when they are created. A project from before component tracking is not upgraded and keeps being followed by file name (Changes says "Renames aren't tracked for this project."); there is no upgrade button. Creating a case from an older version without identity records establishes new identities at the next save. If enrollment was interrupted, **Changes** shows an error with **Retry component enrollment**, which completes it without reallocating its recorded IDs. Damaged or newer records are reported rather than replaced.

**Import existing project** recognizes complete managed cAdtree projects and preserves project/document IDs, saved history and uncaptured case edits. Select the complete project container, including its vault and working folders. Importing an ordinary CAD folder creates a new project and new document IDs. Complete workspace import and relocation preserve the portable metadata; browser convenience data is unnecessary for identity reconstruction. Duplicate locations discovered inside a connected workspace are listed with a plain explanation and are never combined: cAdtree opens none of them, so keep the one you want in the workspace folder and move the other copy out; the list updates when you come back to the browser tab or window. Disconnected copies elsewhere cannot be discovered automatically.

Selective application remains path-based. Actions involving one component at different endpoint paths, different components at the same path, or unavailable identity endpoints are blocked. Unaffected actions remain available. Safe source additions carry their source component IDs through the existing source record. There is no automatic filename translation or complete rename-aware integration planner.

Keep the complete project when copying or moving it. Do not remove or edit vault/components. Missing/damaged records blocks new component-aware captures and applications; saved paths and byte comparisons remain inspectable. Older builds do not enforce these rules and may create versions missing required identity records. Complete identity-metadata erasure cannot be distinguished from a genuinely legacy project. Writer locks coordinate only same-origin cAdtree sessions, not CAD programs, other computers or synchronization tools.

### Manual acceptance with disposable files

1. Create a test project, add caliper.SLDPRT to Main, and save a version.
2. Rename it to cliper.SLDPRT in Explorer or your application, return to cAdtree, choose the new path, and confirm the rename. Save another version.
3. Select the component in History. Verify both filenames and the rename event, then export each version into a separate folder and check its original filename.
4. Make a Save As copy while retaining the original. Save and verify two distinct component entries. Try an explicit same-path replacement and verify the older component remains selectable.
5. Close/reopen the project or import its complete container into a different disposable workspace; verify the IDs/history persist. Inspect CAD references/rebuilds separately in the native application.


## Project references and version context

Open a project and choose **References** to browse its supporting files. The page has one search box: leave **Search references** empty to see every saved file, or type to narrow the list. The current case is not shown on References.

Search matches a reference's name, its file name, its note, who saved it, and the file it applies to or other details of the version it was attached to (such as its summary or location). Each saved attachment version appears as a downloadable file with its save date, recorded name and the case/version/part associations that match the search. Whole-version sources are labelled **Whole version**. Confirmed renames retain their associations; a different component reusing the old filename does not inherit them.

Click a reference title to download its exact saved file. Browser download settings control the location; the original filename is suggested. Earlier versions and sources removed from current defaults remain available. An older imported source with no saved association appears as **Not attached to a saved version yet**. Besides adding new references (below), this page has no edit, version-addition, default-selection or removal actions.

To add a reference without saving a version, choose **Add reference…**, pick one or more files, add an optional note, and choose **Add**. Each file is copied and verified into the project (attributed to you when you are signed in) and applies to the whole project: it is included whenever you save a version from then on, and shows **Applies to the whole project** until then. Each file is published in one step, so a file is never added without being applied. If one file fails, the files already added stay, and the message names the file that failed and any not yet added; those stay in the panel for another try. Nothing is added if you choose **Cancel**, and the button is disabled when the project is read-only. To stop a reference applying to the whole project, choose **Stop applying to the whole project** on it and confirm: it stays in the list and in earlier versions, and versions you save afterwards no longer include it. To link a reference to one specific file, attach it when you save a version instead.

In **Changes**, check the working folder's list. In **Save version**, choose **+ Attach reference files** beside the notes option. Select one or more files, add an optional reference note for each, and choose **Whole version** or a specific part/file in **Applies to**. Files remain in the draft until you choose **Save version**. Removing a draft attachment leaves the original file untouched. Draft attachments and notes are kept when navigating between pages or cases during the session.

Save with the usual What changed line and notes. Each reference is copied and verified, attributed to you when you are signed in, then attached to that saved version and selected part. Existing explicit references carry forward with their notes; expand the attachment option, then **Manage references (N)** to adjust or remove those links for the new version. Existing project defaults remain carried forward. Confirm CAD renames using the existing identity controls; deleted or replaced part associations must be reviewed before saving. With unchanged design files, adding a reference can still create a version. Repeated saves with identical context are rejected.

If copying the references succeeds but a later version-save step fails, the saved files remain in the draft for retry, without another upload. They may appear as unattached files in References until the version succeeds. Earlier versions and their attachments are never rewritten.

Inspect a saved version in **History → Saved references** to see its references, filenames, saved dates and who saved each attachment, along with any location, explanation or part filename. Older attachments without a saved name show **Author not recorded**; the current viewer is never substituted. Click a reference title to download a verified copy of that exact saved version under its original filename. The attachment stays in the vault; browser download settings choose the destination (normally Downloads, or a save prompt when configured). A confirmed rename follows the component ID while older versions retain their historical filenames. Older versions without recorded references show **No references were saved with this version.** Today's project defaults are never backfilled. Retrospective annotation of saved versions is deferred.

All the records are on disk under the project vault, outside case working folders. Reconnect the complete project/home after clearing browser convenience data. Use cAdtree's complete project/workspace copy or adoption workflows to preserve all versions, associations and attachment objects. Copying only a case working folder does not copy project history or references. Reference attachments do not appear as CAD changes and never receive component IDs.

If import/save is cancelled or interrupted, incomplete metadata remains identifiable in **Settings → Troubleshooting** and does not become a published reference or saved context. Reopen to inspect the outcome before a fresh retry, especially after a lost browser acknowledgement. Missing, corrupt or unsupported records are reported; it is never regenerated silently. Exact retrieval, linked captures and complete copies verify required content and refuse damaged records. CAD inspection and recovery remain available wherever their own saved records are valid. Permanent deletion and garbage collection are outside this stage.

Manual walkthrough (disposable project, supported desktop browser):

1. Open a populated project or the synthetic preview. In References, leave search empty; inspect each file's saved date, name and version/part details, then click its title to download a copy.
2. Search by reference name, filename, note, the file it applies to, or version description. Confirm only matching references appear and clearing the search restores all of them. Check that the case has not changed.
3. In a project containing multiple attachment versions, download the older saved file and compare it with the original. Confirm removed defaults remain available through their historical associations and no editing/removal controls appear on References.
4. Confirm a CAD rename, capture and compare the component ID across versions, retaining old filenames. Make a case from the older version and verify its explicit links carry forward without changing the older version.
5. Reopen after clearing browser convenience data. Copy/import/adopt the complete project or workspace and check IDs, exact versions, old context and retrieved hashes in the copy. Export an older CAD version and check its original filenames.
6. On disposable copies only, remove/corrupt an attachment or context sidecar, revoke permission, and interrupt an import/capture. Verify clear errors, no dangling committed context, unchanged version count on pre-completion rejection, usable independent CAD recovery, and a fresh retry after restoring records.
7. Export a copy of a saved CAD version. Check that with **Include references** ticked the output has a `References` folder with the attachments, and that with it unticked the output contains only version design files and its summary (which says reference attachments are not included).

## Export a copy of a saved version

Select the saved version in **History**, then choose **Export a copy**. The dialog identifies that version's recorded project, case and project-wide version number, even when another case is active. All exported bytes come from the saved version, so newer working edits are excluded.

**Include references** is ticked by default. It copies the reference attachments that apply to that saved version (those saved with the project and those linked to the exported files) into a `References` folder inside the copy, under their original file names (a clash gets `(2)`; if the version already has a `References` entry, the folder is named `References (2)`). Only attachments whose saved content verifies are copied; any that cannot be are left out and listed as `Not included` in the summary and in the dialog, and the rest of the export still completes. Untick it to export the design files only; the summary then says that reference attachments are not included.

- **Complete project** preserves the version's filenames, relative directories and empty directories inside a new folder such as `Actuator - Alternative - V3`.
- **Selected files** lists only files present in that version. It preserves their relative paths and filenames by default and clearly marks the output as partial. Other files the documents depend on are not added automatically.
- **Add case and version to filenames** is an explicit selected-files option for standalone review. For example, `Parts/Pin.SLDPRT` becomes `Parts/Pin_Alternative_V3.SLDPRT`. Extensions are retained. If other documents link to a renamed file, those links may need fixing; cAdtree does not change links inside your documents.

Use **Choose folder…** to pick where the copy is saved (the dialog shows the folder's name), then check the proposed child folder. The file list and the summary text are behind **Show details**; open it to review every output filename before exporting. An existing label receives a proposed numbered alternative, such as `Actuator - Alternative - V3 (2)`, for confirmation. Project/case labels and optional labelled filenames are sanitized for portability; a resulting filename collision blocks export until the selection or naming option is corrected. Original internal filenames are never silently changed in a complete export. A saved path that cannot be represented portably is rejected explicitly.

Each output includes a readable `_CADTREE_REVIEW.txt` summary (or the proposed numbered summary name if that name already belongs to a saved file). It identifies the saved version/date/notes, original-to-exported paths, available component IDs, file sizes and SHA-256 content hashes. Configured machine addresses, directory handles and destination absolute paths are not added to the summary. Saved notes remain user-authored content.

Success appears only after the exported files, summary and directory structure have been read back and verified. The dialog then stays open and says **Copy ready and checked** with the folder name and file counts; choose **Close** to return to History. A failed/cancelled attempt is identified in the dialog and retained with an incomplete marker where writing is possible. Do not distribute that incomplete folder; a retry proposes a fresh child and leaves the old attempt untouched. If failure happens before child creation, no export folder is created.

Exports are ordinary review copies. They do not create versions or cases, change the active case, alter working files, rewrite CAD references or change component metadata. No files are sent automatically.

## If cAdtree is unavailable: the offline guide

Your files stay yours. If the internet is down, the hosted app is gone, or cAdtree no longer exists, you can still find and recover everything with a file browser and a text editor. cAdtree writes plain-text files, and one web page, for that:

- **`_README cAdtree.txt`** in the home folder: what cAdtree is, how the folders are laid out, how to recover the latest files or any older version by hand, how to check a file with `certutil -hashfile <file> SHA256` (Windows) or `shasum -a 256 <file>` (Mac), and a description of the on-disk records.
- **`_INDEX cAdtree.txt`** in the home folder: your workspaces and projects, with their folders and the path to each project's Map.
- **`_MAP cAdtree.txt`** in each project folder: the project's design cases, Main included (with their working folders and whether they are active or hidden), every version (number, date, summary, parent), references, any interrupted attempts, and a short "how to recover" section, so a project folder copied on its own still explains itself.
- **`<version ID>.txt`** in the project's `vault/revisions/` folder, next to that version's `.manifest.json`: one version in full, with every folder and file, its size, SHA-256 and the object file to copy.
- **`_RESTORE cAdtree.html`** in each project folder, next to the Map: double-click it to open it in Chrome or Edge (no internet or install needed). It rebuilds a whole version into an empty folder, or saves single files from `vault/objects` under their original names, and checks every checksum. It is a guide only: it reads the vault and never changes it. If it ever disagrees with the vault, the vault is correct.

The newest files are ordinary folders (`working/main`, `working/<case>`). Older versions live in `vault/objects` under hash names; the restore page rebuilds them for you, and the version listing tells you which object is which file if you prefer to do it by hand (on Windows, turn on File name extensions first, so the renamed copy does not end in `.bin`). Rebuild the whole folder tree of a version, not single files, because assemblies and drawings find their parts by name and relative path.

cAdtree refreshes these files after a version is saved, a design case is created, hidden or unhidden, a project is created, imported or adopted, and a workspace is created or brought in. It also writes the home files when a writable home is opened. Opening or browsing a project never writes to it, so an older project gets its Map after its next save or other change. A read-only project or home, or a duplicated project, is not written. If a guide file can't be written, **Settings** says "The offline guide couldn’t be updated" with the reason, and cAdtree tries again after your next save; the notice goes away once the guide is updated. Each file shows when it was generated. If a guide file ever disagrees with the records in the vault, the vault is correct. Never edit anything in the vault by hand. You can delete the guide files at any time; cAdtree writes them again after the next change, and never reads them back.

## Real-device checklist: macOS and Linux

Run separately on a real Mac and a real Linux desktop with current Chrome or Edge over HTTPS/localhost. Use disposable folders and record OS, browser version, CAD/file types and results. Windows-host simulations of POSIX addresses do not establish native compatibility.

1. Create an empty Cadtree folder in Finder/the file manager, select it in **Start my cAdtree home**, copy its absolute address using the platform instructions above and complete the required step. Repeat opening an existing home. Cancel and deny a picker once; confirm the guidance is clear and the folder is unchanged.
2. Create a workspace and project. Add a small CAD/document set with nested folders, spaces, mixed case and Unicode names. Close the files, scan and capture. Confirm no absolute address enters portable metadata and collision protections still reject conflicting names.
3. Create a design case from that version. Check the actual case folder, independent bytes and inherited component IDs. Save a case edit and verify Main is unchanged.
4. Rename a file externally, confirm its association in Changes, capture and reopen. Verify one component history across old/new names. Confirm the UI does not rename files or repair CAD references itself.
5. Export old and new versions into fresh folders. Check historical filenames, bytes and counts.
6. Fully quit/reopen the browser, reconnect the same home and renew permissions. Revoke permission and retry: writes must remain blocked until explicit reconnection. Open a second physical copy with the same home/project IDs; it must request its own address. After moving the original, update its address explicitly.
7. Use **Copy folder path** in Changes (the file's **…** menu) and in **Settings → Troubleshooting** (the working folder). Paste into Finder's Go to Folder / the Linux location bar and check the exact containing directory opens. Test a file directly in a case folder and a nested file. **Copy file path** must additionally include the filename. Test manual copy when clipboard permission is denied.

The automated Chrome tests (`npm run test:ui`) run against origin-private browser storage with the folder picker replaced. They do not qualify native pickers, permissions, disk behaviour or CAD references on any platform: macOS, Linux and Windows still need this manual check.

## Keep a second copy

Saved versions live in your cAdtree home folder, on the same disk as your working files. A failed or lost disk would take both, and cAdtree does not copy them anywhere by itself. To keep a second copy, close cAdtree and copy the whole home folder to another drive with Finder or Explorer. Repeat it when you have new work.

## Optional Google Drive backup (whole home)

When Google Drive backup is enabled in your build, signed-in users can back up a whole cAdtree home (saved versions only) to their own Google Drive and restore it into a new empty folder:

- **Your computer remains the primary copy.** Backups are manual and user-triggered. cAdtree does not run a cloud storage service, automatic sync, background uploads, client-side encryption, or team sharing.
- **Limited Drive access.** Choosing **Connect Google Drive** asks Google for permission only to the `cAdtree Backups` folder that cAdtree creates in your Drive. cAdtree cannot read or change any other files in your Google Drive.
- **Saved versions only.** A backup covers your home record, workspace records, and every ready project's saved versions, notes, reference documents, offline map, and offline restore page. It excludes working folders, discarded copies, staging/cache/quarantine folders, and temporary system files. The copies that Bring back, Copy files, Discard and Get this version keep for themselves are left out when they only repeat bytes already in a saved version; a copy of something never saved is included.
- **Partial backups.** A project with unsaved changes, and any workspace or project that is not ready, is left out and the rest is backed up. cAdtree lists each one with the reason, after the backup, in the list of backups and after a restore. An earlier backup of a left-out project stays on Google Drive unchanged, so it may be missing newer versions. Save a version and back up again to include it. If unsaved changes leave no project to back up, nothing is uploaded. The same happens when every project either has unsaved changes or cannot be backed up: cAdtree names both and asks you to save a version first. Damaged saved files in one project stop the backup while other projects could still be backed up.
- **Every project damaged.** If damage leaves no project that can be backed up, cAdtree changes nothing on Google Drive and asks first. It lists each project or workspace and the reason, and what it would still upload: the home's own record and guide files, the workspace records, and a list of what was left out. **Cancel** changes nothing. **Back up without projects** uploads those records only. This is not a usable backup of your projects, and the result and the list of backups say so. Project copies already on Google Drive stay as they are. A backup with no workspace in it either is listed, but it cannot be restored: there is nothing in it.
- **A backup that did not finish.** If a backup stops part way (no connection, a full Drive, cancelling, or closing the page), the list of backups and the restore message say the last backup did not finish. A restore then brings back the projects that are complete on Google Drive. A project that was only part way through an update comes back as it was before that update, and a new project that was not fully uploaded is left out. Run **Back up now** again to finish it. If two computers back up the same home at the same time, a run can end by saying the other one did not finish. Back up again. Do not run two backups of one home at once: cAdtree cannot lock Google Drive.
- **A folder that is behind Google Drive.** If Google Drive holds saved work that this folder does not have, for example newer versions or cases backed up from another computer, the backup stops and changes nothing on Google Drive. Back up from the folder that has the newer work. If that backup finished, you can also restore it into a new folder and continue there. To start a new backup from this folder instead, move the home's folder out of `cAdtree Backups` in Google Drive, then back up again. Nothing is deleted. A folder restored from a backup that did not finish can stop this way too, because the half-uploaded work is not in it. Removing a fully backed up project from your home does not stop later backups, and its copy stays on Google Drive.
- **A backup record cAdtree cannot read.** cAdtree keeps a small record on Google Drive of what the last backup left out. If it cannot read it, the list of backups says the backup may be partial. A new backup replaces the record only if it copies every project that Google Drive holds for this home, and says so. Otherwise the run stops and changes nothing. If the record changes during a backup and can no longer be read, cAdtree leaves it as it is and says the backup does not count as complete. To start a new backup instead, move the home's folder out of `cAdtree Backups` in Google Drive. Renaming it is not enough.
- **Checks and resume.** Files that already match your Google Drive backup by size and checksum are skipped. Large files stream in chunks directly from disk without loading the whole file into memory, and cAdtree stops cleanly rather than overwriting if an existing saved record on Drive disagrees. Keep the page open until a transfer finishes - reloading restarts the file currently in progress.
- **Signing out and going offline.** Your temporary Google Drive sign-in is kept only while the tab stays open. Signing out of cAdtree clears it immediately and stops any active upload without touching your local folders or existing Drive backups. Going offline stops cleanly with a retry option.
- **Restore.** Open **Restore home** (from **Google Drive backup**, **Switch home**, or the welcome screen), pick a new empty local folder, and enter its full folder address so cAdtree can check the Windows 240-character path limit first. cAdtree downloads through staging, verifies every stored file and saved version before opening, rebuilds each case's working folder from its latest saved version, and leaves partial attempts incomplete (choose a new empty folder to try again).
