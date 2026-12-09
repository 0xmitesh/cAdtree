/**
 * Lazy Google Identity Services (GIS) token-model adapter for optional Google Drive backup.
 *
 * Security & privacy rules:
 * - Scope is strictly `drive.file` (non-sensitive; only files/folders cAdtree creates).
 * - GIS script (`https://accounts.google.com/gsi/client`) is loaded ONLY when the user opens
 *   Backup or clicks Connect Google Drive, never on app startup.
 * - The OAuth access token is kept strictly in memory (never localStorage, sessionStorage, or
 *   IndexedDB). On expiry, re-request from a user click.
 * - On sign-out, clear the token and abort active uploads.
 */

import { GOOGLE_DRIVE_FILE_SCOPE, readGoogleDriveClientId } from "./google-drive-config";

export const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";

export interface DriveAuthState {
  connected: boolean;
  expiresAt: number | null;
}

export interface DriveAuthAdapter {
  unavailable?: boolean;
  getState(): DriveAuthState;
  subscribe(listener: (state: DriveAuthState) => void): () => void;
  preload?(): void;
  connect(options?: {
    loginHint?: string;
    prompt?: "" | "consent" | "select_account";
  }): Promise<string>;
  getAccessToken(): string | null;
  invalidateToken(): void;
  disconnect(): Promise<void>;
}

export class DriveAuthCancelledError extends Error {
  readonly cancelled = true;
  constructor(message = "Google Drive connection was cancelled.") {
    super(message);
    this.name = "DriveAuthCancelledError";
  }
}

export class DriveTokenExpiredError extends Error {
  constructor(
    message = "Your Google Drive connection expired. Click Connect Google Drive to continue.",
  ) {
    super(message);
    this.name = "DriveTokenExpiredError";
  }
}

export class DriveOfflineError extends Error {
  constructor(
    message = "Google Drive backup needs an internet connection. Your local files are unchanged; check your connection and try again.",
  ) {
    super(message);
    this.name = "DriveOfflineError";
  }
}

export class DriveAuthUnavailableError extends Error {
  constructor(
    message = "Google Drive connection isn't available right now. Check your connection and try again.",
  ) {
    super(message);
    this.name = "DriveAuthUnavailableError";
  }
}

export function isDriveAuthCancelled(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof DriveAuthCancelledError) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  return false;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
  scope?: string;
}

interface GisErrorResponse {
  type?: string;
  message?: string;
}

export interface GisOAuth2Namespace {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: GisErrorResponse) => void;
  }): {
    requestAccessToken(overrideConfig?: {
      prompt?: string;
      login_hint?: string;
    }): void;
  };
  revoke?(token: string, done?: () => void): void;
}

function getLoadedGisOAuth2(): GisOAuth2Namespace | null {
  const g = globalThis as { google?: { accounts?: { oauth2?: GisOAuth2Namespace } } };
  return g.google?.accounts?.oauth2 ?? null;
}

let gisLoadPromise: Promise<GisOAuth2Namespace> | null = null;

