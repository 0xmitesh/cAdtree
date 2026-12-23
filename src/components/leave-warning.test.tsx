import "../../tests/dom";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render } from "@testing-library/react";
import App from "../App";
import { withProjectWriterLock } from "../engine/locks";

afterEach(cleanup);

/** True when the browser would ask before closing or reloading the tab. */
const asksBeforeLeaving = () => {
  const event = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const heldWrite = (id: string, options?: { leaveWarning?: boolean }) => {
  let finish!: (error?: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    finish = (error) => (error ? reject(error) : resolve());
  });
  return { finish, settled: withProjectWriterLock(id, () => done, options) };
};

test("closing the tab asks first while a write is running or queued, and only then", async () => {
  render(<App />);
  assert.equal(asksBeforeLeaving(), false);

  const first = heldWrite("leave-warning");
  assert.equal(asksBeforeLeaving(), true);
  const queued = heldWrite("leave-warning");
  first.finish();
  await first.settled;
  assert.equal(asksBeforeLeaving(), true, "the queued write has not finished");
  queued.finish(new Error("Disk refused"));
  await assert.rejects(queued.settled, /Disk refused/);
  assert.equal(asksBeforeLeaving(), false, "a failed write is over too");
});

test("derived files and browser-only lists never ask", async () => {
  render(<App />);
  const derived = heldWrite("leave-warning-derived", { leaveWarning: false });
  assert.equal(asksBeforeLeaving(), false);
  derived.finish();
  await derived.settled;
});
