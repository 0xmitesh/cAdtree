/*
 * Public website pages (SEO pages and /for-agents) built next to the app.
 *
 * The pages are plain HTML files in `site/<slug>/index.html`. They load no app code and
 * no JavaScript, so search engines and AI crawlers read them as they are. Their only
 * stylesheet, `site/site.css`, imports the app's own `src/index.css`, so they share the
 * app's colours, fonts, buttons, cards and dark navigation rail.
 *
 * This plugin:
 * - adds every page as an extra build input and moves it to `dist/<slug>/index.html`;
 * - fills the shared parts in each page (head tags, rail, footer, icons, site address);
 * - writes sitemap.xml, robots.txt, llms.txt and llms-full.txt;
 * - serves all of that from the dev server at the same addresses.
 *
 * The site address comes from CADTREE_SITE_URL at build time (for example
 * `CADTREE_SITE_URL=https://cadtree.app npm run build`). Without it, the clearly fake
 * placeholder below is used, so canonical links never point at a real stranger's domain.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as lucide from "lucide-react";
import type { Plugin, ViteDevServer } from "vite";

/** Placeholder until the live domain is known. `.example` is reserved and never resolves. */
export const PLACEHOLDER_SITE_URL = "https://cadtree.example";
const SOURCE_URL = "https://github.com/0xmitesh/cAdtree";
const SITE_DIR = "site";

export function siteUrl(): string {
  const value = (process.env.CADTREE_SITE_URL ?? "").trim().replace(/\/+$/, "");
  return value || PLACEHOLDER_SITE_URL;
}

export interface SitePage {
  /** Folder under `site/` and the public path `/<slug>/`. */
  slug: string;
  /** Label in the rail and footer. */
  nav: string;
  /** lucide-react icon name, the same icon set the app uses. */
  icon: string;
  group: "main" | "use-cases" | "more";
  title: string;
  description: string;
}

export const SITE_PAGES: SitePage[] = [
  {
    slug: "about",
    nav: "Overview",
    icon: "House",
    group: "main",
    title: "Version history for CAD files, kept on your computer | cAdtree",
    description:
      "cAdtree saves versions of your CAD project folders, lets you try alternatives in design cases, and records why. Free, local-first, runs in your browser.",
  },
  {
    slug: "features",
    nav: "Features",
    icon: "LayoutGrid",
    group: "main",
    title: "Features: versions, design cases and recovery | cAdtree",
    description:
      "What cAdtree does today: versions with a What changed note, design cases, Copy files, Bring back, compare, file history, references, export and offline restore.",
  },
  {
    slug: "how-it-works",
    nav: "How it works",
    icon: "Workflow",
    group: "main",
    title: "How cAdtree works | Local version history for CAD",
    description:
      "How cAdtree works: one home folder on your computer holds workspaces, projects, design cases and versions. Your CAD app keeps saving to ordinary folders.",
  },
  {
    slug: "solidworks-version-control",
    nav: "SolidWorks",
    icon: "Box",
    group: "use-cases",
    title: "SolidWorks version control without PDM | cAdtree",
    description:
      "Keep a version history of SolidWorks parts, assemblies and drawings without a PDM server. Save versions, try design cases and bring back older files.",
  },
  {
    slug: "pdm-alternative",
    nav: "PDM alternative",
    icon: "FolderTree",
    group: "use-cases",
    title: "A lightweight PDM alternative for small teams | cAdtree",
    description:
      "A lightweight alternative to enterprise PDM for solo engineers, students, freelancers and small teams: version history for CAD folders, no server, no install.",
  },
  {
    slug: "file-version-history",
    nav: "Any files",
    icon: "Files",
    group: "use-cases",
    title: "Version history for any files in a folder | cAdtree",
    description:
      "Version history for any files you save to a folder: design, art, research or spreadsheets. Save versions, note why you changed them and bring any back.",
  },
  {
    slug: "local-first",
    nav: "Local-first",
    icon: "HardDrive",
    group: "more",
    title: "Local-first: your files stay on your computer | cAdtree",
    description:
      "cAdtree runs in your browser and works on a folder you choose. Your files are never uploaded. Sign-in and Google Drive backup are optional.",
  },
  {
    slug: "faq",
    nav: "FAQ",
    icon: "CircleHelp",
    group: "more",
    title: "cAdtree FAQ: browsers, CAD files, storage and backups",
    description:
      "Answers about cAdtree: supported browsers, CAD files, where files are stored, what it costs, sign-in, backups, and what it does not do.",
  },
  {
    slug: "for-agents",
    nav: "For agents",
    icon: "Bot",
    group: "more",
    title: "cAdtree for AI agents: facts, terms and on-disk format",
    description:
      "Facts about cAdtree for AI agents and LLMs: what it is, what it does and doesn't do, how its data is stored on disk, key terms and links.",
  },
];

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Renders a lucide-react icon to static SVG, exactly as the app draws it. */
export function iconSvg(name: string, size = 18): string {
  const icon = (lucide as unknown as Record<string, lucide.LucideIcon | undefined>)[name];
  if (!icon || (typeof icon !== "object" && typeof icon !== "function"))
    throw new Error(`site: unknown lucide icon "${name}"`);
  return renderToStaticMarkup(createElement(icon, { size, "aria-hidden": true }));
}

