import {
  createTestAuthController,
  DEFAULT_TEST_USER,
  SECOND_TEST_USER,
  type SignInOutcome,
} from "./test-auth";
import type { AccountUser, AuthSnapshot } from "../src/auth/firebase-auth";
import { autoRefreshTiming } from "../src/app/useAutoRefresh";
import { InMemoryDriveAdapter } from "../src/backup/drive-adapter";
import {
  DriveAuthCancelledError,
  DriveOfflineError,
  type DriveAuthAdapter,
  type DriveAuthState,
} from "../src/backup/google-drive-auth";

const STORAGE_KEY = "__cadtree_browser_test_auth__";
const OUTCOME_KEY = "__cadtree_browser_test_auth_outcome__";

function loadInitialSnapshot(): AuthSnapshot {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AuthSnapshot;
      if (typeof parsed.ready === "boolean") {
        return parsed;
      }
    }
  } catch {
    /* Fall back to signed-in test user */
  }
  return { ready: true, user: DEFAULT_TEST_USER };
}

function saveSnapshot(snapshot: AuthSnapshot) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* Ignore storage errors */
  }
}

const controller = createTestAuthController(loadInitialSnapshot());

try {
  const rawOutcome = window.sessionStorage.getItem(OUTCOME_KEY);
  if (rawOutcome) {
    controller.setSignInOutcome(JSON.parse(rawOutcome) as SignInOutcome);
  }
} catch {
  /* Ignore */
}

controller.adapter.subscribe((snapshot) => {
  saveSnapshot(snapshot);
});

(
  window as unknown as {
    __CADTREE_TEST_AUTH__?: typeof controller.adapter;
    __CADTREE_TEST_AUTH_CONTROL__?: {
      DEFAULT_TEST_USER: AccountUser;
      SECOND_TEST_USER: AccountUser;
      setUser(user: AccountUser | null): void;
      setPending(): void;
      setSignInOutcome(outcome: SignInOutcome): void;
      getSignInPayloads(): unknown[];
      getSignOutCount(): number;
      getState(): AuthSnapshot;
    };
  }
).__CADTREE_TEST_AUTH__ = controller.adapter;

(
  window as unknown as {
    __CADTREE_TEST_AUTH_CONTROL__?: unknown;
  }
).__CADTREE_TEST_AUTH_CONTROL__ = {
  DEFAULT_TEST_USER,
  SECOND_TEST_USER,
  setUser(user: AccountUser | null) {
    saveSnapshot({ ready: true, user });
    controller.setUser(user);
  },
  setPending() {
    saveSnapshot({ ready: false, user: null });
    controller.setPending();
  },
  setSignInOutcome(outcome: SignInOutcome) {
    try {
      window.sessionStorage.setItem(OUTCOME_KEY, JSON.stringify(outcome));
    } catch {
      /* Ignore */
    }
    controller.setSignInOutcome(outcome);
  },
  getSignInPayloads() {
    return controller.getSignInPayloads();
  },
  getSignOutCount() {
    return controller.getSignOutCount();
  },
  getState() {
    return controller.getState();
  },
};

// The quiet background refresh waits seconds in the app; browser tests shorten it (see useAutoRefresh).
Object.assign(autoRefreshTiming, { debounceMs: 50, minIntervalMs: 0, retryMs: 50 });

const TEST_DRIVE_KEY = "__cadtree_test_drive_enabled__";
const TEST_DRIVE_CONNECTED_KEY = "__cadtree_test_drive_connected__";

function installTestDriveBackup() {
  let enabled = false;
  try {
    enabled = window.sessionStorage.getItem(TEST_DRIVE_KEY) === "1";
  } catch {
    enabled = false;
  }
  if (!enabled) return;

  let connected = false;
  try {
    connected = window.sessionStorage.getItem(TEST_DRIVE_CONNECTED_KEY) === "1";
  } catch {
    connected = false;
  }

  let state: DriveAuthState = {
    connected,
    expiresAt: connected ? Date.now() + 3600_000 : null,
  };
  let token: string | null = connected ? "browser-test-drive-token" : null;
  let nextConnectOutcome: "success" | "cancel" | "offline" = "success";
  let connectCount = 0;
  let disconnectCount = 0;
  const listeners = new Set<(s: DriveAuthState) => void>();

  const publish = () => {
    try {
      window.sessionStorage.setItem(TEST_DRIVE_CONNECTED_KEY, state.connected ? "1" : "0");
    } catch {
      /* ignore */
    }
    for (const listener of [...listeners]) listener({ ...state });
  };

  const driveAuth: DriveAuthAdapter = {
    getState: () => ({ ...state }),
    subscribe(listener) {
      listeners.add(listener);
      listener({ ...state });
      return () => {
        listeners.delete(listener);
      };
    },
    preload() {},
    async connect() {
      if (nextConnectOutcome === "offline") throw new DriveOfflineError();
      if (nextConnectOutcome === "cancel") throw new DriveAuthCancelledError();
      connectCount++;
      token = `browser-test-drive-token-${connectCount}`;
      state = { connected: true, expiresAt: Date.now() + 3600_000 };
      publish();
      return token;
    },
    getAccessToken: () => token,
    invalidateToken() {
      token = null;
      state = { connected: false, expiresAt: null };
      publish();
    },
    async disconnect() {
      disconnectCount++;
      token = null;
      state = { connected: false, expiresAt: null };
      publish();
    },
  };

  const drive = new InMemoryDriveAdapter({
    onTokenExpired: () => driveAuth.invalidateToken(),
  });

  Object.assign(window, {
    __CADTREE_TEST_DRIVE_AUTH__: driveAuth,
    __CADTREE_TEST_DRIVE__: drive,
    __CADTREE_TEST_DRIVE_CONTROL__: {
      setConnected(value: boolean) {
        token = value ? "browser-test-drive-token" : null;
        state = { connected: value, expiresAt: value ? Date.now() + 3600_000 : null };
        publish();
      },
      setConnectOutcome(outcome: "success" | "cancel" | "offline") {
        nextConnectOutcome = outcome;
      },
      setDriveHooks(hooks: Parameters<InMemoryDriveAdapter["setHooks"]>[0]) {
        drive.setHooks(hooks);
      },
      getConnectCount: () => connectCount,
      getDisconnectCount: () => disconnectCount,
      getAccessToken: () => token,
      getUploadCalls: () => [...drive.uploadCalls],
    },
  });
}

installTestDriveBackup();
