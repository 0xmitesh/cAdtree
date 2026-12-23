import "../../tests/dom";
import { indexedDB } from "fake-indexeddb";
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import App from "../App";
import { TutorialViewerModal } from "./TutorialViewerModal";
import { ScenePlayer } from "./ScenePlayer";
import { START_WITH_CADTREE } from "../tutorials/catalog";
import { TUTORIAL } from "../tutorials/start-with-cadtree";
import { defineScene } from "../tutorials/types";
import { clearAllConvenienceMetadata } from "../engine/idb-store";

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
  wait(1720);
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
  wait(1720);
  assert.equal(stage.dataset.action, "2", "Play changes the pictures");
  assert.equal(stage.className, "sc-stage");
  assert.equal(ui.container.querySelector<HTMLElement>(".sc-world")!.style.transform, "", "and the camera stays still");
});