const WORDMARK_SVG = `<svg width="29" height="31" viewBox="0 0 29 31" fill="none" aria-hidden="true"><path d="M8 25V7M8 18C8 12 21 18 21 7" stroke="currentColor" stroke-width="2"></path><circle cx="8" cy="25" r="3" fill="currentColor"></circle><circle cx="8" cy="6" r="3" fill="currentColor"></circle><circle cx="21" cy="6" r="3" fill="currentColor"></circle></svg>`;

const pageUrl = (page: SitePage | null) => `${siteUrl()}/${page ? `${page.slug}/` : ""}`;

function headTags(page: SitePage): string {
  const url = pageUrl(page);
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const crumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "cAdtree", item: `${siteUrl()}/` },
      { "@type": "ListItem", position: 2, name: page.nav, item: url },
    ],
  };
  return [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta name="robots" content="index, follow" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="cAdtree" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<link rel="alternate" type="text/plain" href="${siteUrl()}/llms.txt" title="llms.txt" />`,
    `<script type="application/ld+json">${JSON.stringify(crumbs)}</script>`,
  ].join("\n    ");
}

function railLink(page: SitePage, current: SitePage | null): string {
  const here = current?.slug === page.slug ? ' aria-current="page"' : "";
  return `<a href="/${page.slug}/" title="${escapeHtml(page.nav)}"${here}>${iconSvg(page.icon)}<span>${escapeHtml(page.nav)}</span></a>`;
}

function rail(current: SitePage | null): string {
  const group = (name: SitePage["group"]) =>
    SITE_PAGES.filter((page) => page.group === name).map((page) => railLink(page, current)).join("\n        ");
  return `<aside class="navigation-rail site-rail">
      <a class="wordmark" href="/about/" aria-label="cAdtree overview">${WORDMARK_SVG}<span>cAdtree<span class="wordmark-dot">.</span></span></a>
      <p class="rail-caption">CREATE. ADAPT. DEFINE.</p>
      <nav aria-label="Site navigation" class="rail-navigation">
        ${group("main")}
        <p class="rail-section-label">USE CASES</p>
        ${group("use-cases")}
        <p class="rail-section-label">MORE</p>
        ${group("more")}
      </nav>
      <div class="site-rail-bottom">
        <a class="button primary" href="/" title="Open cAdtree"><span>Open cAdtree</span>${iconSvg("ArrowRight", 15)}</a>
      </div>
    </aside>`;
}

function footer(): string {
  const links = (name: SitePage["group"]) =>
    SITE_PAGES.filter((page) => page.group === name)
      .map((page) => `<li><a href="/${page.slug}/">${escapeHtml(page.nav)}</a></li>`)
      .join("");
  return `<footer class="welcome-footer site-footer">
        <div class="site-footer-inner">
          <div class="site-footer-brand">
            <p class="site-footer-name">cAdtree<span class="wordmark-dot">.</span></p>
            <p>Free, local-first version history for CAD and design files. Your files stay on your computer.</p>
          </div>
          <nav aria-label="Product"><h3>Product</h3><ul>${links("main")}<li><a href="/">Open cAdtree</a></li></ul></nav>
          <nav aria-label="Use cases"><h3>Use cases</h3><ul>${links("use-cases")}</ul></nav>
          <nav aria-label="More"><h3>More</h3><ul>${links("more")}<li><a href="${SOURCE_URL}">Source code</a></li><li><a href="/llms.txt">llms.txt</a></li></ul></nav>
        </div>
        <p class="site-footer-legal">cAdtree™ is open source under the GNU AGPL-3.0. It is an early build with no stable release yet.</p>
      </footer>`;
}

function pageForFile(root: string, file: string): SitePage | null | undefined {
  const relative = path.relative(root, file).split(path.sep).join("/");
  if (relative === "index.html") return null;
  return SITE_PAGES.find((page) => relative === `${SITE_DIR}/${page.slug}/index.html`);
}

const stripTags = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** FAQPage structured data built from the page's own questions, so the two always match. */
export function faqJsonLd(html: string): string {
  const entries = [...html.matchAll(/<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<div>([\s\S]*?)<\/div>\s*<\/details>/g)].map(
    ([, question, answer]) => ({
      "@type": "Question",
      name: stripTags(question),
      acceptedAnswer: { "@type": "Answer", text: stripTags(answer) },
    }),
  );
  if (entries.length === 0) throw new Error("site: the FAQ page has no questions");
  const data = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: entries };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

/** Fills the shared parts of a page. The app's own index.html only gets the site address. */
export function fillPage(html: string, page: SitePage | null | undefined): string {
  let out = html;
  if (page !== undefined && page !== null) {
    out = out
      .replace("<!-- site:head -->", headTags(page))
      .replace("<!-- site:rail -->", rail(page))
      .replace("<!-- site:footer -->", footer());
    if (out.includes("<!-- site:faq-jsonld -->")) out = out.replace("<!-- site:faq-jsonld -->", faqJsonLd(out));
  }
  out = out.replace(/<i data-icon="([A-Za-z0-9]+)"(?: data-size="(\d+)")?><\/i>/g, (_m, name: string, size?: string) =>
    iconSvg(name, size ? Number(size) : 18),
  );
  return out.replace(/__SITE_URL__/g, siteUrl());
}

export function sitemapXml(): string {
  const urls = [pageUrl(null), ...SITE_PAGES.map((page) => pageUrl(page))];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${url}</loc></url>`).join("\n")}
