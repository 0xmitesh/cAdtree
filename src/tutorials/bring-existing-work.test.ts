import test from "node:test";
import assert from "node:assert/strict";
import { TUTORIAL } from "./bring-existing-work";

const words = JSON.stringify(TUTORIAL.steps);

test("Tutorial 3 says that an import copies, saves no version and leaves the original alone", () => {
  assert.match(words, /original folder stays where it is, unchanged/);
  assert.match(words, /Importing an ordinary folder does not save a version/);
  assert.match(words, /only for a workspace that cAdtree made/);
  assert.match(words, /not kept in step/);
});

test("Tutorial 3 leaves links between files to the user, and uses no internal words", () => {
  assert.match(words, /does not rewrite links inside your files/);
  assert.doesNotMatch(words.replaceAll(/"(id|at)":"[^"]*"/g, ""), /vault|revision|branch/i);
});
