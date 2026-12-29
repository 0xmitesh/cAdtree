import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render, within } from "@testing-library/react";
import { HomeWelcome } from "./HomeWelcome";
import { TutorialViewerModal } from "./TutorialViewerModal";
import { START_WITH_CADTREE } from "../tutorials/catalog";
import { BROWSER_SUPPORT, folderAccessBlock } from "../utils/folder-access";

const welcome = () => render(<HomeWelcome remembered={null} busy={false} onStart={() => {}} onOpen={() => {}} onReturn={() => {}} />);

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "showDirectoryPicker");
});

test("a supported browser gets one quiet line about browsers and no notice", () => {
  Object.assign(window, { showDirectoryPicker: async () => {} });
  assert.equal(folderAccessBlock(), undefined);
  const ui = welcome();
  assert.equal(ui.getByText(BROWSER_SUPPORT).className, "welcome-browser-note");
  assert.equal(ui.queryByRole("note", { name: "Browser support" }), null);
});

test("an unsupported browser gets a prominent notice above the home actions with the same reason the actions give", () => {
  const reason = folderAccessBlock();
  assert.match(reason!, /This browser cannot connect local folders/);
  const ui = welcome();
  const notice = ui.getByRole("note", { name: "Browser support" });
  assert.ok(within(notice).getByText("Folders can't be opened here"));
  assert.ok(within(notice).getByText(reason!));
  assert.ok(notice.compareDocumentPosition(ui.getByRole("button", { name: "Start my cAdtree home" })) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(ui.queryByText(BROWSER_SUPPORT), null, "the quiet line is not repeated");
});

for (const [name, property, value, expected] of [
  ["an insecure address", "isSecureContext", false, /requires HTTPS or localhost/],
  ["an embedded frame", "self", {}, /its own desktop Chrome or Edge tab/],
] as const) {
  test(`Chrome on ${name} is told what is missing, not that the browser is wrong`, () => {
    Object.assign(window, { showDirectoryPicker: async () => {} });
    const original = Object.getOwnPropertyDescriptor(window, property);
    Object.defineProperty(window, property, { configurable: true, get: () => value });
    try {
      const notice = welcome().getByRole("note", { name: "Browser support" });
      assert.ok(within(notice).getByText("Folders can't be opened here"));
      assert.ok(within(notice).getByText(expected));
      assert.doesNotMatch(notice.textContent!, /works only in/);
    } finally {
      if (original) Object.defineProperty(window, property, original);
      else Reflect.deleteProperty(window, property);
    }
  });
}

test("the first tutorial pane says which browsers work", async () => {
  const ui = render(<TutorialViewerModal tutorial={START_WITH_CADTREE} onClose={() => {}} />);
  assert.ok(await ui.findByText(`${BROWSER_SUPPORT} Safari and Firefox do not work.`));
});
