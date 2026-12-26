import "../../tests/dom";
import { indexedDB } from "fake-indexeddb";
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import { TutorialViewerModal } from "./TutorialViewerModal";
import { ScenePlayer } from "./ScenePlayer";
import { TutorialSteps } from "./TutorialSteps";
import { WIDE, fits, frameFor } from "./scene-camera";
import { COMPARE_AND_RECOVER, START_WITH_CADTREE, TUTORIALS } from "../tutorials/catalog";
import { TUTORIAL } from "../tutorials/start-with-cadtree";
import { defineScene } from "../tutorials/types";
import { inventorySignature, readVerifiedInventory } from "../engine/copy-service";
import { clearAllConvenienceMetadata } from "../engine/idb-store";
import { createManagedBranch, resolveManagedProject } from "../engine/workspace-service";
import { buildApplyPreview, prepareApplyPreview } from "../engine/apply-preview";
import { applicationReview } from "../engine/application-service";
import { applyReviewed } from "../engine/fixtures";
import { appBusy, currentBranchId, openHomeWorkspace, selectBranch } from "../../tests/app-controls";
import { designAlternativesSample } from "../../tests/design-alternatives-sample";
import { compareApplyRecoverSample } from "../../tests/compare-apply-recover-sample";

Object.assign(globalThis, { indexedDB });
afterEach(async () => {
  cleanup();
  mock.timers.reset();
  await clearAllConvenienceMetadata();
  for (const name of ["showDirectoryPicker", "matchMedia"]) Reflect.deleteProperty(window, name);
});

test("Tutorial 1 opens from Learn, walks every step and never opens a folder window", async () => {
  let picks = 0;
  Object.assign(window, { showDirectoryPicker: async () => { picks++; throw new Error("A tutorial must not open folders"); } });
  const ui = render(<App />);
  const trigger = within(ui.getByRole("article", { name: "Start with cAdtree" })).getByRole("button", { name: "Start tutorial" });
  fireEvent.click(trigger);
  const dialog = within(ui.getByRole("dialog", { name: "Start with cAdtree" }));
  assert.ok(dialog.getByText("Opening the tutorial..."));
  for (const [index, step] of TUTORIAL.steps.entries()) {
    assert.ok(await dialog.findByText(`Step ${index + 1} of ${TUTORIAL.steps.length}`));
    assert.ok(dialog.getByRole("heading", { name: step.title }));
    const actions = within(dialog.getByRole("list", { name: "What happens" })).getAllByRole("button");
    assert.deepEqual(actions.map((button) => button.textContent), step.scene.beats.map((beat) => beat.say.replaceAll("**", "")));
    assert.equal(actions[0].getAttribute("aria-current"), "step", "every step starts at its first action");
    const previous = dialog.getByRole("button", { name: "Previous step" }) as HTMLButtonElement;
    assert.equal(previous.disabled, index === 0);
    if (index === 1) {
      fireEvent.click(previous);
      assert.ok(dialog.getByRole("heading", { name: TUTORIAL.steps[0].title }));
      fireEvent.click(dialog.getByRole("button", { name: "Next step" }));
    }
    fireEvent.click(dialog.getByRole("button", { name: index === TUTORIAL.steps.length - 1 ? "Finish" : "Next step" }));
  }
  assert.equal(ui.queryByRole("dialog"), null);
  assert.equal(picks, 0);
});

