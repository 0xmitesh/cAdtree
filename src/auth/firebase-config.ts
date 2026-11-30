/**
 * The Firebase web configuration for the optional sign-in.
 *
 * No configuration is committed to the repository. It comes only from the `VITE_FIREBASE_*`
 * environment variables at build or dev-server time (see `.env.example`). When any of them is
 * missing, sign-in is not offered and Firebase is never loaded; everything else works locally.
 */

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

type Env = Record<string, string | boolean | undefined>;

const KEYS: Record<keyof FirebaseWebConfig, string> = {
  apiKey: "VITE_FIREBASE_API_KEY",
  authDomain: "VITE_FIREBASE_AUTH_DOMAIN",
  projectId: "VITE_FIREBASE_PROJECT_ID",
  appId: "VITE_FIREBASE_APP_ID",
};

function viteEnv(): Env {
  // Vite replaces import.meta.env at build time; plain Node (the unit tests) has none.
  return (import.meta.env as Env | undefined) ?? {};
}

/** The configuration, or null when it is missing or incomplete. */
export function readFirebaseConfig(env: Env = viteEnv()): FirebaseWebConfig | null {
  const config = {} as FirebaseWebConfig;
  for (const [field, name] of Object.entries(KEYS) as [keyof FirebaseWebConfig, string][]) {
    const value = env[name];
    if (typeof value !== "string" || !value.trim()) return null;
    config[field] = value.trim();
  }
  return config;
}

export function isSignInConfigured(env?: Env): boolean {
  return readFirebaseConfig(env) !== null;
}
