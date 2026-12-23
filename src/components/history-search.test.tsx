import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { HistoryRecoveryView } from "./HistoryRecoveryView";
import { scenarioState } from "../../tests/history-data";
import type { VaultState } from "../engine/types";

afterEach(cleanup);

/** Main has V1 to V6; the case Prototype starts from V2 and has V7 and V8. */
function searchable(): VaultState {
  const state = scenarioState("branches");
  for (const { manifest } of state.revisions) {
    manifest.summary = `Version ${manifest.displayNumber}`;
    manifest.notes = { problem: "", modification: "", observations: "" };
    manifest.fileNotes = [];
  }
  state.branches[1].name = "Lighter collar";
  state.branches[1].reason = "Try to save weight";
  state.revisions[1].manifest.summary = "Thicker flange";
  state.revisions[2].manifest.notes.problem = "The bearing seized during the soak test";
  state.revisions[3].manifest.notes.observations = "Looks fine";
  state.revisions[4].manifest.fileNotes = [
    { path: "Parts/Housing.SLDPRT", problem: "", modification: "Chamfer the bearing seat", observations: "" },
  ];
  return state;
}

function view(state: VaultState, extra: Partial<Parameters<typeof HistoryRecoveryView>[0]> = {}) {
  const ui = render(
    <HistoryRecoveryView
      vaultState={state}
      activeBranchId="branch-main"
      progress={null}
      statusBanner={null}
      onVerifySingleRevisionObjects={async () => {}}
      onCancelOperation={() => {}}
      {...extra}
    />,
  );
  const box = ui.getByRole("searchbox", { name: "Search versions and notes" });
  const type = (value: string) => fireEvent.change(box, { target: { value } });
  const results = () => {
    const list = ui.queryByRole("list", { name: "Search results" });
    return list ? within(list).getAllByRole("button").map((button) => button.textContent!) : [];
  };
  const open = (index: number) =>
    fireEvent.click(within(ui.getByRole("list", { name: "Search results" })).getAllByRole("button")[index]);
  const status = () => ui.container.querySelector(".history-search-status")!.textContent;
  const heading = () => ui.container.querySelector(".detail-header h2")!;
  return { ui, box, type, results, open, status, heading };
}

test("finds version names, reasons, file notes and design case names, newest first, and says which version", () => {
  const { type, results, status } = view(searchable());
  assert.deepEqual(results(), []);
  assert.equal(status(), "");

  type("BEARING");
  assert.equal(results().length, 2);
  assert.match(results()[0], /^V5 · Main.*Note on Parts\/Housing\.SLDPRT: Chamfer the bearing seat/);
  assert.match(results()[1], /^V3 · Main.*Why: The bearing seized during the soak test/);
  assert.equal(status(), "2 results");

  // Every word has to be there, in any of the fields of one version.
  type("soak seized");
  assert.equal(results().length, 1);
  type("soak chamfer");
  assert.deepEqual(results(), []);
  assert.equal(status(), "No match in version names, notes, reasons or case names.");

  type("flange");
  assert.match(results()[0], /^V2 · Main.*Thicker flange/);

  type("weight");
  assert.match(results()[0], /^Design case · opens V8, its latest version.*Lighter collar.*Why: Try to save weight/);

  // Main's own name is not something anyone wrote.
  type("main");
  assert.deepEqual(results(), []);
});

test("opening a result selects that version, shows where the words are and moves focus to it", () => {
  const { type, open, heading, ui, box } = view(searchable());
  type("soak");
  open(0);
  assert.equal(heading().textContent, "Version 3");
  assert.equal(document.activeElement, heading());
  assert.equal(ui.getByRole("button", { name: "Notes" }).getAttribute("aria-pressed"), "true");
  assert.match(ui.getByRole("complementary", { name: "Version details" }).textContent!, /soak test/);

  type("flange");
  open(0);
  assert.equal(heading().textContent, "Thicker flange");
  assert.equal(ui.getByRole("button", { name: "Changed files" }).getAttribute("aria-pressed"), "true");

  fireEvent.keyDown(box, { key: "Escape" });
  assert.equal((box as HTMLInputElement).value, "");
  assert.equal(ui.queryByRole("list", { name: "Search results" }), null);
});