test("no tutorial changes the open project, its open case or files that are not saved yet", async () => {
  const sample = await designAlternativesSample();
  const project = await createManagedBranch(sample.workspace.root, sample.project.record.containerPath, {
    sourceRevisionId: sample.baseline.manifest.revisionId, name: "Existing alternative", reason: "",
  });
  await project.workingFolders[project.createdBranchId]!.writeFileText(["Bracket.SLDPRT"], "A case edit that is not saved as a version");
  let picks = 0;
  Object.assign(window, { showDirectoryPicker: async () => { picks++; throw new Error("A tutorial must not open folders"); } });
  const ui = render(<App />);
  await openHomeWorkspace(ui, sample.home);
  fireEvent.click(ui.getByRole("button", { name: "Open project" }));
  await waitFor(() => assert.equal(appBusy(ui), false));
  await selectBranch(ui, project.createdBranchId);
  fireEvent.click(ui.getByRole("button", { name: "cAdtree introduction" }));
  const before = inventorySignature(await readVerifiedInventory(sample.home));
  const user = userEvent.setup({ document });
  for (const entry of TUTORIALS) {
    const trigger = within(ui.getByRole("article", { name: entry.title })).getByRole("button", { name: "Start tutorial" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const dialog = within(ui.getByRole("dialog", { name: entry.title }));
    const last = (await entry.load()).steps.length;
    for (let step = 1; step <= last; step++) {
      assert.ok(await dialog.findByText(`Step ${step} of ${last}`));
      dialog.getByRole("button", { name: step === last ? "Finish" : "Next step" }).focus();
      await user.keyboard("{Enter}");
    }
    assert.equal(ui.queryByRole("dialog"), null, entry.title);
    assert.equal(document.activeElement, trigger, "focus goes back to the card");
    await user.keyboard("{Enter}");
    const again = within(ui.getByRole("dialog", { name: entry.title }));
    assert.ok(await again.findByText(`Step 1 of ${last}`), "it opens at the first step again");
    fireEvent.click(again.getByRole("button", { name: "Close" }));
  }
  assert.equal(picks, 0);
  assert.equal(inventorySignature(await readVerifiedInventory(sample.home)), before);
  assert.equal(currentBranchId(ui), project.createdBranchId);
});

test("Tutorial 5 leaves a copy that is written but not saved exactly as it was", async () => {
  const sample = await compareApplyRecoverSample();
  const projectPath = sample.project.record.containerPath;
  const project = await resolveManagedProject(sample.workspace.root, projectPath);
  const prepared = prepareApplyPreview(project.vaultState, sample.source.manifest.revisionId, "branch-main");
  if (prepared.status !== "available") throw new Error("The sample cannot be copied");
  const choices = { "Bracket.SLDPRT": { selected: true, decision: "use-source" as const } };
  await applyReviewed(project.vaultDir, applicationReview(buildApplyPreview(prepared.context, choices, "Not saved yet"), choices), { workingFolders: project.workingFolders });
  await sample.main.writeFileText(["Not saved.txt"], "Later work in Main");
  await sample.caseFolder.writeFileText(["Bracket.SLDPRT"], "Later work in the case");
  let picks = 0;
  Object.assign(window, { showDirectoryPicker: async () => { picks++; throw new Error("A tutorial must not open folders"); } });
  const ui = render(<App />);
  await openHomeWorkspace(ui, sample.home);
  fireEvent.click(ui.getByRole("button", { name: "Open project" }));
  await waitFor(() => assert.equal(appBusy(ui), false));
  await selectBranch(ui, sample.caseId);
  fireEvent.click(ui.getByRole("button", { name: "cAdtree introduction" }));
  const before = inventorySignature(await readVerifiedInventory(sample.home));
  const operations = (await resolveManagedProject(sample.workspace.root, projectPath)).vaultState.applicationOperations;
  assert.equal(operations?.length, 1, "the sample has one copy that is not saved");
  fireEvent.click(within(ui.getByRole("article", { name: COMPARE_AND_RECOVER.title })).getByRole("button", { name: "Start tutorial" }));
  const dialog = within(ui.getByRole("dialog", { name: COMPARE_AND_RECOVER.title }));
  for (let step = 1; step <= COMPARE_AND_RECOVER.steps; step++) {
    assert.ok(await dialog.findByText(`Step ${step} of ${COMPARE_AND_RECOVER.steps}`));
    fireEvent.click(dialog.getByRole("button", { name: step === COMPARE_AND_RECOVER.steps ? "Finish" : "Next step" }));
  }
  assert.equal(ui.queryByRole("dialog"), null);
  assert.equal(picks, 0);
  assert.equal(inventorySignature(await readVerifiedInventory(sample.home)), before);
  assert.deepEqual((await resolveManagedProject(sample.workspace.root, projectPath)).vaultState.applicationOperations, operations);
  assert.equal(currentBranchId(ui), sample.caseId);
});

test("a tutorial that cannot be loaded says so and can be tried again", async () => {
  let tries = 0;
  const entry = { ...START_WITH_CADTREE, load: async () => { if (!tries++) throw new Error("offline"); return TUTORIAL; } };
  const ui = render(<TutorialViewerModal tutorial={entry} onClose={() => {}} />);
  assert.match((await ui.findByRole("alert")).textContent!, /could not be loaded/);
  fireEvent.click(ui.getByRole("button", { name: "Try again" }));
  assert.ok(await ui.findByText("Step 1 of 5"));
  assert.equal(ui.queryByRole("alert"), null);
});

const scene = defineScene<{ name: string; saved: boolean }>({
  label: "A small test scene",
  start: { name: "", saved: false },
  beats: [
    { say: "Type a name.", at: "name", type: { into: "name", text: "Lamp" } },
    { say: "Click **Save**.", at: "save", do: "click", set: { saved: true } },
    { say: "It is saved.", at: "result" },
  ],
  view: (state) => <><span data-t="name">{state.name}</span><span data-t="save">Save</span><span data-t="result">{state.saved ? "Saved" : "Not saved"}</span></>,
});

function player(reducedMotion: boolean) {
  Object.assign(window, { matchMedia: () => ({ matches: reducedMotion, addEventListener() {}, removeEventListener() {} }) });
  mock.timers.enable({ apis: ["setTimeout"] });
  const ui = render(<ScenePlayer scene={scene} />);
  const stage = ui.container.querySelector<HTMLElement>(".sc-stage")!;
  const wait = (ms: number) => { for (let at = 0; at < ms; at += 20) act(() => mock.timers.tick(20)); };
  return { ui, stage, wait, press: (name: string) => fireEvent.click(ui.getByRole("button", { name })) };
}

test("a scene plays once by itself, then stops at the result until Replay", () => {
  const { ui, stage, wait, press } = player(false);
  assert.ok(ui.getByRole("button", { name: "Pause" }));
  wait(2920);
  assert.match(stage.textContent!, /^L?Save/, "the name is typed letter by letter");
  wait(20_000);
  assert.equal(stage.dataset.action, "3");
  assert.match(stage.textContent!, /Saved$/);
  assert.ok(ui.getByRole("button", { name: "Play" }), "nothing loops");
  press("Replay");
  assert.equal(stage.dataset.action, "1");
  press("Pause");
  wait(20_000);
  assert.equal(stage.dataset.action, "1", "a paused scene stays where it is");
});

test("a tutorial plays from its first step to its last without a click, and the controls stay the same", async () => {
  Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  const steps = ["First", "Second", "Third"].map((title) => ({ id: title, title, summary: title, scene: { ...scene } }));
  mock.timers.enable({ apis: ["setTimeout"] });
  const ui = render(<TutorialSteps tutorial={{ id: "test", title: "Test", steps }} initialStep={0} onClose={() => {}} />);
  const wait = (ms: number) => { for (let at = 0; at < ms; at += 20) act(() => mock.timers.tick(20)); };
  const pauseButton = ui.getByRole("button", { name: "Pause" });
  pauseButton.focus();
  wait(12_000);
  assert.ok(ui.getByRole("heading", { name: "Second" }), "the next step follows by itself");
  assert.equal(document.activeElement, pauseButton, "the keyboard focus stays on the same button");
  fireEvent.click(pauseButton);
  wait(20_000);
  assert.ok(ui.getByRole("heading", { name: "Second" }), "a paused tutorial stays where it is");
  fireEvent.click(ui.getByRole("button", { name: "Play" }));
  wait(60_000);
  assert.ok(ui.getByRole("heading", { name: "Third" }));
  assert.ok(ui.getByRole("button", { name: "Play" }), "it stops at the end of the last step");
  fireEvent.click(ui.getByRole("button", { name: "Step 1: First" }));
  assert.ok(ui.getByRole("heading", { name: "First" }));
  assert.equal(ui.getByRole("button", { name: "Step 1: First" }).getAttribute("aria-current"), "step");
});

test("the camera moves in on the action, keeps its window whole and never cuts a text", () => {
  const size = { w: 1000, h: 500 };
  const word = { x: 300, y: 100, w: 200, h: 20 };
  const target = { x: 520, y: 100, w: 100, h: 30 };
  const near = { size, target, words: [word, target], most: 2 };
  const close = frameFor(near);
  assert.equal(close.zoom, 2);
  assert.ok(fits(close, near));
  assert.equal(fits({ x: 400, y: 0, zoom: 2 }, near), false, "this frame cuts the text on the left");
  const window = { x: 100, y: 50, w: 700, h: 300 };
  const whole = frameFor({ ...near, window });
  assert.ok(whole.zoom > 1 && whole.zoom < 1000 / 700, "the window stays whole");
  assert.deepEqual(frameFor({ ...near, words: [{ x: 5, y: 110, w: 990, h: 20 }] }), WIDE, "a text across the screen needs the whole screen");
});

test("a scene steps back and forward with buttons, arrow keys and the list, and says each action", () => {
  const { ui, stage, press } = player(false);
  press("Next action");
  assert.equal(stage.dataset.action, "2");
  assert.equal(ui.getByRole("status").textContent, "Action 2 of 3: Click Save.");
  assert.ok(ui.getByRole("button", { name: "Play" }), "stepping pauses the scene");
  fireEvent.keyDown(stage, { key: "ArrowRight" });
  assert.equal(stage.dataset.action, "3");
  assert.equal((ui.getByRole("button", { name: "Next action" }) as HTMLButtonElement).disabled, true);
  press("Previous action");
  assert.match(stage.textContent!, /^LampSaveNot saved$/, "stepping back undoes the action");
  fireEvent.click(ui.getByRole("button", { name: "Type a name." }));
  assert.equal(stage.dataset.action, "1");
  fireEvent.keyDown(stage, { key: "ArrowLeft" });
  assert.equal(stage.dataset.action, "1");
});

test("with reduced motion nothing moves by itself and the same actions are shown still", () => {
  const { ui, stage, wait, press } = player(true);
  wait(20_000);
  assert.equal(stage.dataset.action, "1");
  assert.equal(stage.className, "sc-stage", "no motion styles");
  assert.match(stage.textContent!, /^Lamp/, "a still picture shows the whole typed text");
  press("Play");
  wait(2920);
  assert.equal(stage.dataset.action, "2", "Play changes the pictures");
  assert.equal(stage.className, "sc-stage");
  assert.equal(ui.container.querySelector<HTMLElement>(".sc-world")!.style.transform, "", "and the camera stays still");
});
