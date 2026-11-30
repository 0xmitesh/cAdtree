import "../../tests/dom";
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { useState } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { AppNotices, statusBannerAutoDismissMs } from "../app/AppNotices";
import type { StatusBanner } from "../app/types";

// jsdom reports a hidden page, which pauses the notice; these tests look at a visible one.
Object.defineProperty(document, "hidden", { configurable: true, get: () => false });

afterEach(() => {
  cleanup();
  mock.timers.reset();
});

function Harness({ banner, projectView = true }: { banner: StatusBanner; projectView?: boolean }) {
  const [statusBanner, setStatusBanner] = useState<StatusBanner | null>(banner);
  return (
    <AppNotices
      progress={null}
      isVerifyingAll={false}
      isScanning={false}
      activeTab="history"
      statusBanner={statusBanner}
      setStatusBanner={setStatusBanner}
      bannerScope="project"
      projectView={projectView}
      busy={false}
      vaultState={null}
      managedBlockReason={undefined}
      missingConnections={[]}
      navigate={() => {}}
      onCancelOperation={() => {}}
      onReattachWorkingFolder={() => {}}
    />
  );
}
const dock = (ui: ReturnType<typeof render>) => ui.container.querySelector(".app-status-feedback");
const tick = (ms: number) => act(() => mock.timers.tick(ms));

test("A success notice is docked in the page flow and fades out on its own after its reading time", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const banner: StatusBanner = { type: "success", message: "Saved as V3." };
  const ui = render(<Harness banner={banner} />);
  assert.ok(dock(ui));
  assert.equal(ui.getByRole("status").textContent, "Saved as V3.");
  const stay = statusBannerAutoDismissMs(banner, true)!;
  assert.equal(stay, 6000, "a short notice stays the minimum reading time");
  tick(stay - 1);
  assert.equal(dock(ui)!.classList.contains("leaving"), false);
  tick(1);
  assert.equal(dock(ui)!.classList.contains("leaving"), true, "it collapses before it is removed");
  tick(300);
  assert.ok(!dock(ui));
});

test("A longer info notice stays longer, capped at 20 seconds", () => {
  assert.equal(statusBannerAutoDismissMs({ type: "info", message: "x".repeat(200) }, true), 12000);
  assert.equal(statusBannerAutoDismissMs({ type: "info", message: "x".repeat(1000) }, true), 20000);
});

test("Errors and notices with a button stay until closed", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const error = render(<Harness banner={{ type: "error", message: "Could not save." }} />);
  tick(60_000);
  assert.ok(dock(error));
  fireEvent.click(error.getByRole("button", { name: "Dismiss message" }));
  assert.ok(!dock(error));
  cleanup();
  const action = render(
    <Harness banner={{ type: "success", message: "Saved as V4.", action: { label: "Bring back V3", run: () => {} } }} />,
  );
  tick(60_000);
  assert.ok(action.getByRole("button", { name: "Bring back V3" }));
  assert.equal(statusBannerAutoDismissMs({ type: "success", message: "m", action: { label: "a", run: () => {} } }, true), null);
  // Outside a project the action button is not shown, so nothing waits for it.
  assert.equal(statusBannerAutoDismissMs({ type: "success", message: "m", action: { label: "a", run: () => {} } }, false), 6000);
});

test("Pointing at or focusing a fading notice pauses it; leaving restarts the full reading time", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const ui = render(<Harness banner={{ type: "info", message: "Hid Lightweight bracket." }} />);
  tick(5000);
  fireEvent.mouseEnter(dock(ui)!);
  tick(60_000);
  assert.ok(dock(ui));
  fireEvent.mouseLeave(dock(ui)!);
  const close = ui.getByRole("button", { name: "Dismiss message" }) as HTMLButtonElement;
  act(() => close.focus());
  tick(60_000);
  assert.ok(dock(ui), "keyboard focus inside keeps it too");
  act(() => close.blur());
  tick(5999);
  assert.ok(dock(ui));
  tick(1);
  tick(300);
  assert.ok(!dock(ui));
});