</urlset>
`;
}

export function robotsTxt(): string {
  return `# cAdtree public pages. Everything may be crawled, including by AI crawlers.
User-agent: *
Allow: /

Sitemap: ${siteUrl()}/sitemap.xml
`;
}

/** llms.txt (https://llmstxt.org): a short Markdown index for language models. */
export function llmsTxt(): string {
  const line = (page: SitePage) => `- [${page.nav}](${pageUrl(page)}): ${page.description}`;
  const group = (name: SitePage["group"]) => SITE_PAGES.filter((page) => page.group === name).map(line).join("\n");
  return `# cAdtree

> cAdtree is a free, open-source (AGPL-3.0), local-first web app that keeps a version history for project folders on your own computer, mainly for CAD and design files. It runs in desktop Chrome or Edge, works on a folder you choose and never uploads your files. It is an early build with no stable release yet.

Start with the page written for agents: ${pageUrl(SITE_PAGES.find((page) => page.slug === "for-agents") ?? null)}
The full text of that page and the FAQ, in one file: ${siteUrl()}/llms-full.txt

## Product
${group("main")}

## Use cases
${group("use-cases")}

## More
${group("more")}
- [Open the app](${siteUrl()}/): the cAdtree web app itself.
- [Source code](${SOURCE_URL}): README, user guide and code (AGPL-3.0).
`;
}

export function llmsFullTxt(root: string): string {
  return fs.readFileSync(path.join(root, SITE_DIR, "llms-full.txt"), "utf8").replace(/__SITE_URL__/g, siteUrl());
}

/** The generated text files, by public path. */
function textFiles(root: string): Record<string, { type: string; body: () => string }> {
  return {
    "/sitemap.xml": { type: "application/xml", body: sitemapXml },
    "/robots.txt": { type: "text/plain", body: robotsTxt },
    "/llms.txt": { type: "text/plain", body: llmsTxt },
    "/llms-full.txt": { type: "text/plain", body: () => llmsFullTxt(root) },
  };
}

export function sitePages(): Plugin {
  let root = process.cwd();
  return {
    name: "cadtree-site-pages",
    config(_config, { command }) {
      if (command !== "build") return;
      const base = _config.root ? path.resolve(_config.root) : process.cwd();
      const input: Record<string, string> = { index: path.resolve(base, "index.html") };
      for (const page of SITE_PAGES) input[`site-${page.slug}`] = path.resolve(base, SITE_DIR, page.slug, "index.html");
      return { build: { rolldownOptions: { input } } };
    },
    configResolved(config) {
      root = config.root;
    },
    transformIndexHtml: {
      order: "pre",
      handler(html, context) {
        return fillPage(html, pageForFile(root, context.filename));
      },
    },
    configureServer(server: ViteDevServer) {
      const files = textFiles(root);
      server.middlewares.use((request, response, next) => {
        const [pathname, query] = (request.url ?? "").split("?");
        const text = files[pathname];
        if (text) {
          response.setHeader("Content-Type", `${text.type}; charset=utf-8`);
          response.end(text.body());
          return;
        }
        const page = SITE_PAGES.find((entry) => pathname === `/${entry.slug}` || pathname === `/${entry.slug}/`);
        if (page) request.url = `/${SITE_DIR}/${page.slug}/index.html${query ? `?${query}` : ""}`;
        next();
      });
    },
    generateBundle() {
      for (const [publicPath, text] of Object.entries(textFiles(root)))
        this.emitFile({ type: "asset", fileName: publicPath.slice(1), source: text.body() });
    },
    writeBundle(options) {
      // Pages are built at dist/site/<slug>/index.html; serve them at dist/<slug>/index.html.
      const outDir = options.dir ?? path.resolve(root, "dist");
      for (const page of SITE_PAGES) {
        const from = path.join(outDir, SITE_DIR, page.slug, "index.html");
        const to = path.join(outDir, page.slug, "index.html");
        if (!fs.existsSync(from)) throw new Error(`site: ${page.slug} was not built`);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(from, to);
      }
      fs.rmSync(path.join(outDir, SITE_DIR), { recursive: true, force: true });
    },
  };
}
