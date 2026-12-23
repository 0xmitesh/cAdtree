import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { TUTORIALS } from "./catalog";
import { APP_TEXT, WINDOWS_TEXT, app, fill } from "./scenes/app-labels";
import { stateBefore } from "./types";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const root = new URL("../../", import.meta.url);
const loaded = await Promise.all(TUTORIALS.map(async (entry) => ({ entry, tutorial: await entry.load() })));
const scenes = loaded.flatMap(({ tutorial }) => tutorial.steps.map((step) => ({ name: `${tutorial.id}/${step.id}`, step })));

/**
 * Finds a text in source code: a whole string or JSX text, over line breaks, with anything in the {} places.
 * A text that ends a sentence may be followed by the next one.
 */
function inSource(text: string) {
  const body = text.split("{}").map((part) => escape(part.trim()).replace(/["']/g, "\\\\?$&").replace(/\s+/g, "\\s+")).join("[\\s\\S]{1,160}?");
  const next = /[.:]$/.test(text) ? "|cAdtree|[A-Z(]" : "";
  return new RegExp(`[>"'\`}]\\s*${body}\\s*(?:[<"'\`{$]${next})`);
}

test("every label a scene shows is still in the app file it is listed under", () => {
  const keys = new Set<string>();
  for (const [file, texts] of Object.entries(APP_TEXT)) {
    const code = readFileSync(new URL(file, root), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const [key, text] of Object.entries(texts)) {
      assert.ok(!keys.has(key), `${key} is listed twice`);
      keys.add(key);
      assert.ok(inSource(text).test(code), `${file} no longer shows "${text}" (${key}). Update the tutorial scenes that use it.`);
    }
  }
});

test("the label check fails for a renamed button and for part of a label", () => {
  const code = '<button className="button primary">\n  Save version\n</button>';
  assert.match(code, inSource("Save version"));
  assert.doesNotMatch(code, inSource("Save revision"));
  assert.doesNotMatch(code, inSource("Save"));
});

test("every name printed in bold is an app label or a Windows label", () => {
  const known = [...Object.values(app), ...WINDOWS_TEXT].map((text) => new RegExp(`^${text.split("{}").map(escape).join(".+")}$`));
  for (const { name, step } of scenes) {
    for (const text of [step.summary, ...(step.notes ?? []), ...step.scene.beats.map((beat) => beat.say)]) {
      const parts = text.split("**");
      assert.equal(parts.length % 2, 1, `${name}: unclosed ** in "${text}"`);
      for (const bold of parts.filter((_, index) => index % 2)) {
        assert.ok(known.some((label) => label.test(bold)), `${name}: "${bold}" is not a label of the app`);
      }
    }
  }
});

test("every action points at something the scene draws, and the last one only shows the result", () => {
  for (const { name, step: { scene } } of scenes) {
    assert.ok(scene.label && scene.beats.length >= 2, name);
    scene.beats.forEach((beat, index) => {
      const before = stateBefore(scene, index);
      const html = renderToStaticMarkup(scene.view(before) as React.ReactElement);
      const targets = html.split(`data-t="${beat.at.replaceAll("&", "&amp;")}"`).length - 1;
      assert.equal(targets, 1, `${name} action ${index + 1}: "${beat.at}" is drawn ${targets} times`);
      if (beat.type) assert.equal(typeof before[beat.type.into], "string", `${name}: cannot type into ${beat.type.into}`);
      for (const key of Object.keys(beat.set ?? {})) assert.ok(key in scene.start, `${name}: unknown state "${key}"`);
    });
    const last = scene.beats.at(-1)!;
    assert.ok(!last.do && !last.type && !last.set, `${name}: the last action must only point at the result`);
  }
});

test("the catalog matches the tutorials it loads", () => {
  for (const { entry, tutorial } of loaded) {
    assert.deepEqual([tutorial.id, tutorial.title, tutorial.steps.length], [entry.id, entry.title, entry.steps]);
    assert.equal(new Set(tutorial.steps.map((step) => step.id)).size, tutorial.steps.length);
  }
});

test("fill puts names into the open places of a label in order", () => {
  assert.equal(fill(app.returnTo, "Cadtree"), "Return to Cadtree");
  assert.equal(fill(app.projectCreated, "A", "B", "c"), 'Created project "A". Put your files in B/c/.');
});