export function loadGisOAuth2(): Promise<GisOAuth2Namespace> {
  const existing = getLoadedGisOAuth2();
  if (existing) return Promise.resolve(existing);
  if (typeof document === "undefined") {
    return Promise.reject(new DriveAuthUnavailableError());
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return Promise.reject(new DriveOfflineError());
  }
  if (!gisLoadPromise) {
    gisLoadPromise = new Promise<GisOAuth2Namespace>((resolve, reject) => {
      const existingScript = document.querySelector<HTMLScriptElement>(
        `script[src="${GIS_SCRIPT_URL}"]`,
      );
      const finish = () => {
        const oauth2 = getLoadedGisOAuth2();
        if (oauth2) {
          resolve(oauth2);
        } else {
          gisLoadPromise = null;
          reject(new DriveAuthUnavailableError("Google Identity Services did not initialize."));
        }
      };
      const fail = () => {
        gisLoadPromise = null;
        reject(
          typeof navigator !== "undefined" && navigator.onLine === false
            ? new DriveOfflineError()
            : new DriveAuthUnavailableError(
                "Could not load Google Drive sign-in. Check your connection and try again.",
              ),
        );
      };
      if (existingScript) {
        if (getLoadedGisOAuth2()) {
          finish();
          return;
        }
        existingScript.addEventListener("load", finish, { once: true });
        existingScript.addEventListener("error", fail, { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.addEventListener("load", finish, { once: true });
      script.addEventListener("error", fail, { once: true });
      document.head.appendChild(script);
    });
  }
  return gisLoadPromise;
}

/** Safety margin subtracted from GIS expires_in so we never start a request with an about-to-expire token. */
const EXPIRY_MARGIN_MS = 30_000;

export function createLazyDriveAuthAdapter(
  clientId: string,
  loadOAuth2: () => Promise<GisOAuth2Namespace> = loadGisOAuth2,
  now: () => number = () => Date.now(),
): DriveAuthAdapter {
  let accessToken: string | null = null;
  let expiresAt: number | null = null;
  const listeners = new Set<(state: DriveAuthState) => void>();

  const snapshot = (): DriveAuthState => {
    if (accessToken && expiresAt !== null && now() >= expiresAt - EXPIRY_MARGIN_MS) {
      accessToken = null;
      expiresAt = null;
    }
    return { connected: accessToken !== null, expiresAt };
  };

  const publish = () => {
    const state = snapshot();
    for (const listener of [...listeners]) listener(state);
  };

  const clearInMemory = () => {
    const hadToken = accessToken !== null || expiresAt !== null;
    accessToken = null;
    expiresAt = null;
    if (hadToken) publish();
  };

  return {
    getState: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => {
        listeners.delete(listener);
      };
    },
    preload() {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      void loadOAuth2().catch(() => {});
    },
    getAccessToken() {
      const had = accessToken !== null;
      const state = snapshot();
      if (had && !state.connected) {
        for (const listener of [...listeners]) listener(state);
      }
      return state.connected ? accessToken : null;
    },
    invalidateToken() {
      clearInMemory();
    },
    async connect(options) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new DriveOfflineError();
      }
      const oauth2 = await loadOAuth2();
      return await new Promise<string>((resolve, reject) => {
        let settled = false;
        const tokenClient = oauth2.initTokenClient({
          client_id: clientId,
          scope: GOOGLE_DRIVE_FILE_SCOPE,
          callback: (response) => {
            if (settled) return;
            settled = true;
            if (response.error) {
              if (
                response.error === "access_denied" ||
                response.error === "popup_closed_by_user" ||
                response.error === "interaction_required"
              ) {
                reject(new DriveAuthCancelledError());
              } else {
                reject(
                  new DriveAuthUnavailableError(
                    response.error_description ||
                      `Google Drive authorization failed (${response.error}).`,
                  ),
                );
              }
              return;
            }
            if (!response.access_token) {
              reject(new DriveAuthUnavailableError("No access token returned by Google."));
              return;
            }
            const grantedScopes = (response.scope ?? "")
              .split(/\s+/)
              .map((s) => s.trim())
              .filter(Boolean);
            const hasDriveFile = grantedScopes.includes(GOOGLE_DRIVE_FILE_SCOPE);
            const hasBroaderDriveScope = grantedScopes.some(
              (s) =>
                s !== GOOGLE_DRIVE_FILE_SCOPE &&
                s.startsWith("https://www.googleapis.com/auth/drive"),
            );
            if (!hasDriveFile || hasBroaderDriveScope) {
              try {
                oauth2.revoke?.(response.access_token, () => {});
              } catch {
                /* best-effort cleanup of unusable token */
              }
              reject(
                new DriveAuthUnavailableError(
                  hasBroaderDriveScope
                    ? "Google returned a broader Drive permission than cAdtree allows. Reconnect allowing access only to cAdtree's Drive files."
                    : "Google Drive permission was not granted for cAdtree files. Connect again and allow access to continue.",
                ),
              );
              return;
            }
            const ttlMs =
              typeof response.expires_in === "number" && response.expires_in > 0
                ? response.expires_in * 1000
                : 3600 * 1000;
            accessToken = response.access_token;
            expiresAt = now() + ttlMs;
            publish();
            resolve(accessToken);
          },
          error_callback: (err) => {
            if (settled) return;
            settled = true;
            if (err.type === "popup_closed" || err.type === "popup_failed_to_open") {
              reject(
                new DriveAuthCancelledError(
                  err.type === "popup_failed_to_open"
                    ? "Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again."
                    : "Google Drive connection was cancelled.",
                ),
              );
              return;
            }
            reject(
              new DriveAuthUnavailableError(
                err.message || "Google Drive authorization failed.",
              ),
            );
          },
        });
        tokenClient.requestAccessToken({
          prompt: options?.prompt ?? "",
          ...(options?.loginHint ? { login_hint: options.loginHint } : {}),
        });
      });
    },
    async disconnect() {
      const tokenToRevoke = accessToken;
      clearInMemory();
      if (tokenToRevoke) {
        try {
          const oauth2 = getLoadedGisOAuth2();
          if (oauth2?.revoke) {
            await new Promise<void>((resolve) => {
              oauth2.revoke!(tokenToRevoke, () => resolve());
            });
          }
        } catch {
          // Best-effort revocation; local memory token is already cleared.
        }
      }
    },
  };
}

export function createUnavailableDriveAuthAdapter(): DriveAuthAdapter {
  const disconnected: DriveAuthState = { connected: false, expiresAt: null };
  return {
    unavailable: true,
    getState: () => disconnected,
    subscribe(listener) {
      listener(disconnected);
      return () => {};
    },
    getAccessToken: () => null,
    invalidateToken() {},
    async connect(): Promise<never> {
      throw new DriveAuthUnavailableError("Google Drive backup is not configured in this build.");
    },
    async disconnect() {},
  };
}

export function resolveDriveAuthAdapter(explicit?: DriveAuthAdapter): DriveAuthAdapter {
  if (explicit) return explicit;
  if (!import.meta.env?.PROD) {
    const testAdapter = (
      globalThis as { __CADTREE_TEST_DRIVE_AUTH__?: DriveAuthAdapter }
    ).__CADTREE_TEST_DRIVE_AUTH__;
    if (testAdapter) return testAdapter;
  }
  const clientId = readGoogleDriveClientId();
  return clientId ? createLazyDriveAuthAdapter(clientId) : createUnavailableDriveAuthAdapter();
}
