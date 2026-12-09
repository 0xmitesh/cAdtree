// Order matters: Testing Library reads the DOM globals when it is first imported.
import "./dom-globals";
import { configure } from "@testing-library/react";
// A loaded machine can take several seconds to render; the 1s default makes waits flaky.
configure({ asyncUtilTimeout: 5000 });
import { installGlobalTestAuth } from "./test-auth";
installGlobalTestAuth();
// The quiet background refresh waits seconds in the app; tests shorten it (see useAutoRefresh).
import { autoRefreshTiming } from "../src/app/useAutoRefresh";
Object.assign(autoRefreshTiming, { debounceMs: 20, minIntervalMs: 0, retryMs: 20 });
