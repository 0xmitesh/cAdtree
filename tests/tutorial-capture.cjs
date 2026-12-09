// Regenerates every real-app tutorial screenshot through the current App, on disposable in-memory folders.
// Run after npm run build: node tests/tutorial-capture.cjs   (needs Google Chrome)
// OS pictures and concept diagrams in public/tutorials are drawn by hand and are not touched here.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { build } = require('esbuild');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const artifacts = path.join(root, 'artifacts', 'tutorial-capture');
const assets = path.join(root, 'public', 'tutorials');

const entry = `
import {createRoot} from 'react-dom/client';
import App from './src/App';
import {InMemoryFileSystemAdapter} from './src/engine/fs-adapter';
import {createHome,createHomeWorkspace} from './src/engine/home-service';
import {createWorkspace,createProject} from './src/engine/workspace-service';
import {captureRevision} from './src/engine/revision-service';
import {compareApplyRecoverSample} from './tests/compare-apply-recover-sample';
import {nativeDirectory} from './tests/native-fs';
import {createTestAuthController} from './tests/test-auth';

const sampleBytes = new TextEncoder().encode('SYNTHETIC TUTORIAL SAMPLE - NOT A VALID CAD DOCUMENT');
const files = ['Bracket.SLDPRT', 'BracketAssembly.SLDASM', 'Mount.SLDPRT'];
async function ordinaryFolder(name) {
  const folder = new InMemoryFileSystemAdapter(name);
  for (const file of files) await folder.writeFileBytes([file], sampleBytes);
  return folder;
}
async function start() {
  const scenario = location.hash.slice(1);
  let picked;
  if (scenario === 'first') {
    // A brand new home: nothing in it yet.
    picked = new InMemoryFileSystemAdapter('Cadtree');
  } else if (scenario === 'save' || scenario === 'import') {
    picked = new InMemoryFileSystemAdapter('Cadtree');
    await createHome(picked);
    const {workspace} = await createHomeWorkspace(picked, 'Tutorial Workspace');
    if (scenario === 'save') {
      const project = await createProject(workspace.root, 'Bracket Assembly');
      for (const file of files) await project.workingFolders['branch-main'].writeFileBytes([file], sampleBytes);
    }
  } else {
    const sample = await compareApplyRecoverSample();
    picked = sample.home;
    window.sample = sample;
  }
  const external = {
    workspace: async () => {
      const folder = new InMemoryFileSystemAdapter('Client A');
      await createWorkspace(folder, 'Client A');
      return folder;
    },
    project: () => ordinaryFolder('Bracket Assembly'),
  };
  // The stand-in folders cannot be stored by the browser, which real folder handles can. Skip that
  // write, so the pictures do not show a storage warning that a real user would not see.
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    try { return put.call(this, value, key); }
    catch (error) { if (error.name !== 'DataCloneError') throw error; return this.delete(key); }
  };
  window.nextPick = null;
  window.showDirectoryPicker = async () => {
    const kind = window.nextPick;
    window.nextPick = null;
    return nativeDirectory(kind ? await external[kind]() : picked);
  };
  createRoot(document.getElementById('root')).render(<App auth={createTestAuthController().adapter}/>);
}
start().catch((error) => { document.body.textContent = String(error.stack || error); });
`;

let count = 0;

