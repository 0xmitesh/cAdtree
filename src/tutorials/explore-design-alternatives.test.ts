import test from "node:test";
import assert from "node:assert/strict";
import { TUTORIAL } from "./explore-design-alternatives";

const words = JSON.stringify(TUTORIAL.steps);

test("Tutorial 4 says that a case is separate from Main and starts from a saved version", () => {
  assert.match(words, /try an idea without changing Main/);
  assert.match(words, /starts from a saved version and has its own folder and history/);
  assert.match(words, /not saved as a version are not part of the new case/);
  assert.match(words, /Versions you save in a case do not change Main/);
  assert.match(words, /Hiding keeps the case, its folder and its versions/);
});

test("Tutorial 4 tells the user which folder to open, and uses no internal words", () => {
  assert.match(words, /working\/ followed by its name/);
  assert.match(words, /does not switch the files that are open in your app/);
  assert.doesNotMatch(words.replaceAll(/"(id|at)":"[^"]*"/g, ""), /vault|revision|branch/i);
});
