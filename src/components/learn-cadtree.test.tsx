import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { HomeWelcome } from "./HomeWelcome";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { nativeDirectory } from "../../tests/native-fs";

afterEach(cleanup);

test("homepage Learn cards replace the footer link and only the available tutorial opens", async () => {
  let start = 0, open = 0, returns = 0;
  const ui = render(<HomeWelcome remembered={null} busy={false}
    onStart={() => start++} onOpen={() => open++} onReturn={() => returns++} />);
  const learn = ui.getByRole("region", { name: "Learn cAdtree" });
  const cards = within(learn).getAllByRole("article");
  assert.deepEqual(cards.map((card) => within(card).getByRole("heading").textContent), [
    "Start with cAdtree", "Save your first version", "Bring existing work into cAdtree",
    "Explore design alternatives", "Compare, copy and bring back",
  ]);
  assert.equal(within(learn).queryAllByText("Coming soon").length, 0);
  assert.equal(within(learn).getAllByRole("button").length, 5);
  assert.ok(within(cards[0]).getByText("5 steps"));
  assert.equal(ui.queryByText("Tutorial: Start with cAdtree"), null);
  const benefits = ui.getByRole("region", { name: "Make space for better work" });
  assert.ok(learn.compareDocumentPosition(benefits) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  const footer = ui.container.querySelector(".welcome-footer")!;
  assert.ok(footer.contains(benefits));
  assert.equal(ui.queryByText("Your files. Your storage."), null, "the homepage does not repeat the sidebar footer");
  assert.deepEqual(
    [...cards[4].querySelectorAll(".learn-graph-preview text")].map((t) => t.textContent).slice(0, 2),
    ["V1", "V3"],
    "the compare card preview says version, never revision",
  );
  assert.ok(within(cards[4]).getByText("6 steps"));
  assert.ok(within(cards[4]).getByRole("button", { name: "Start tutorial" }));
  fireEvent.click(within(cards[0]).getByRole("button", { name: "Start tutorial" }));
  const dialog = within(ui.getByRole("dialog", { name: "Start with cAdtree" }));
  assert.ok(await dialog.findByText("Step 1 of 5"));
  assert.ok(dialog.getByRole("heading", { name: "Choose your home folder" }));
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  assert.equal(ui.queryByRole("dialog"), null);
  assert.deepEqual([start, open, returns], [0, 0, 0], "tutorial does not invoke folder workflows");
  fireEvent.click(ui.getByRole("button", { name: "Start my cAdtree home" }));
  fireEvent.click(ui.getByRole("button", { name: "Open my cAdtree home" }));
  assert.deepEqual([start, open, returns], [1, 1, 0]);
});

test("Learn respects the homepage busy state while remembered-home actions still work", () => {
  let returns = 0;
  const remembered = { name: "Cadtree", homeId: "home-test", rootHandle: nativeDirectory(new InMemoryFileSystemAdapter("Cadtree")) };
  const props = { remembered, busy: true, onStart: () => {}, onOpen: () => {}, onReturn: () => returns++ };
  const ui = render(<HomeWelcome {...props} />);
  for (const button of ui.getAllByRole("button", { name: "Start tutorial" })) {
    assert.equal((button as HTMLButtonElement).disabled, true);
    fireEvent.click(button);
  }
  assert.equal(ui.queryByRole("dialog"), null);
  ui.rerender(<HomeWelcome {...props} busy={false} />);
  fireEvent.click(ui.getByRole("button", { name: "Return to Cadtree" }));
  assert.equal(returns, 1);
});