(async () => {
  fs.mkdirSync(artifacts, { recursive: true });
  const bundle = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
  const cssDir = path.join(root, 'dist', 'assets');
  const css = fs.readFileSync(path.join(cssDir, fs.readdirSync(cssDir).find((n) => n.endsWith('.css'))), 'utf8');
  const html = path.join(artifacts, 'capture.html');
  fs.writeFileSync(html, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body><div id="root"></div><script>' + bundle.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script></body></html>');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];

  async function scenario(name, run) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
    await page.goto(pathToFileURL(html).href + '#' + name);
    // Capture-only: no container shadows, so cropped images have clean edges.
    await page.addStyleTag({ content: '.modal,.panel,.history-canvas,.revision-detail{box-shadow:none!important}' });

    const ui = {
      page,
      button: (label, scope = page) => scope.getByRole('button', { name: label, exact: true }),
      dialog: (label) => page.getByRole('dialog', { name: label }),
      nav: (label) => page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: label, exact: true }),
      async idle({ keepMessage = false } = {}) {
        await page.waitForFunction(() => document.querySelector('main')?.getAttribute('aria-busy') !== 'true');
        await page.waitForTimeout(150);
        if (keepMessage) return;
        const dismiss = page.getByRole('button', { name: 'Dismiss message', exact: true });
        while (await dismiss.count()) await dismiss.first().click();
      },
      async mark(locator) {
        await page.keyboard.press('Shift');
        await locator.evaluate((node) => { node.dataset.captureMark = ''; node.style.outline = '3px solid #087f80'; node.style.outlineOffset = '2px'; });
      },
      /** Screenshot of one element, or of the box that holds several, with a small margin. */
      async shot(file, ...locators) {
        // Smaller top margins where the usual one would catch the bottom of the content above.
        const top = file.endsWith('step-6-get-version') ? 0
          : /(start-with-cadtree\/step-5|bring-existing-work\/step-6)-main-folder-path$/.test(file) ? 6 : 8;
        await page.mouse.move(0, 0);
        // Start from the top of the page so a heading is never cut off; scroll only for what is further down.
        await page.evaluate(() => window.scrollTo(0, 0));
        const first = await locators[0].boundingBox();
        if (first.y + first.height > page.viewportSize().height) await locators[0].evaluate((node) => node.scrollIntoView({ block: 'start' }));
        const boxes = [];
        for (const locator of locators) boxes.push(await locator.boundingBox());
        // The margin never reaches into the navigation beside the page.
        const main = await page.locator('main').boundingBox();
        const left = Math.min(...boxes.map((b) => b.x));
        const x = Math.max(0, left - 8, main && left >= main.x ? main.x : 0);
        const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - top);
        const right = Math.max(...boxes.map((b) => b.x + b.width)) + 8;
        const bottom = Math.max(...boxes.map((b) => b.y + b.height)) + 8;
        const size = page.viewportSize();
        await page.screenshot({ path: path.join(assets, file + '.png'), clip: { x, y, width: Math.min(right, size.width) - x, height: Math.min(bottom, size.height) - y } });
        count++;
        console.log(file);
        await page.evaluate(() => document.querySelectorAll('[data-capture-mark]').forEach((node) => { node.style.outline = ''; node.style.outlineOffset = ''; delete node.dataset.captureMark; }));
      },
      async openHome(label = 'Open my cAdtree home') {
        await ui.button(label).click();
        await ui.button('Choose folder').click();
        await page.getByRole('textbox', { name: 'cAdtree home folder address' }).fill('C:\\Users\\you\\Documents\\Cadtree');
        await ui.button('Complete setup').click();
        await ui.idle();
      },
      async openProject() {
        await ui.openHome();
        await ui.button('Open workspace').click(); await ui.idle();
        await ui.button('Open project').click(); await ui.idle();
      },
      /** Cases are switched in the Explorer. */
      async switchCase(name) {
        await page.locator('[role="treeitem"][data-branch-id]:visible', { hasText: name }).first().click();
        await ui.idle();
      },
      version: (label) => page.getByRole('button', { name: new RegExp('^' + label + ':') }).first(),
      /** The message shown after a project is created or imported, with Copy Main folder path. */
      async mainFolderMessage(file) {
        const copy = ui.button('Copy Main folder path');
        await copy.waitFor();
        await ui.mark(copy);
        // This button sits inside a line of text: draw its ring inwards so it does not cross the line above.
        await copy.evaluate((node) => { node.style.outlineWidth = '2px'; node.style.outlineOffset = '-2px'; node.style.paddingInline = '7px'; });
        const message = page.locator('.app-status-feedback-inner');
        await ui.shot(file, message);
        await page.getByRole('button', { name: 'Dismiss message', exact: true }).first().click();
      },
      /** The page heading with Copy working folder path, on the Changes page. */
      async workingFolderButton(file) {
        const copy = ui.button('Copy working folder path');
        await ui.mark(copy);
        await ui.shot(file, page.locator('.project-context-header'), page.locator('.changes-page:visible').first());
      },
    };
    try {
      await run(ui);
    } catch (error) {
      await page.screenshot({ path: path.join(artifacts, name + '-failure.png'), fullPage: true });
      console.error(await page.locator('body').innerText());
      throw error;
    } finally {
      await page.close();
    }
  }

  try {
    // Tutorial 1: a first home, workspace, project and Main folder path.
    await scenario('first', async (ui) => {
      const { page } = ui;
      const start = ui.button('Start my cAdtree home');
      await ui.mark(start);
      await ui.shot('start-with-cadtree/step-2-start-home', page.locator('main .panel, main section').filter({ has: start }).last());
      await start.click();
      await ui.button('Choose folder').click();
      const setup = ui.dialog('Complete home setup');
      await setup.getByRole('textbox', { name: 'cAdtree home folder address' }).fill('C:\\Users\\you\\Documents\\Cadtree');
      await ui.mark(ui.button('Complete setup', setup));
      await ui.shot('start-with-cadtree/step-2-complete-home-setup', setup);
      await ui.button('Complete setup', setup).click(); await ui.idle();
      const createWorkspace = page.getByRole('button', { name: 'Create workspace' }).first();
      await ui.mark(createWorkspace);
      await page.setViewportSize({ width: 1100, height: 440 });
      await ui.shot('start-with-cadtree/step-3-my-workspaces', page.locator('main'));
      await page.setViewportSize({ width: 1100, height: 1000 });
      await createWorkspace.click();
      const workspace = ui.dialog('Create workspace');
      await workspace.getByRole('textbox').first().fill('My Workspace');
      await ui.shot('start-with-cadtree/step-3-create-workspace-dialog', workspace);
      await ui.button('Create workspace', workspace).click(); await ui.idle();
      if (await ui.button('Open workspace').count()) { await ui.button('Open workspace').click(); await ui.idle(); }
      const createProject = page.getByRole('button', { name: 'Create project' }).first();
      await ui.mark(createProject);
      await page.setViewportSize({ width: 1100, height: 520 });
      await ui.shot('start-with-cadtree/step-4-workspace-projects', page.locator('main'));
      await page.setViewportSize({ width: 1100, height: 1000 });
      await createProject.click();
      const project = ui.dialog('Create project');
      await project.getByRole('textbox').first().fill('My Project');
      await ui.shot('start-with-cadtree/step-4-create-project-dialog', project);
      await ui.button('Create project', project).click(); await ui.idle({ keepMessage: true });
      await ui.mainFolderMessage('start-with-cadtree/step-5-main-folder-path');
    });

    // Tutorial 2: the first version and its references.
    await scenario('save', async (ui) => {
      const { page } = ui;
      await ui.openProject();
      await ui.nav('Changes').click(); await ui.idle();
      await page.waitForSelector('[data-scanned-at]');
      await ui.workingFolderButton('save-first-revision/step-2-main-folder-path');
      await page.getByLabel(/^File actions.*Bracket\.SLDPRT/).click();
      await ui.mark(page.getByRole('button', { name: /Copy folder path.*Bracket\.SLDPRT/ }));
      await ui.shot('save-first-revision/step-2-copy-folder-path', page.locator('.changes-files:visible'), page.getByRole('button', { name: /Copy folder path.*Bracket\.SLDPRT/ }));
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.activeElement?.blur());
      await ui.shot('save-first-revision/step-4-added-files', page.locator('.project-context-header'), page.locator('.changes-page:visible').first());
      const summary = page.getByRole('textbox', { name: /What changed/ });
      await summary.fill('Finalize bracket mounting flange');
      await page.getByText('More detail', { exact: true }).first().click();
      await page.getByRole('textbox', { name: /: Why$/ }).fill('Stress review asked for a stiffer flange.');
      const form = page.locator('form').filter({ has: summary });
      await ui.shot('save-first-revision/step-5-summary', form);
      await page.locator('.changes-files:visible').getByRole('button', { name: /note/i }).first().click();
      const note = page.getByRole('textbox', { name: /: Note$/ }).last();
      await note.fill('Flange thickness 4 mm to 5 mm.');
      await page.setViewportSize({ width: 1100, height: 1600 });
      await ui.shot('save-first-revision/step-5-file-note', page.locator('.changes-files:visible'), form);
      await page.setViewportSize({ width: 1100, height: 1000 });
      const save = page.getByRole('button', { name: 'Save version' }).last();
      await ui.mark(save);
      await ui.shot('save-first-revision/step-6-save', form);
      await save.click(); await ui.idle();
      await ui.nav('History').click(); await ui.idle();
      await ui.version('V1').click();
      await ui.shot('save-first-revision/step-6-history', page.locator('.history-layout:visible').first());
      await ui.nav('References').click(); await ui.idle();
      const add = page.getByRole('button', { name: /Add reference/ }).first();
      await ui.mark(add);
      await ui.shot('save-first-revision/step-7-references', page.locator('main > *').last());
    });

    // Tutorial 3: bringing existing work in.
    await scenario('import', async (ui) => {
      const { page } = ui;
      await ui.openHome();
      await page.getByText('Home options', { exact: true }).click();
      const importWorkspace = page.getByRole('button', { name: /Import existing workspace/ }).first();
      await ui.mark(importWorkspace);
      await page.setViewportSize({ width: 1100, height: 440 });
      await ui.shot('bring-existing-work/step-2-import-action', page.locator('main'));
      await page.setViewportSize({ width: 1100, height: 1000 });
      await importWorkspace.click();
      const dialog = ui.dialog('Import existing workspace');
      await ui.mark(dialog.getByRole('button', { name: 'Choose workspace folder' }));
      await ui.shot('bring-existing-work/step-2-import-dialog', dialog);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await ui.button('Open workspace').click(); await ui.idle();
      const importProject = page.getByRole('button', { name: /Import existing project/ }).first();
      await ui.mark(importProject);
      await page.setViewportSize({ width: 1100, height: 520 });
      await ui.shot('bring-existing-work/step-4-import-action', page.locator('main'));
      await page.setViewportSize({ width: 1100, height: 1000 });
      await importProject.click();
      const project = ui.dialog('Import existing project');
      await ui.mark(project.getByRole('button', { name: 'Choose project folder' }));
      await ui.shot('bring-existing-work/step-4-import-dialog', project);
      await page.evaluate(() => { window.nextPick = 'project'; });
      await project.getByRole('button', { name: 'Choose project folder' }).click(); await ui.idle({ keepMessage: true });
      await ui.mainFolderMessage('bring-existing-work/step-6-main-folder-path');
      await ui.nav('Changes').click(); await ui.idle();
      await page.waitForSelector('[data-scanned-at]');
      await ui.shot('bring-existing-work/step-6-managed-main', page.locator('.project-context-header'), page.locator('.changes-page:visible').first());
    });

    // Tutorials 4 and 5: design cases, compare, copy, bring back, get a file, export.
    await scenario('cases', async (ui) => {
      const { page } = ui;
      await ui.openProject();
      await ui.nav('History').click(); await ui.idle();
      await page.setViewportSize({ width: 1280, height: 1000 });
      await ui.version('V3').click();
      await ui.shot('explore-design-alternatives/step-2-choose-revision', page.locator('.history-canvas:visible').first());
      const create = page.getByRole('button', { name: 'Create design case from this version' });
      await ui.mark(create);
      await ui.shot('explore-design-alternatives/step-2-create-action', page.locator('.revision-detail:visible').first());
      await create.click();
      const dialog = ui.dialog('Create design case');
      await dialog.getByRole('textbox', { name: 'Case name' }).fill('Stiffer mount');
      await dialog.getByRole('textbox', { name: /^Why/ }).fill('Try a stiffer mount without changing Main.');
      await ui.shot('explore-design-alternatives/step-3-create-dialog', dialog);
      await dialog.getByRole('button', { name: 'Cancel' }).click();

      await ui.switchCase('Lightweight bracket');
      await ui.nav('Changes').click(); await ui.idle();
      await page.setViewportSize({ width: 1100, height: 1000 });
      await ui.shot('explore-design-alternatives/step-5-case-active', page.locator('.project-context-header'), page.locator('.changes-page .page-heading:visible').first());
      await ui.workingFolderButton('explore-design-alternatives/step-4-case-folder-path');
      await page.setViewportSize({ width: 1280, height: 1000 });
      await ui.switchCase('Main');
      await ui.shot('explore-design-alternatives/step-5-main-active', page.locator('.project-context-header'), page.locator('.changes-page .page-heading:visible').first());
      await ui.shot('explore-design-alternatives/step-5-explorer', page.locator('.desktop-workspace-tree'));
      await ui.nav('History').click(); await ui.idle();
      await ui.shot('explore-design-alternatives/step-6-saved-histories', page.locator('.history-canvas:visible').first());
      await page.getByText('Design cases', { exact: true }).first().click();
      const cases = page.locator('section.design-cases:visible').first();
      await ui.shot('explore-design-alternatives/step-6-design-cases', cases);

      // Compare.
      await ui.version('V6').click();
      await page.getByText('Design cases', { exact: true }).first().click();
      const compare = page.locator('.revision-detail:visible').getByRole('button', { name: 'Compare', exact: true });
      await ui.mark(compare);
      await ui.shot('compare-apply-recover/step-2-compare-action', page.locator('.page-heading:visible').first(), page.locator('.history-layout:visible').first());
      await compare.click();
      const comparison = ui.dialog(/Compare/);
      const from = comparison.getByRole('combobox', { name: /From/ });
      const to = comparison.getByRole('combobox', { name: /To/ });
      const optionFor = async (select, label) => select.evaluate((node, text) => [...node.options].find((o) => o.textContent.includes(text)).value, label);
      await from.selectOption(await optionFor(from, 'V6'));
      await to.selectOption(await optionFor(to, 'V5'));
      await ui.shot('compare-apply-recover/step-2-compare-dialog', comparison);
      await comparison.getByRole('button', { name: /Close/ }).last().click();

      // Copy files from a design case.
      await ui.version('V5').click();
      const copyFiles = page.getByRole('button', { name: /^Copy files from/ });
      await ui.mark(copyFiles);
      await ui.shot('compare-apply-recover/step-4-copy-action', page.locator('.revision-detail:visible').first());
      await copyFiles.click();
      const copyDialog = page.getByRole('dialog');
      await copyDialog.getByRole('button', { name: 'Copy files' }).waitFor();
      await ui.shot('compare-apply-recover/step-4-copy-dialog', copyDialog);
      await copyDialog.getByRole('button', { name: 'Copy files' }).click(); await ui.idle();
      await ui.version('V7').click();
      await ui.shot('compare-apply-recover/step-4-copy-saved', page.locator('.history-layout:visible').first());

      // Bring back.
      await ui.version('V6').click();
      const bringBack = page.getByRole('button', { name: /^Bring back onto/ });
      await ui.mark(bringBack);
      await ui.shot('compare-apply-recover/step-5-bring-back-action', page.locator('.revision-detail:visible').first());
      await bringBack.click();
      const back = page.getByRole('dialog');
      await back.getByRole('button', { name: 'Bring back', exact: true }).waitFor();
      await ui.shot('compare-apply-recover/step-5-bring-back-dialog', back);
      await back.getByRole('button', { name: 'Cancel' }).click();

      // One file's history, Get this version, Discard.
      const picker = page.getByRole('combobox', { name: /^File/ }).or(page.getByLabel('File', { exact: true })).first();
      await picker.click();
      await page.getByRole('option', { name: /Bracket\.SLDPRT/ }).click();
      await ui.version('V1').click();
      const get = page.getByRole('button', { name: 'Get this version' }).first();
      await ui.mark(get);
      await page.setViewportSize({ width: 1280, height: 1700 });
      await page.locator('.history-layout:visible').first().evaluate((layout) => layout.querySelectorAll('*').forEach((node) => { node.scrollTop = 0; }));
      await ui.shot('compare-apply-recover/step-6-get-version', page.locator('.history-layout:visible').first());
      await page.setViewportSize({ width: 1280, height: 1000 });
      await get.click();
      const getDialog = ui.dialog('Get this version');
      await getDialog.getByRole('button', { name: 'Get this version' }).click(); await ui.idle();
      await ui.nav('Changes').click(); await ui.idle();
      await page.waitForSelector('[data-scanned-at]');
      const discard = page.getByRole('button', { name: 'Discard all…' });
      await discard.waitFor();
      await ui.mark(discard);
      await ui.shot('compare-apply-recover/step-6-discard', page.locator('.project-context-header'), page.locator('.changes-page:visible').first());

      // Export a copy.
      await ui.nav('History').click(); await ui.idle();
      await ui.version('V3').click();
      await page.getByRole('button', { name: 'Export a copy' }).first().click();
      const exportDialog = page.getByRole('dialog');
      await ui.shot('compare-apply-recover/step-7-export', exportDialog);
    });

    assert.deepEqual(errors, []);
    console.log(`Captured ${count} tutorial screenshots; no page errors.`);
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
