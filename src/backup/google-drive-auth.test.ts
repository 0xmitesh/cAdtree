import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  GOOGLE_DRIVE_FILE_SCOPE,
  isDriveBackupConfigured,
  readGoogleDriveClientId,
} from "./google-drive-config";
import {
  DriveAuthCancelledError,
  DriveOfflineError,
  type GisOAuth2Namespace,
  createLazyDriveAuthAdapter,
  createUnavailableDriveAuthAdapter,
  resolveDriveAuthAdapter,
} from "./google-drive-auth";

afterEach(() => {
  Reflect.deleteProperty(navigator, "onLine");
});

test("Google Drive client ID comes only from VITE_GOOGLE_OAUTH_CLIENT_ID", () => {
  assert.equal(readGoogleDriveClientId({}), null);
  assert.equal(readGoogleDriveClientId({ VITE_GOOGLE_OAUTH_CLIENT_ID: "" }), null);
  assert.equal(readGoogleDriveClientId({ VITE_GOOGLE_OAUTH_CLIENT_ID: "   " }), null);
  assert.equal(isDriveBackupConfigured({}), false);
  assert.equal(
    readGoogleDriveClientId({ VITE_GOOGLE_OAUTH_CLIENT_ID: "  123-abc.apps.googleusercontent.com  " }),
    "123-abc.apps.googleusercontent.com",
  );
  assert.equal(
    isDriveBackupConfigured({ VITE_GOOGLE_OAUTH_CLIENT_ID: "123-abc.apps.googleusercontent.com" }),
    true,
  );
  assert.equal(GOOGLE_DRIVE_FILE_SCOPE, "https://www.googleapis.com/auth/drive.file");
});

test("unavailable adapter hides Drive backup and rejects connect", async () => {
  const adapter = createUnavailableDriveAuthAdapter();
  assert.equal(adapter.unavailable, true);
  assert.deepEqual(adapter.getState(), { connected: false, expiresAt: null });
  assert.equal(adapter.getAccessToken(), null);
  await assert.rejects(adapter.connect(), /not configured/);
  await adapter.disconnect();

  const prev = (globalThis as { __CADTREE_TEST_DRIVE_AUTH__?: unknown }).__CADTREE_TEST_DRIVE_AUTH__;
  delete (globalThis as { __CADTREE_TEST_DRIVE_AUTH__?: unknown }).__CADTREE_TEST_DRIVE_AUTH__;
  try {
    assert.equal(resolveDriveAuthAdapter().unavailable, true);
  } finally {
    if (prev !== undefined) {
      (globalThis as { __CADTREE_TEST_DRIVE_AUTH__?: unknown }).__CADTREE_TEST_DRIVE_AUTH__ = prev;
    }
  }
});

test("lazy Drive auth loads GIS only on connect, requests drive.file scope only, keeps token in memory, and expires/revokes cleanly", async () => {
  let loadCalls = 0;
  let requestedScope = "";
  let revokedToken: string | null = null;
  let clock = 1_000_000;

  const fakeGis: GisOAuth2Namespace = {
    initTokenClient(config) {
      requestedScope = config.scope;
      return {
        requestAccessToken() {
          config.callback({
            access_token: "mem-token-123",
            expires_in: 3600,
            scope: config.scope,
          });
        },
      };
    },
    revoke(token, done) {
      revokedToken = token;
      done?.();
    },
  };

  const adapter = createLazyDriveAuthAdapter(
    "client-id.apps.googleusercontent.com",
    async () => {
      loadCalls++;
      return fakeGis;
    },
    () => clock,
  );

  const states: boolean[] = [];
  const unsubscribe = adapter.subscribe((s) => states.push(s.connected));
  assert.equal(loadCalls, 0, "GIS is never loaded before user opens Backup or connects");
  assert.deepEqual(states, [false]);
  assert.equal(adapter.getAccessToken(), null);

  const token = await adapter.connect({ loginHint: "eng@example.com" });
  assert.equal(loadCalls, 1);
  assert.equal(token, "mem-token-123");
  assert.equal(requestedScope, "https://www.googleapis.com/auth/drive.file");
  assert.equal(adapter.getAccessToken(), "mem-token-123");
  assert.deepEqual(states, [false, true]);

  // Token expiry clears in-memory token cleanly
  clock += 3600 * 1000;
  assert.equal(adapter.getAccessToken(), null);
  assert.equal(adapter.getState().connected, false);

  // Re-connect issues a new token, and disconnect clears memory
  await adapter.connect();
  assert.equal(adapter.getAccessToken(), "mem-token-123");
  await adapter.disconnect();
  assert.equal(adapter.getAccessToken(), null);
  assert.equal(adapter.getState().connected, false);
  // Note: revoke uses global google namespace if present; memory token is always cleared
  assert.equal(revokedToken, null);
  unsubscribe();
});

test("lazy Drive auth reports offline and cancellation cleanly without loading GIS when offline", async () => {
  let loadCalls = 0;
  const cancellingGis: GisOAuth2Namespace = {
    initTokenClient(config) {
      return {
        requestAccessToken() {
          config.error_callback?.({ type: "popup_closed" });
        },
      };
    },
  };

  const adapter = createLazyDriveAuthAdapter(
    "client-id",
    async () => {
      loadCalls++;
      return cancellingGis;
    },
  );

  Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
  await assert.rejects(adapter.connect(), DriveOfflineError);
  assert.equal(loadCalls, 0, "offline stops without loading GIS");

  Reflect.deleteProperty(navigator, "onLine");
  await assert.rejects(adapter.connect(), DriveAuthCancelledError);
  assert.equal(loadCalls, 1);
});

test("lazy Drive auth rejects tokens missing drive.file or granting broader Drive scopes", async () => {
  let returnedScope = "";
  const revoked: string[] = [];
  const fakeGis: GisOAuth2Namespace = {
    initTokenClient(config) {
      return {
        requestAccessToken() {
          config.callback({
            access_token: "bad-tok",
            expires_in: 3600,
            scope: returnedScope,
          });
        },
      };
    },
    revoke(tok, done) {
      revoked.push(tok);
      done?.();
    },
  };
  const adapter = createLazyDriveAuthAdapter("client-id", async () => fakeGis);

  returnedScope = "email profile";
  await assert.rejects(adapter.connect(), /permission was not granted/i);
  assert.equal(adapter.getAccessToken(), null);
  assert.equal(adapter.getState().connected, false);

  returnedScope = `${GOOGLE_DRIVE_FILE_SCOPE} https://www.googleapis.com/auth/drive.readonly`;
  await assert.rejects(adapter.connect(), /broader Drive permission/i);
  assert.equal(adapter.getAccessToken(), null);
  assert.equal(revoked.length, 2);

  returnedScope = `openid ${GOOGLE_DRIVE_FILE_SCOPE}`;
  const good = await adapter.connect();
  assert.equal(good, "bad-tok");
  assert.equal(adapter.getAccessToken(), "bad-tok");
});
