import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PLACEHOLDER_SITE_URL, SITE_PAGES, faqJsonLd, fillPage, iconSvg, llmsFullTxt, llmsTxt, robotsTxt, sitemapXml,
} from './site-plugin';

const root = path.resolve(import.meta.dirname, '..');
const read = (slug: string) => fs.readFileSync(path.join(root, 'site', slug, 'index.html'), 'utf8');

test('every public page exists, fills completely and has one h1', () => {
  for (const page of SITE_PAGES) {
    const html = fillPage(read(page.slug), page);
    assert.doesNotMatch(html, /<!-- site:|__SITE_URL__|data-icon=/, page.slug);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1, page.slug);
    assert.match(html, new RegExp(`<link rel="canonical" href="${PLACEHOLDER_SITE_URL}/${page.slug}/" />`));
    assert.match(html, /aria-current="page"/, page.slug);
    assert.doesNotMatch(html, /<script(?![^>]*application\/ld\+json)/, `${page.slug} must load no JavaScript`);
    for (const json of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(json[1]);
  }
});

test('titles and descriptions fit search results and are unique', () => {
  for (const page of SITE_PAGES) {
    assert.ok(page.title.length <= 65, `${page.slug} title is ${page.title.length} characters`);
    assert.ok(page.description.length <= 160, `${page.slug} description is ${page.description.length} characters`);
  }
  assert.equal(new Set(SITE_PAGES.map((page) => page.title)).size, SITE_PAGES.length);
  assert.equal(new Set(SITE_PAGES.map((page) => page.description)).size, SITE_PAGES.length);
});

test('FAQ structured data matches the questions on the page', () => {
  const html = read('faq');
  const questions = [...html.matchAll(/<summary>([\s\S]*?)<\/summary>/g)].length;
  const data = JSON.parse(faqJsonLd(html).replace(/^<script[^>]*>|<\/script>$/g, ''));
  assert.equal(data['@type'], 'FAQPage');
  assert.equal(data.mainEntity.length, questions);
  assert.ok(questions >= 10);
});

test('sitemap, robots and llms.txt list the app and every page', () => {
  const sitemap = sitemapXml();
  assert.match(sitemap, new RegExp(`<loc>${PLACEHOLDER_SITE_URL}/</loc>`));
  for (const page of SITE_PAGES) {
    assert.match(sitemap, new RegExp(`<loc>${PLACEHOLDER_SITE_URL}/${page.slug}/</loc>`));
    assert.match(llmsTxt(), new RegExp(`\\(${PLACEHOLDER_SITE_URL}/${page.slug}/\\)`));
  }
  assert.match(robotsTxt(), /Sitemap: https:\/\/cadtree\.example\/sitemap\.xml/);
  assert.doesNotMatch(llmsFullTxt(root), /__SITE_URL__/);
});

test('the site address comes from CADTREE_SITE_URL', () => {
  const before = process.env.CADTREE_SITE_URL;
  process.env.CADTREE_SITE_URL = 'https://cadtree.test/';
  try {
    assert.match(sitemapXml(), /<loc>https:\/\/cadtree\.test\/faq\/<\/loc>/);
  } finally {
    if (before === undefined) delete process.env.CADTREE_SITE_URL;
    else process.env.CADTREE_SITE_URL = before;
  }
});

test('icons come from the app\'s icon set and unknown names fail the build', () => {
  assert.match(iconSvg('House'), /^<svg[^>]*lucide/);
  assert.throws(() => iconSvg('NoSuchIcon'), /unknown lucide icon/);
});
