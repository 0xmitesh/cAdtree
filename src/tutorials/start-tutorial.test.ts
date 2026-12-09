import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { START_TUTORIAL, clampTutorialStep } from "./start-tutorial";
import { normalizeFolderPath } from "../utils/folder-path";

test("Tutorial 1 has six steps with distinct home creation and path-copy instructions", () => {
  const steps = START_TUTORIAL.steps;
  assert.equal(START_TUTORIAL.id, "start-with-cadtree");
  assert.deepEqual(steps.map(s => s.title), ["Create or open your Cadtree Home", "Paste the home path", "Create a workspace", "Create a project", "Copy the Main folder path now", "Ready to work"]);
  assert.deepEqual(steps.map(s => s.visuals?.length ?? 0), [3, 1, 2, 2, 1, 0]);
  assert.deepEqual(steps[0].visuals?.map(v => v.kind), ["cadtree", "os", "os"]);
  assert.match(steps[0].requirement!, /only in desktop browsers like Chrome and Edge/);
  // The home path is copied at step 1, before the folder is selected, for new and existing homes.
  assert.match(steps[0].summary, /copy the folder's path in the window that opens, before you select the folder/);
  assert.match(steps[0].points.join(" "), /Start my cAdtree home.*Open my cAdtree home.*Click Choose folder to open it.*create or select the folder.*Right-click the folder and copy its path\. Windows: Copy as path, or Ctrl\+Shift\+C\..*Then select the folder\. Paste the address when cAdtree asks/);
  assert.doesNotMatch(steps[0].points.join(" "), /File Explorer|Finder/);
  assert.match(steps[0].visuals![1].caption, /^2\. In that window, right-click the folder and choose Copy as path/);
  assert.match(steps[1].summary, /paste the path you copied/);
  assert.match(steps[1].note!, /cannot read or check its full path/);
  assert.match(steps[1].points[0], /cAdtree removes them/);
  assert.equal(normalizeFolderPath('"C:\\Users\\you\\Documents\\Cadtree"'), "C:\\Users\\you\\Documents\\Cadtree", "the wording matches the existing path parser");
  // The example path keeps its backslashes on screen and in the picture's alt text.
  for (const text of [steps[1].points[1], steps[1].visuals![0].alt]) assert.ok(text.includes(String.raw`C:\Users\you\Documents\Cadtree`), text);
  assert.ok(!JSON.stringify(steps[3]).toLowerCase().includes("vault"));
  assert.match(steps[4].summary, /Right after you create a project, copy the path of its Main folder/);
  assert.match(steps[4].points.join(" "), /Copy Main folder path.*Copy working folder path.*Settings: Working folder, then Copy path/);
  assert.match(steps[0].points.join(" "), /Return to Cadtree/);
  assert.doesNotMatch(JSON.stringify(steps), /D:|copy path action/);
  assert.equal(steps[5].nextHint, "Next: save your first version.");
  for (const step of steps) for (const visual of step.visuals ?? []) {
    assert.ok(visual.alt && visual.caption);
    assert.ok(existsSync(new URL(`../../public${visual.src}`, import.meta.url)), `missing tutorial asset: ${visual.src}`);
  }
});

test("clampTutorialStep bounds step index within valid range", () => {
  assert.equal(clampTutorialStep(-1, 6), 0);
  assert.equal(clampTutorialStep(0, 6), 0);
  assert.equal(clampTutorialStep(2, 6), 2);
  assert.equal(clampTutorialStep(5, 6), 5);
  assert.equal(clampTutorialStep(9, 6), 5);
  assert.equal(clampTutorialStep(3, 0), 0);
});
