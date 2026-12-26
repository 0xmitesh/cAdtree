// Opens every tutorial from the built app and photographs every action of every scene as a still picture,
// at desktop and phone widths, in light and dark browsers and with reduced motion.
// Checks that the target of each action and the window it is in are whole, the edge of the picture cuts no
// text, nothing scrolls sideways, the picture, its controls and the step buttons stay in one place and in
// view, and the page reports no error. It also lets the first step of each tutorial play on into the second.
// Run after npm run build: node tests/tutorial-check.cjs [first letters of a tutorial]   (needs Google Chrome)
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
const desktop = { width: 1366, height: 900 };
const phone = { width: 375, height: 812 };
const views = [
  { name: 'desktop', viewport: desktop },
  { name: 'phone', viewport: phone },
  { name: 'desktop-dark', viewport: desktop, colorScheme: 'dark' },
  { name: 'phone-dark', viewport: phone, colorScheme: 'dark' },
  { name: 'desktop-reduced-motion', viewport: desktop, reducedMotion: 'reduce' },
  { name: 'phone-reduced-motion', viewport: phone, reducedMotion: 'reduce' },
];

// Stricter than a normal server: the scenes must not need inline styles, fonts, blobs or other hosts.
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:";

const server = http.createServer((request, response) => {
  const file = path.join(dist, decodeURIComponent(new URL(request.url, 'http://x').pathname));
  const found = file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dist, 'index.html');
  response.writeHead(200, {
    'content-type': types[path.extname(found)] ?? 'application/octet-stream',
    'content-security-policy': policy,
  });
  fs.createReadStream(found).pipe(response);
});

/** Runs in the page: what is wrong with the picture on screen now. */
function problems() {
  const found = [];
  const dialog = document.querySelector('dialog');
  if (document.documentElement.scrollWidth > innerWidth || dialog.scrollWidth > dialog.clientWidth) found.push('scrolls sideways');
  const stage = dialog.querySelector('.sc-stage').getBoundingClientRect();
  const ring = dialog.querySelector('.sc-ring').getBoundingClientRect();
  if (ring.width < 12 || ring.height < 12) found.push('the target is not drawn');
  if (ring.left < stage.left - 1 || ring.top < stage.top - 1 || ring.right > stage.right + 1 || ring.bottom > stage.bottom + 1) found.push('the target is not fully in view');
  for (const element of dialog.querySelectorAll('.sc-os, .sc-dialog, .sc-menu')) {
    const box = element.getBoundingClientRect();
    if (box.width && (box.left < stage.left || box.top < stage.top || box.right > stage.right || box.bottom > stage.bottom)) found.push(`a drawn window runs out of the picture: "${element.textContent.slice(0, 40)}"`);
  }
  const body = dialog.querySelector('.tutorial-body').getBoundingClientRect();
  if (dialog.querySelector('.scene-controls').getBoundingClientRect().bottom > body.bottom + 1) found.push('the controls are not in view');
  // The camera moves in, but never so that the edge of the picture runs through a text.
  const veil = dialog.querySelector('.sc-stage .sc-dialog');
  const front = dialog.querySelector('.sc-stage .sc-os')?.getBoundingClientRect();
  const texts = document.createTreeWalker(dialog.querySelector('.sc-stage'), NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const element = texts.currentNode.parentElement;
    if (!texts.currentNode.textContent.trim() || !element.offsetParent || (veil && !veil.contains(element)) || element.closest('.sc-keys, .sc-clip')) continue;
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    let { left, right, top, bottom } = range.getBoundingClientRect();
    if (front && !element.closest('.sc-os') && left >= front.left && right <= front.right && top >= front.top && bottom <= front.bottom) continue;
    const page = element.closest('[data-scroll]')?.getBoundingClientRect();
    if (page) { top = Math.max(top, page.top); bottom = Math.min(bottom, page.bottom); }
    if (bottom - top < 3 || right <= stage.left + 1 || left >= stage.right - 1 || bottom <= stage.top + 1 || top >= stage.bottom - 1) continue;
    if (left < stage.left - 1 || right > stage.right + 1 || top < stage.top - 1 || bottom > stage.bottom + 1) found.push(`the edge of the picture cuts "${texts.currentNode.textContent}"`);
  }
  for (const element of dialog.querySelectorAll('.sc-stage *')) {
    if (!element.offsetParent || element.children.length || !element.textContent.trim()) continue;
    if (element.classList.contains('sc-clip') || element.closest('.sc-keys')) continue;
    const box = element.closest('.sc-dialog, .sc-panel, .sc-win') ?? dialog.querySelector('.sc-stage');
    if (element.getBoundingClientRect().right > box.getBoundingClientRect().right + 1) found.push(`text runs out of its box: "${element.textContent}"`);
  }
  return found;
}