test("a hidden case is found, marked, and shown in History when its result is opened", () => {
  const state = searchable();
  state.caseLifecycles = { prototype: { status: "archived", version: "1", sequence: 1 } };
  const shown: boolean[] = [];
  const { type, results, open } = view(state, {
    showHiddenCases: false,
    onShowHiddenCasesChange: (show) => shown.push(show),
  });
  type("version 8");
  assert.match(results()[0], /^V8 · Lighter collar · Hidden/);
  type("weight");
  assert.match(results()[0], /^Design case · Hidden/);
  open(0);
  assert.deepEqual(shown, [true]);
});

test("says which records were not searched, also when nothing matches", () => {
  const state = searchable();
  const damaged = state.revisions[3];
  damaged.integrityStatus = "corrupted";
  damaged.manifest.manifestPayloadSha256 = "";
  damaged.manifest.summary = "[DAMAGED MANIFEST — INVALID JSON]";
  state.corruptedRecords.push(
    { recordPath: "branches/20261029-090000-aaaaaa.json", reason: "Malformed case record" },
    { recordPath: "branches/prototype.ready.json", reason: "Bad marker" },
  );
  state.incompleteAttempts.push({
    id: "x",
    kind: "uncompleted_manifest",
    path: "revisions/x.manifest.json",
    detail: "",
  });
  const { type, results, status, ui } = view(state);
  assert.equal(ui.queryByText(/^Not searched:/), null);
  type("damaged");
  assert.deepEqual(results(), []);
  assert.equal(status(), "No match in what could be searched.");
  assert.match(
    ui.getByText(/^Not searched:/).textContent!,
    /^Not searched: V4 could not be read; 1 design case could not be read; 1 unfinished save is not part of History\. 1 other record is damaged\. See Settings, under Troubleshooting\./,
  );
});

const longNote = (text: string) => {
  const state = searchable();
  state.revisions[2].manifest.notes.problem = text;
  return state;
};
const shown = (ui: ReturnType<typeof view>["ui"]) =>
  ui.container.querySelector(".history-search-match")!.textContent!;

test("an excerpt never cuts a character in half", () => {
  // A surrogate pair, and a letter with a mark that has no single-character form, each across a place where the text is cut.
  const note = `${"\u{1F527}".repeat(60)} q\u0301 wrench ${"\u{1F527}".repeat(120)}`;
  for (const text of [note, `x${note}`, `${"q\u0301".repeat(60)}wrench${"q\u0301".repeat(120)}`]) {
    const { ui, type } = view(longNote(text));
    type("wrench");
    const excerpt = shown(ui);
    assert.match(excerpt, /wrench/);
    assert.doesNotMatch(excerpt, /\p{Surrogate}/u);
    assert.doesNotMatch(excerpt, /…\s*\p{Mark}|q(?!\p{Mark})/u);
    cleanup();
  }
});

test("an excerpt for several words shows each of them", () => {
  const { ui, type } = view(longNote(`alpha ${"x ".repeat(200)}middle ${"y ".repeat(200)}omega end`));
  type("omega alpha middle");
  const excerpt = shown(ui);
  assert.match(excerpt, /alpha.*…\s*.*middle.*…\s*.*omega end/);
  assert.ok(excerpt.length < 500, `${excerpt.length} characters`);
  assert.equal(ui.container.querySelectorAll(".history-search-match mark").length, 3);
});

test("Escape on a result clears the search and returns to the box", () => {
  const { ui, type, box } = view(searchable());
  type("flange");
  const result = within(ui.getByRole("list", { name: "Search results" })).getByRole("button");
  result.focus();
  fireEvent.keyDown(result, { key: "Escape" });
  assert.equal((box as HTMLInputElement).value, "");
  assert.equal(document.activeElement, box);
});
