import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BRING_EXISTING_WORK_TUTORIAL as tutorial } from "./bring-existing-work";

test("Tutorial 3 ships readable assets and explains copying rather than a live source connection", () => {
  assert.equal(tutorial.steps.length, 6);
  assert.deepEqual(tutorial.steps.map(s => s.visuals?.length), [1, 3, 1, 3, 1, 2]);
  const copy = tutorial.steps.map(s => [s.summary, ...s.points, s.note ?? ""].join(" ")).join(" ");
  assert.match(copy, /workspace that cAdtree already made/);
  assert.match(copy, /The original stays unchanged/);
  assert.match(copy, /not kept in step/);
  assert.match(copy, /Importing an ordinary folder does not save a version/);
  assert.match(copy, /does not rewrite links inside your files/);
  assert.match(copy, /Edit the copy in Main from now on/);
  assert.match(tutorial.steps[5].title, /Copy the Main folder path now/);
  assert.equal(tutorial.steps[5].nextHint, "Next: save your first version.");
  const visuals = tutorial.steps.flatMap(s => s.visuals ?? []);
  assert.equal(visuals.filter(v => v.kind === "cadtree").length, 6);
  assert.equal(visuals.filter(v => v.kind === "os").length, 2);
  assert.equal(new Set(visuals.map(v => v.src)).size, visuals.length);
  for (const visual of visuals) {
    assert.ok(visual.alt && visual.caption);
    assert.ok(visual.src.startsWith("/tutorials/bring-existing-work/"));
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
