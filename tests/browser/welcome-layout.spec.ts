import { test, expect, type Page } from "@playwright/test";

const SHOTS = process.env.CADTREE_WELCOME_SHOTS;

/** Real OPFS folders plus remembered homes written straight to the convenience database. */
async function seed(page: Page, stars: number, firstName = "Alpha") {
  await page.goto("/");
  await page.evaluate(
    async ({ starCount, leadName }) => {
      const names = [leadName, "Beta", "Gamma", "Delta", "Epsilon"];
      const storage = await navigator.storage.getDirectory();
      const homes: Record<string, unknown>[] = [];
      for (const [index, name] of names.entries()) {
        const handle = await storage.getDirectoryHandle(name, { create: true });
        homes.push({
          key: `home-key-${index}`,
          homeId: `home-${index}`,
          name,
          rootHandle: handle,
          address: `D:\\Homes\\${name}`,
          ...(index < starCount ? { starredAt: 1000 + index } : {}),
        });
      }
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("cadtree_convenience_v1", 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("project_bindings", { keyPath: "projectId" });
          request.result.createObjectStore("ui_preferences");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("ui_preferences", "readwrite");
        tx.objectStore("ui_preferences").put(homes, "homes");
        tx.objectStore("ui_preferences").put(homes[0], "home");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { starCount: stars, leadName: firstName },
  );
  await page.goto("/");
}

const states: { label: string; stars: number | null }[] = [
  { label: "first-visit", stars: null },
  { label: "0-stars", stars: 0 },
  { label: "1-star", stars: 1 },
  { label: "3-stars", stars: 3 },
  { label: "5-stars", stars: 5 },
];

for (const width of [1440, 1200, 1100, 1000, 390]) {
  for (const state of states) {
    test(`welcome layout has no gaps at ${width}px: ${state.label}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width >= 1000 ? 900 : 844 });
      if (state.stars === null) await page.goto("/");
      else await seed(page, state.stars);
      await expect(page.getByRole("heading", { name: "Welcome home." })).toBeVisible();
      if (state.stars !== null)
        await expect(page.getByRole("region", { name: "Starred homes" })).toBeVisible();

      const geometry = await page.evaluate(() => {
        const box = (el: Element) => el.getBoundingClientRect();
        const cards = [".welcome-return", ".welcome-new"].map((selector) => {
          const card = document.querySelector(selector)!;
          const style = getComputedStyle(card);
          const rect = box(card);
          const lastBottom = Math.max(
            ...Array.from(card.children).map((child) => box(child).bottom),
          );
          return {
            selector,
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            width: rect.width,
            emptyBelow: rect.bottom - lastBottom - parseFloat(style.paddingBottom),
          };
        });
        const band = document.querySelector(".welcome-starred-section");
        const bandRect = band ? box(band) : null;
        const bandLast = band
          ? Math.max(...Array.from(band.children).map((child) => box(child).bottom))
          : 0;
        const slots = (() => {
          if (!band) return null;
          const list = band.querySelector(".welcome-starred-list") ?? band.querySelector(".welcome-starred-empty");
          if (!list) return null;
          const listRect = box(list);
          const style = getComputedStyle(list);
          const innerRight = listRect.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
          const kids = Array.from(list.children);
          const rightmost = Math.max(...kids.map((child) => box(child).right));
          return { emptyRight: innerRight - rightmost };
        })();
        const primary = ["return", "new"].map((name) => {
          const button = document.querySelector(`.welcome-${name} .welcome-action`);
          return button ? box(button).top : null;
        });
        const showcase = document.querySelector(".welcome-showcase");
        const graph = showcase ? box(showcase) : null;
        const texts = Array.from(
          document.querySelectorAll<SVGTextElement>(".welcome-preview-plot text"),
        )
          .filter((text) => text.getClientRects().length > 0)
          .map((text) => {
          const scale = text.getScreenCTM()?.a ?? 0;
          return parseFloat(getComputedStyle(text).fontSize) * scale;
        });
        return {
          cards,
          slots,
          primary,
          band: bandRect && {
            top: bandRect.top,
            bottom: bandRect.bottom,
            emptyBelow: bandRect.bottom - bandLast - parseFloat(getComputedStyle(band!).paddingBottom),
          },
          graph: graph && {
            top: graph.top,
            bottom: graph.bottom,
            left: graph.left,
            width: graph.width,
            visible: getComputedStyle(showcase!).display !== "none",
          },
          minText: texts.length ? Math.min(...texts) : null,
          overflow: document.body.scrollWidth - document.body.clientWidth,
        };
      });

      expect(geometry.overflow).toBeLessThanOrEqual(1);
      // No empty horizontal slot at the right of the starred row (hint tile or cards fill every column).
      if (geometry.slots) expect(geometry.slots.emptyRight, "starred row right gap").toBeLessThanOrEqual(2);
      // Primary buttons of the two cards share a top edge when the cards sit side by side.
      if (width >= 1000)
        expect(Math.abs(geometry.primary[0]! - geometry.primary[1]!), "primary buttons align").toBeLessThanOrEqual(1);
      for (const card of geometry.cards) expect(card.emptyBelow, card.selector).toBeLessThanOrEqual(40);
      if (width >= 1000) {
        const [welcome, start] = geometry.cards;
        expect(Math.abs(welcome.bottom - start.bottom), "card bottoms align").toBeLessThanOrEqual(2);
        expect(Math.abs(welcome.top - start.top)).toBeLessThanOrEqual(2);
        expect(geometry.graph?.visible).toBe(true);
        // Graph sits full width below both cards, with only the normal gutter between.
        // Cards, the starred band (when there are homes) and the graph stack with only the normal gutter.
        let above = welcome.bottom;
        if (geometry.band) {
          expect(geometry.band.top - above).toBeGreaterThanOrEqual(0);
          expect(geometry.band.top - above).toBeLessThanOrEqual(32);
          expect(geometry.band.emptyBelow).toBeLessThanOrEqual(40);
          above = geometry.band.bottom;
        }
        expect(geometry.graph!.top - above).toBeGreaterThanOrEqual(0);
        expect(geometry.graph!.top - above).toBeLessThanOrEqual(32);
        expect(Math.abs(geometry.graph!.left - welcome.left)).toBeLessThanOrEqual(2);
        expect(geometry.graph!.width).toBeGreaterThan(welcome.width * 1.9);
        // The graph text keeps its normal size (13px titles, 11.5px notes, never shrunk).
        expect(geometry.minText).toBeGreaterThanOrEqual(10.5);
      }

      if (SHOTS)
        await page.screenshot({ path: `${SHOTS}/${state.label}-${width}.png`, fullPage: true });
    });
  }
}

const LONG_NAMES = [
  { label: "53-chars", name: "Client ABC - Mechanical Prototypes and Design Archive" },
  {
    label: "77-chars",
    name: "Client ABC - Mechanical Prototypes, Assemblies and Revisioned Design Archives",
  },
];

for (const fixture of LONG_NAMES) {
  for (const width of [1440, 1200, 1000, 390]) {
    for (const stars of [0, 1, 3]) {
      test(`welcome layout handles long home name (${fixture.label}, ${stars}-stars) at ${width}px`, async ({
        page,
      }) => {
        expect(fixture.name.length).toBe(fixture.label === "53-chars" ? 53 : 77);
        await page.setViewportSize({ width, height: width >= 1000 ? 900 : 844 });
        await seed(page, stars, fixture.name);
        await expect(page.getByRole("heading", { name: "Welcome home." })).toBeVisible();
        await expect(page.getByRole("region", { name: "Starred homes" })).toBeVisible();

        const returnBtn = page.getByRole("button", { name: `Return to ${fixture.name}`, exact: true });
        await expect(returnBtn).toBeVisible();
        await expect(returnBtn).toHaveAttribute("title", fixture.name);

        if (stars === 0) {
          const quickStar = page.getByRole("button", { name: `Star ${fixture.name}`, exact: true });
          await expect(quickStar).toBeVisible();
          await expect(quickStar).toHaveAttribute("title", fixture.name);
        }

        const metrics = await page.evaluate(() => {
          const docScrollWidth = document.documentElement.scrollWidth;
          const bodyScrollWidth = document.body.scrollWidth;
          const returnPrimary = document.querySelector(".welcome-return .welcome-action")!;
          const newPrimary = document.querySelector(".welcome-new .welcome-action")!;
          const returnRect = returnPrimary.getBoundingClientRect();
          const newRect = newPrimary.getBoundingClientRect();
          const label = returnPrimary.querySelector(".welcome-action-label") ?? returnPrimary;
          const labelStyle = getComputedStyle(label);
          const highlightRect = document.querySelector(".welcome-preview-plot rect");
          const breakthroughTitle = Array.from(
            document.querySelectorAll<SVGTextElement>(".welcome-preview-title"),
          ).find((el) => el.textContent?.trim() === "Your next breakthrough");
          return {
            docScrollWidth,
            bodyScrollWidth,
            returnTop: returnRect.top,
            newTop: newRect.top,
            returnHeight: returnRect.height,
            newHeight: newRect.height,
            returnTextFitsOneLine:
              returnRect.height <= newRect.height + 1 && labelStyle.whiteSpace === "nowrap",
            highlightBounds:
              highlightRect && breakthroughTitle
                ? {
                    rectLeft: highlightRect.getBoundingClientRect().left,
                    rectRight: highlightRect.getBoundingClientRect().right,
                    textLeft: breakthroughTitle.getBoundingClientRect().left,
                    textRight: breakthroughTitle.getBoundingClientRect().right,
                  }
                : null,
          };
        });

        if (width === 390) {
          expect(metrics.docScrollWidth, "document scrollWidth == viewport width").toBe(390);
          expect(metrics.bodyScrollWidth, "body scrollWidth == viewport width").toBe(390);
        }

        if (width >= 1000) {
          expect(
            Math.abs(metrics.returnTop - metrics.newTop),
            `primary buttons align (${metrics.returnTop} vs ${metrics.newTop})`,
          ).toBeLessThanOrEqual(1);
          expect(metrics.returnTextFitsOneLine, "Return to button stays on one line").toBe(true);
          if (metrics.highlightBounds) {
            expect(metrics.highlightBounds.textLeft).toBeGreaterThanOrEqual(
              metrics.highlightBounds.rectLeft,
            );
            expect(metrics.highlightBounds.textRight).toBeLessThanOrEqual(
              metrics.highlightBounds.rectRight,
            );
          }
        }

        if (SHOTS) {
          await page.screenshot({
            path: `${SHOTS}/long-${fixture.label}-${stars}stars-${width}.png`,
            fullPage: true,
          });
        }
      });
    }
  }
}
