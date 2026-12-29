import test from "node:test";
import assert from "node:assert/strict";
import { TUTORIAL } from "./compare-apply-recover";

const words = JSON.stringify(TUTORIAL.steps);

test("Tutorial 5 does not claim more than cAdtree checks", () => {
  assert.match(words, /does not say what changed inside it/);
  assert.match(words, /does not prove the shape changed/);
  assert.match(words, /does not mix two versions of one file/);
  assert.match(words, /does not rewrite links inside your files/);
});

test("Tutorial 5 says what each action changes and how to go back", () => {
  assert.match(words, /You choose the files, and the result is saved as a new version/);
  assert.match(words, /changes the whole project to match an earlier version/);
  assert.match(words, /Save my changes first/);
  assert.match(words, /It is an unsaved change/);
  assert.match(words, /copied to the Discarded folder first/);
  assert.match(words, /_RESTORE cAdtree\.html/);
});

test("Tutorial 5 uses no internal words", () => {
  assert.doesNotMatch(words.replaceAll(/"(id|at)":"[^"]*"/g, ""), /vault|revision|branch/i);
});
