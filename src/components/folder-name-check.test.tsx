import "../../tests/dom";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { FolderAddressDialog } from "./FolderAddressDialog";
import { mismatchedFolderName } from "../utils/folder-path";

afterEach(cleanup);

test("only a different last folder name is a mismatch", () => {
  assert.equal(mismatchedFolderName("D:\\Some Other Folder", "Cadtree"), "Some Other Folder");
  assert.equal(mismatchedFolderName("/Users/you/Designs", "Cadtree"), "Designs");
  assert.equal(mismatchedFolderName("\\\\server\\share\\Designs", "Cadtree"), "Designs");
  for (const same of ["D:\\Cadtree", '"D:\\cadtree\\"', "/Users/you/CADTREE/", "\\\\server\\share\\Cadtree"])
    assert.equal(mismatchedFolderName(same, "Cadtree"), null, same);
  // Nothing to compare: not an address yet, or a root without a folder name of its own.
  for (const unknown of ["", "Cadtree", "D:\\", "/", "\\\\server\\share"])
    assert.equal(mismatchedFolderName(unknown, "Cadtree"), null, unknown);
  // macOS may report the same name composed differently.
  assert.equal(mismatchedFolderName("/Users/you/Cafe\u0301", "Caf\u00e9"), null);
});

test("an address ending in another folder name is checked with the user before it is used", async () => {
  const saved: string[] = [];
  const ui = render(
    <FolderAddressDialog home folderName="Cadtree" onSave={async (p) => void saved.push(p)} onCancel={() => {}} />,
  );
  const type = (value: string) =>
    fireEvent.change(ui.getByRole("textbox", { name: "cAdtree home folder address" }), { target: { value } });
  const click = (name: string) => fireEvent.click(ui.getByRole("button", { name }));
  const text = () => ui.baseElement.textContent ?? "";

  type("D:\\Some Other Folder");
  assert.ok(!text().includes("This address ends in"), "no warning while typing");
  // The dialog can be taller than the window, so the notice has to scroll itself into view.
  const revealed: string[] = [];
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function () {
    revealed.push(this.textContent ?? "");
  };
  click("Complete setup");
  await waitFor(() =>
    assert.ok(text().includes("This address ends in \u201cSome Other Folder\u201d, but the folder you selected is \u201cCadtree\u201d.")),
  );
  assert.deepEqual(saved, []);
  HTMLElement.prototype.scrollIntoView = scroll;
  assert.ok(revealed.some((shown) => shown.includes("This address ends in")));

  // Editing the address withdraws the question; the new address is checked again.
  type("D:\\Another");
  assert.ok(!text().includes("This address ends in"));
  click("Complete setup");
  assert.deepEqual(saved, []);
  click("Use this address");
  await waitFor(() => assert.deepEqual(saved, ["D:\\Another"]));
});

test("a matching address is used at once", async () => {
  const saved: string[] = [];
  const ui = render(
    <FolderAddressDialog home folderName="Cadtree" onSave={async (p) => void saved.push(p)} onCancel={() => {}} />,
  );
  fireEvent.change(ui.getByRole("textbox", { name: "cAdtree home folder address" }), {
    target: { value: "D:\\Work\\cadtree" },
  });
  fireEvent.click(ui.getByRole("button", { name: "Complete setup" }));
  await waitFor(() => assert.deepEqual(saved, ["D:\\Work\\cadtree"]));
});
