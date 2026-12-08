// Opens every tutorial from the built app and screenshots every pane at desktop and phone widths.
// Checks images load, nothing scrolls sideways and the viewer controls work.
// Run after npm run build: node tests/tutorial-check.cjs   (needs Google Chrome)
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const artifacts = path.join(root, 'artifacts', 'tutorial-panes');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const tutorials = [
  'Start with cAdtree',
  'Save your first version',
  'Bring existing work into cAdtree',
  'Explore design alternatives',
  'Compare, copy and bring back',
];
const views = [
  { name: 'desktop', viewport: { width: 1366, height: 900 }, colorScheme: 'light' },
  { name: 'phone', viewport: { width: 390, height: 844 }, colorScheme: 'light' },
  { name: 'desktop-dark', viewport: { width: 1366, height: 900 }, colorScheme: 'dark' },
  { name: 'phone-dark', viewport: { width: 390, height: 844 }, colorScheme: 'dark' },
];

const server = http.createServer((request, response) => {
  const file = path.join(dist, decodeURIComponent(new URL(request.url, 'http://x').pathname));
  const found = file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dist, 'index.html');
  response.writeHead(200, { 'content-type': types[path.extname(found)] ?? 'application/octet-stream' });
  fs.createReadStream(found).pipe(response);
});

(async () => {
  fs.rmSync(artifacts, { recursive: true, force: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const view of views) {
      const out = path.join(artifacts, view.name);
      fs.mkdirSync(out, { recursive: true });
      const page = await browser.newPage({ viewport: view.viewport, colorScheme: view.colorScheme });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.getByRole('article', { name: tutorials[0], exact: true }).waitFor();
      await page.screenshot({ path: path.join(out, '0-learn-cards.png'), fullPage: true });
      // The home page in this browser (supported) and in one without folder access.
      assert.equal(await page.getByRole('note', { name: 'Browser support' }).count(), 0);
      await page.screenshot({ path: path.join(out, '0-home-supported.png') });
      const other = await browser.newPage({ viewport: view.viewport, colorScheme: view.colorScheme });
      await other.addInitScript(() => { delete window.showDirectoryPicker; });
      await other.goto(`http://127.0.0.1:${server.address().port}/`);
      await other.getByRole('note', { name: 'Browser support' }).waitFor();
      assert.equal(await other.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${view.name} unsupported home scrolls sideways`);
      await other.screenshot({ path: path.join(out, '0-home-unsupported.png') });
      await other.close();
      let panes = 0;
      for (const [t, title] of tutorials.entries()) {
        await page.getByRole('article', { name: title, exact: true }).getByRole('button', { name: 'Start tutorial', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: title, exact: true });
        // The window as a reader first sees it.
        await page.screenshot({ path: path.join(out, `${t + 1}-opened.png`) });
        for (let step = 1; ; step++) {
          const total = Number((await dialog.getByText(/^Step \d+ of \d+$/).innerText()).split(' ').pop());
          for (let visual = 1; ; visual++) {
            if (await dialog.getByRole('img').count()) {
              await page.waitForFunction(() => { const i = document.querySelector('dialog img'); return i?.complete && i.naturalWidth > 0; });
            }
            assert.equal(await page.evaluate(() => { const d = document.querySelector('dialog'); return document.documentElement.scrollWidth > innerWidth || d.scrollWidth > d.clientWidth; }), false, `${view.name} ${title} step ${step}: scrolls sideways`);
            // A tall window shows the whole pane in one picture.
            await page.setViewportSize({ width: view.viewport.width, height: 2600 });
            await dialog.screenshot({ path: path.join(out, `${t + 1}-step-${step}-${visual}.png`) });
            await page.setViewportSize(view.viewport);
            panes++;
            const next = dialog.getByRole('button', { name: 'Next visual', exact: true });
            if (!(await next.count()) || (await next.isDisabled())) break;
            await next.click();
          }
          if (step === total) break;
          await dialog.getByRole('button', { name: 'Next', exact: true }).click();
        }
        await dialog.getByRole('button', { name: 'Finish', exact: true }).click();
        assert.equal(await dialog.count(), 0);
      }
      assert.deepEqual(errors, []);
      console.log(`${view.name}: ${panes} panes, no page errors, no sideways scrolling.`);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; server.close(); });
