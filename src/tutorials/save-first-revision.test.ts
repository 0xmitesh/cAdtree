import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SAVE_FIRST_REVISION_TUTORIAL as tutorial } from "./save-first-revision";
import { formatRevisionNumber } from "../engine/vault-service";

test("Tutorial 2 describes the actual first-revision workflow and ships every visual", () => {
  assert.equal(tutorial.id, "save-first-revision");
  assert.deepEqual(tutorial.steps.map(s => s.title), [
    "File saves and versions", "Find your Main folder", "Add or change your files",
    "Review the changes", "Say what changed", "Save the version", "Keep reference files",
  ]);
  assert.deepEqual(tutorial.steps.map(s => s.visuals?.length), [1, 3, 1, 1, 2, 2, 1]);
  assert.match(tutorial.steps[1].points.join(" "), /Copy working folder path.*Copy Main folder path.*Settings: Working folder, then Copy path/);
  assert.match(tutorial.steps[1].points.join(" "), /Copy folder path/);
  assert.match(tutorial.steps[3].points.join(" "), /does not say what changed inside it/);
  assert.match(tutorial.steps[3].note!, /whole project/);
  assert.match(tutorial.steps[4].summary, /What changed.*required/);
  assert.match(tutorial.steps[5].visuals![1].caption, new RegExp(formatRevisionNumber(1)));
  assert.match(tutorial.steps[6].note!, /does not check what the document says/);
  assert.equal(tutorial.steps.flatMap(s => s.visuals ?? []).filter(v => v.kind === "cadtree").length, 8);
  assert.doesNotMatch(JSON.stringify(tutorial.steps.map(s => [s.title, s.summary, s.points, s.note])), /revision/i);
  for (const step of tutorial.steps) for (const visual of step.visuals ?? []) {
    assert.ok(visual.alt && visual.caption);
    assert.ok(visual.src.startsWith("/tutorials/save-first-revision/"));
    const bytes = readFileSync(new URL(`../../public${visual.src}`, import.meta.url));
    if (visual.src.endsWith(".png")) {
      assert.equal(bytes.toString("hex", 0, 8), "89504e470d0a1a0a");
      assert.ok(Math.max(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) >= 750, "captured at 2x so it stays sharp");
    } else {
      assert.equal(visual.kind, "concept");
      assert.match(bytes.toString(), /<svg/);
    }
  }
});
