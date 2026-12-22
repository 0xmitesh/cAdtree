import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render } from "@testing-library/react";
import type { HomeRow, HomeStatus } from "../app/useHomes";
import type { RememberedHome } from "../engine/idb-store";
import { HomeWelcome } from "./HomeWelcome";

afterEach(cleanup);

const remembered = { name: "Cadtree" } as RememberedHome;
const row = (status: HomeStatus): HomeRow => ({
  entry: { key: "home", name: "Cadtree", rootHandle: { name: "Cadtree" } } as HomeRow["entry"],
  address: "D:\\Cadtree",
  status,
  connected: false,
  lastUsed: true,
});
const welcome = (status: HomeStatus) =>
  render(
    <HomeWelcome remembered={remembered} homeRows={[row(status)]} busy={false}
      onStart={() => {}} onOpen={() => {}} onReturn={() => {}} />,
  );

test("Welcome: says the browser may ask for permission before Return, when the last home needs it", () => {
  const ui = welcome("needs-access");
  const button = ui.getByRole("button", { name: "Return to Cadtree" });
  const hint = document.getElementById(button.getAttribute("aria-describedby")!)!;
  assert.match(hint.textContent!, /browser may ask before cAdtree can view and edit files in this folder\. Allow it/);
});

test("Welcome: no permission line when the browser already allows the folder", () => {
  const ui = welcome("ready");
  assert.equal(ui.queryByText(/browser may ask/), null);
  assert.equal(ui.getByRole("button", { name: "Return to Cadtree" }).getAttribute("aria-describedby"), null);
});
