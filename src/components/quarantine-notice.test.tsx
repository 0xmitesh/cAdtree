import test from "node:test";
import assert from "node:assert/strict";
import { quarantineNotice } from "../utils/quarantine-notice";

test("quarantineNotice is empty when nothing was set aside", () => {
  assert.equal(quarantineNotice(0), "");
});

test("quarantineNotice says one damaged copy was set aside and nothing was lost", () => {
  assert.equal(
    quarantineNotice(1),
    "A damaged copy of a file was set aside in the saved versions folder. Nothing was lost.",
  );
});

test("quarantineNotice counts several damaged copies", () => {
  assert.match(quarantineNotice(3), /^3 damaged copies of files were set aside .* Nothing was lost\.$/);
});
