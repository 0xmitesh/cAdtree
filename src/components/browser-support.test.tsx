import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render, within } from "@testing-library/react";
import { HomeWelcome } from "./HomeWelcome";
import { TutorialViewerModal } from "./TutorialViewerModal";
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
  assert.ok(within(notice).getByText(BROWSER_SUPPORT));
  assert.ok(within(notice).getByText(reason!));
  assert.ok(notice.compareDocumentPosition(ui.getByRole("button", { name: "Start my Cadtree home" })) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(ui.getAllByText(BROWSER_SUPPORT).length, 1, "the quiet line is not repeated");
});

test("the first tutorial pane says which browsers work", () => {
  const ui = render(<TutorialViewerModal onClose={() => {}} />);
  assert.ok(ui.getByText(`${BROWSER_SUPPORT} Safari and Firefox do not work.`));
});
