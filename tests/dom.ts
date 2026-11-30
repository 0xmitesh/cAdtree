import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  HTMLDialogElement: dom.window.HTMLDialogElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
dom.window.HTMLElement.prototype.scrollTo = function () {};
// jsdom has no native top-layer implementation. Tests verify dialog content and callbacks.
dom.window.HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute("open", "");
};
dom.window.HTMLDialogElement.prototype.close = function () {
  this.removeAttribute("open");
};
import { installGlobalTestAuth } from "./test-auth";
installGlobalTestAuth();
// The quiet background refresh waits seconds in the app; tests shorten it (see useAutoRefresh).
import { autoRefreshTiming } from "../src/app/useAutoRefresh";
Object.assign(autoRefreshTiming, { debounceMs: 20, minIntervalMs: 0, retryMs: 20 });
// Load @testing-library/react only after jsdom globals are attached, and raise waitFor's default
// timeout from 1000ms so parallel tsx test workers don't flake under CPU load.
const { configure } = await import("@testing-library/react");
configure({ asyncUtilTimeout: 5000 });
