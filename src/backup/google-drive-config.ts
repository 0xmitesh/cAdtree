/**
 * Configuration for optional Google Drive backup (Google Identity Services).
 *
 * No client ID is committed to the repository. It comes only from `VITE_GOOGLE_OAUTH_CLIENT_ID`
 * at build or dev-server time (see `.env.example`). When missing or blank, the Drive backup
 * feature is hidden and Google Identity Services is never loaded.
 */

export const GOOGLE_DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

type Env = Record<string, string | boolean | undefined>;

function viteEnv(): Env {
  return (import.meta.env as Env | undefined) ?? {};
}

/** Reads the OAuth Web Client ID, or null when missing or blank. */
export function readGoogleDriveClientId(env: Env = viteEnv()): string | null {
  const value = env.VITE_GOOGLE_OAUTH_CLIENT_ID;
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim();
}

export function isDriveBackupConfigured(env?: Env): boolean {
  return readGoogleDriveClientId(env) !== null;
}
