import test from "node:test";
import assert from "node:assert/strict";
import { layoutTightRows, tightChipHeight, tightLabelHeight, type TightRowInput } from "./graph-tight-rows";
import { wrappedLineCount } from "./graph-text-fit";

const FONT = "12px monospace";
const row = (over: Partial<TightRowInput> = {}): TightRowInput => ({
  branchName: "Main",
  latest: false,
  needsAttention: false,
  title: "Refine housing clearance",
  date: "Oct 29, 2026, 2:54 PM",
  chips: [],
  chipRoom: 180,
  ...over,
});

test("text wraps at spaces and breaks a word wider than a line", () => {
  // No canvas in Node: 10px per character, so 100px holds 10 characters.
  assert.equal(wrappedLineCount("short", 100, FONT, 10), 1);
  assert.equal(wrappedLineCount("one two three", 100, FONT, 10), 2);
  assert.equal(wrappedLineCount("compensation", 100, FONT, 10), 2);
  assert.equal(wrappedLineCount("", 100, FONT, 10), 1);
});

test("a long case name makes its label and its chip taller, never cut", () => {
  const short = row();
  const long = row({ branchName: "Cost reduced variant with cast housing" });
  assert.ok(tightLabelHeight(long, 100) > tightLabelHeight(short, 100));
  const chip = (name: string) => tightChipHeight(row({ chips: [{ name, current: false }], chipRoom: 120 }));
  assert.ok(chip("Cost reduced variant with cast housing") > chip("Main"));
  assert.equal(tightChipHeight(row()), 0);
});

test("rows keep clear of each other and never go closer than the minimum step", () => {
  const rows = [
    row({ branchName: "Prototype for the client review", chips: [{ name: "Prototype for the client review", current: false }] }),
    row({ branchName: "Prototype for the client review" }),
    row({ chips: [{ name: "Main", current: true }], latest: true }),
    row({}),
  ];
  const { ys, heights, total } = layoutTightRows(rows, 100, 88, 76);
  for (let i = 1; i < ys.length; i++) {
    assert.ok(ys[i] - ys[i - 1] >= 88);
    // The label above ends before the next row's label (and chip) begins.
    const labelBottom = ys[i - 1] - 38 + heights[i - 1] - 8;
    const chipTop = ys[i] - 45 - tightChipHeight(rows[i]);
    const nextTop = rows[i].chips.length ? chipTop : ys[i] - 38;
    assert.ok(nextTop >= labelBottom, `row ${i} starts below the label above it`);
  }
  assert.ok(total >= ys[ys.length - 1]);
});
