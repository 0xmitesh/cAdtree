import "../../tests/dom";
import { indexedDB } from "fake-indexeddb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, cleanup, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import { TutorialViewerModal } from "./TutorialViewerModal";
import { START_TUTORIAL } from "../tutorials/start-tutorial";
import { clearAllConvenienceMetadata } from "../engine/idb-store";

Object.assign(globalThis, { indexedDB });
afterEach(async () => {
  cleanup();
  await clearAllConvenienceMetadata();
  Reflect.deleteProperty(window, "showDirectoryPicker");
});

test("Tutorial 1 keeps visual navigation separate across all six steps, resets each carousel and never opens a filesystem picker", () => {
  let pickerCalls = 0;
  Object.assign(window, { showDirectoryPicker: async () => { pickerCalls++; throw new Error("Tutorial must not invoke directory picker"); } });
  const ui = render(<App />);
  const trigger = within(ui.getByRole("article", { name: "Start with cAdtree" })).getByRole("button", { name: "Start tutorial" });
  fireEvent.click(trigger);
  const dialog = within(ui.getByRole("dialog", { name: "Start with cAdtree" }));
  const nextStep = () => fireEvent.click(dialog.getByRole("button", { name: "Next" }));
  const backStep = () => fireEvent.click(dialog.getByRole("button", { name: "Back" }));
  const nextVisual = () => fireEvent.click(dialog.getByRole("button", { name: "Next visual" }));
  const next = () => dialog.getByRole("button", { name: "Next" }) as HTMLButtonElement;
  const visualButton = (name: "Next visual" | "Previous visual") => dialog.getByRole("button", { name }) as HTMLButtonElement;
  const checkVisual = (step: number, visual: number) => {
    const visuals = START_TUTORIAL.steps[step].visuals!;
    const expected = visuals[visual];
    assert.equal(dialog.getAllByRole("img").length, 1, "only the current visual is rendered");
    assert.equal(dialog.getByRole("img").getAttribute("src"), expected.src);
    assert.ok(dialog.getByText(expected.caption));
    assert.ok(dialog.getByText(expected.kind === "os" ? "Windows" : "cAdtree", { exact: true }));
    if (visuals.length < 2) {
      assert.equal(dialog.queryByRole("button", { name: "Next visual" }), null);
      return;
    }
    assert.ok(dialog.getByLabelText(`Visual ${visual + 1} of ${visuals.length}`));
    assert.equal(visualButton("Previous visual").disabled, visual === 0);
    assert.equal(visualButton("Next visual").disabled, visual === visuals.length - 1);
  };

  // Step 1 asks for the home path first, then covers creating or opening the home.
  assert.ok(dialog.getByText("Step 1 of 6"));
  assert.ok(dialog.getByRole("heading", { name: "Create or open your cAdtree home" }));
  assert.ok(dialog.getByText(/copy the folder's path in the window that opens, before you select the folder/));
  assert.equal((dialog.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled, true);
  checkVisual(0, 0);
  assert.match(dialog.getByRole("img").getAttribute("src")!, /step-2-start-home\.png$/);
  assert.equal(next().disabled, true);
  nextStep();
  assert.ok(dialog.getByText("Step 1 of 6"), "footer Next cannot skip an unseen image");
  assert.ok(visualButton("Next visual").classList.contains("primary"));
  assert.ok(dialog.getByText("View every image in this step to enable Next."));
  nextVisual();
  checkVisual(0, 1);
  assert.equal(next().disabled, true);
  nextVisual();
  checkVisual(0, 2);
  assert.equal(next().disabled, false);
  assert.equal(dialog.queryByText("View every image in this step to enable Next."), null);
  nextVisual();
  assert.ok(dialog.getByText("Step 1 of 6"), "the final visual never advances the tutorial");
  fireEvent.click(visualButton("Previous visual"));
  checkVisual(0, 1);
  assert.equal(next().disabled, false, "reviewing a previous image retains completion for this open tutorial");

  nextStep();
  assert.ok(dialog.getByText("Step 2 of 6"));
  assert.ok(dialog.getByRole("heading", { name: "Paste the home path" }));
  checkVisual(1, 0);
  assert.ok(dialog.getByText(/Paste it as it is; cAdtree removes them/));
  assert.ok(dialog.getByText(/cannot read or check its full path/));
  assert.equal(next().disabled, false);
  backStep();
  checkVisual(0, 0);
  nextStep();

  for (const [step, heading] of [[2, "Create a workspace"], [3, "Create a project"]] as const) {
    nextStep();
    assert.ok(dialog.getByText(`Step ${step + 1} of 6`));
    assert.ok(dialog.getByRole("heading", { name: heading }));
    checkVisual(step, 0);
    assert.equal(next().disabled, true);
    nextStep();
    assert.ok(dialog.getByText(`Step ${step + 1} of 6`));
    nextVisual();
    checkVisual(step, 1);
  }
  backStep();
  checkVisual(2, 0);
  nextStep();
  checkVisual(3, 0);

  nextStep();
  assert.ok(dialog.getByText("Step 5 of 6"));
  assert.ok(dialog.getByRole("heading", { name: "Copy the Main folder path now" }));
  assert.ok(dialog.getByText(/Right after you create a project, copy the path of its Main folder/));
  checkVisual(4, 0);
  nextStep();
  assert.ok(dialog.getByText("Step 6 of 6"));
  assert.ok(dialog.getByRole("heading", { name: "Ready to work" }));
  assert.ok(dialog.getByText("Next: save your first version."));
  assert.ok(dialog.getByText(/working\/main/, { selector: "code" }));
  assert.equal(dialog.queryByRole("img"), null);
  assert.equal(dialog.queryByRole("button", { name: "Next" }), null);
  fireEvent.click(dialog.getByRole("button", { name: "Finish" }));
  assert.equal(ui.queryByRole("dialog"), null);

  fireEvent.click(trigger);
  const reopened = within(ui.getByRole("dialog", { name: "Start with cAdtree" }));
  assert.ok(reopened.getByText("Step 1 of 6"));
  assert.ok(reopened.getByLabelText("Visual 1 of 3"), "carousel state is not persisted on reopen");
  assert.equal((reopened.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled, true, "viewing completion resets on reopen");
  fireEvent.click(reopened.getByRole("button", { name: "Close" }));
  assert.equal(ui.queryByRole("dialog"), null);
  assert.equal(pickerCalls, 0);
});

test("visual arrows are native keyboard-accessible buttons with bounded navigation", async () => {
  const user = userEvent.setup({ document: window.document });
  const ui = render(<TutorialViewerModal initialStep={2} onClose={() => {}} />);
  const dialog = within(ui.getByRole("dialog"));
  const next = dialog.getByRole("button", { name: "Next visual" });
  const previous = dialog.getByRole("button", { name: "Previous visual" });
  assert.equal((previous as HTMLButtonElement).disabled, true);
  assert.equal((dialog.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled, true);
  next.focus();
  await user.keyboard("{Enter}");
  assert.ok(dialog.getByLabelText("Visual 2 of 2"));
  assert.equal((next as HTMLButtonElement).disabled, true);
  assert.equal((dialog.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled, false);
  assert.ok(dialog.getByText("Step 3 of 6"));
  previous.focus();
  await user.keyboard("{Enter}");
  assert.ok(dialog.getByLabelText("Visual 1 of 2"));
  assert.equal((previous as HTMLButtonElement).disabled, true);
});
