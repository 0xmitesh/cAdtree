import test from "node:test";
import assert from "node:assert/strict";
import { TUTORIAL } from "./start-with-cadtree";
import { HOME_PATH } from "./scenes/screens";
import { normalizeFolderPath } from "../utils/folder-path";
import { stateBefore } from "./types";

test("Tutorial 1 copies the home path before the folder is selected and pastes it in the next step", () => {
  const [home, path] = TUTORIAL.steps;
  assert.match(home.requirement!, /only in desktop browsers like Chrome and Edge/);
  const at = home.scene.beats.map((beat) => beat.at);
  assert.ok(at.indexOf("menu-Copy as path") < at.indexOf("os-select"));
  const pasted = stateBefore(path.scene, 1).address as string;
  assert.equal(pasted, `"${HOME_PATH}"`, "Windows adds quotation marks");
  assert.equal(normalizeFolderPath(pasted), HOME_PATH, "cAdtree removes them, as the scene says");
  assert.equal(HOME_PATH, String.raw`C:\Users\you\Documents\Cadtree`);
});

test("Tutorial 1 says what the browser hides and keeps internal words out", () => {
  const words = JSON.stringify(TUTORIAL.steps);
  assert.match(words, /does not say where it is/);
  assert.match(words, /only the last folder name/);
  assert.doesNotMatch(words, /vault|revision|branch/i);
});
