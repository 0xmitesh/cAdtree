import test from "node:test";
import assert from "node:assert/strict";
import { formatRevisionNumber } from "../engine/vault-service";
import { TUTORIAL } from "./save-first-revision";
import { stateBefore } from "./types";

test("Tutorial 2 saves V1 and then V2, and the first version keeps its own files", () => {
  const says = TUTORIAL.steps.map((step) => step.scene.beats.map((beat) => beat.say).join(" "));
  assert.ok(says[1].includes(formatRevisionNumber(1)));
  assert.ok(says[3].includes(formatRevisionNumber(2)));
  assert.match(says[0], /V1 has not changed/);
  const { scene } = TUTORIAL.steps[1];
  const save = scene.beats.findIndex((beat) => beat.at === "save");
  assert.equal(stateBefore(scene, save).summary, "First complete lamp", "the one required line is filled in before the save");
});

test("Tutorial 2 says what a version and a reference do not do, without internal words", () => {
  const words = JSON.stringify(TUTORIAL.steps);
  assert.match(words, /saves the whole project/);
  assert.match(words, /does not say what changed inside it/);
  assert.match(words, /does not check what the document says/);
  assert.doesNotMatch(words.replaceAll(/"(id|at)":"[^"]*"/g, ""), /vault|revision|branch/i);
});