/** Runs in the page: where the picture and the step buttons are. */
function places() {
  return ['dialog', '.sc-stage', '.scene-controls', '.tutorial-modal-actions'].map((name) => {
    const { top, height } = document.querySelector(name).getBoundingClientRect();
    return `${name} ${Math.round(top)}+${Math.round(height)}`;
  }).join(', ');
}

async function check(browser, base, view, wanted) {
  const { name, ...options } = view;
  const out = path.join(artifacts, name);
  fs.mkdirSync(out, { recursive: true });
  const page = await browser.newPage(options);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto(base);
  await page.getByRole('article', { name: tutorials[0], exact: true }).waitFor();
  await page.screenshot({ path: path.join(out, '0-learn-cards.png'), fullPage: true });
  // The home page in this browser (supported) and in one without folder access.
  assert.equal(await page.getByRole('note', { name: 'Browser support' }).count(), 0);
  await page.screenshot({ path: path.join(out, '0-home-supported.png') });
  const other = await browser.newPage(options);
  await other.addInitScript(() => { delete window.showDirectoryPicker; });
  await other.goto(base);
  await other.getByRole('note', { name: 'Browser support' }).waitFor();
  assert.equal(await other.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} unsupported home scrolls sideways`);
  await other.screenshot({ path: path.join(out, '0-home-unsupported.png') });
  await other.close();
  let pictures = 0;
  for (const [t, title] of tutorials.entries()) {
    if (wanted && !title.startsWith(wanted)) continue;
    await page.getByRole('article', { name: title, exact: true }).getByRole('button', { name: 'Start tutorial', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    const position = dialog.getByText(/^Step \d+ of \d+$/);
    await position.waitFor();
    if (!(await dialog.locator('.scene-player').count())) { await page.keyboard.press('Escape'); continue; }
    const total = Number((await position.innerText()).split(' ').pop());
    let first;
    for (let step = 1; step <= total; step++) {
      const now = await page.evaluate(places);
      first ??= now;
      assert.equal(now, first, `${name} ${title} step ${step}: the window moved`);
      const stage = dialog.locator('.sc-stage');
      const actions = dialog.locator('.scene-words li button');
      const count = await actions.count();
      if (step === 1 && !view.reducedMotion) {
        // The tutorial plays on by itself, like a video.
        await dialog.getByText(`Step 2 of ${total}`).waitFor({ timeout: 60_000 });
        assert.equal(await page.evaluate(places), first, `${name} ${title}: the window moved while playing`);
        await dialog.getByRole('button', { name: /^Step 1:/ }).click();
        await dialog.getByText(`Step 1 of ${total}`).waitFor();
      } else if (view.reducedMotion) {
        assert.equal(await dialog.locator('.sc-animate, .sc-playing').count(), 0, `${name} ${title} step ${step}: moves with reduced motion`);
      }
      for (let action = 1; action <= count; action++) {
        await actions.nth(action - 1).evaluate((button) => button.click());
        await page.waitForFunction((at) => document.querySelector('.sc-stage').dataset.action === at, String(action));
        await page.waitForFunction(() => !document.querySelector('.scene-player').getAnimations({ subtree: true }).length);
        const at = `${name} ${title} step ${step} action ${action}`;
        assert.deepEqual(await page.evaluate(problems), [], at);
        const file = path.join(out, `${t + 1}-step-${step}-${action}.png`);
        if (action === 1) await page.screenshot({ path: path.join(out, `${t + 1}-step-${step}-window.png`) });
        await stage.screenshot({ path: file });
        pictures++;
      }
      await dialog.getByRole('button', { name: step === total ? 'Finish' : 'Next step', exact: true }).click();
    }
    assert.equal(await dialog.count(), 0);
  }
  assert.deepEqual(errors, []);
  await page.close();
  return `${name}: ${pictures} actions, every target in view, no page errors, no sideways scrolling.`;
}

(async () => {
  // Checking one tutorial keeps the pictures of the others, so two checks can run side by side.
  if (!process.argv[2]) fs.rmSync(artifacts, { recursive: true, force: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const base = `http://127.0.0.1:${server.address().port}/`;
    const results = await Promise.allSettled(views.map((view) => check(browser, base, view, process.argv[2])));
    for (const result of results) console.log(result.status === 'fulfilled' ? result.value : result.reason.message);
    if (results.some((result) => result.status === 'rejected')) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; server.close(); });
