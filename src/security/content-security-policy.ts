import type { Plugin } from 'vite';
import { readFirebaseConfig } from '../auth/firebase-config.ts';
import { readGoogleDriveClientId } from '../backup/google-drive-config.ts';

/**
 * The content security policy of the built app: everything is refused unless it is listed
 * here. Google addresses are listed only when the build offers the feature that needs them.
 * A new kind of resource (a font, a worker, a blob: image, another host) needs its own
 * entry, or the built app refuses it while the dev server still allows it.
 */

type Env = Record<string, string | boolean | undefined>;

export function contentSecurityPolicy(env: Env): string {
  const signIn = readFirebaseConfig(env);
  const drive = readGoogleDriveClientId(env) !== null;
  if (signIn && !/^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/i.test(signIn.authDomain)) {
    throw new Error(`VITE_FIREBASE_AUTH_DOMAIN must be a host name, not "${signIn.authDomain}".`);
  }

  const script = ["'self'"];
  const style = ["'self'"];
  const connect: string[] = [];
  const frame: string[] = [];
  if (signIn) {
    // Firebase sign-in: its popup helper, its hidden frame and its two account services.
    script.push('https://apis.google.com');
    frame.push(`https://${signIn.authDomain}`);
    connect.push('https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com');
  }
  if (drive) {
    // Google Identity Services (Drive permission) and the Drive API itself. Its script also
    // adds an inline stylesheet for Google's sign-in buttons. cAdtree shows none, so that
    // stylesheet stays refused (one console message) rather than allowing inline styles.
    script.push('https://accounts.google.com/gsi/client');
    style.push('https://accounts.google.com/gsi/style');
    frame.push('https://accounts.google.com/gsi/');
    connect.push(
      'https://accounts.google.com/gsi/',
      'https://oauth2.googleapis.com/revoke',
      'https://www.googleapis.com',
    );
  }

  return [
    ["default-src", "'none'"],
    ['script-src', ...script],
    ['style-src', ...style],
    ['img-src', "'self'", 'data:'],
    ...(connect.length ? [['connect-src', ...connect]] : []),
    ...(frame.length ? [['frame-src', ...frame]] : []),
    ['worker-src', "'none'"],
    // These two do not fall back to default-src.
    ['base-uri', "'none'"],
    ['form-action', "'none'"],
  ]
    .map((directive) => directive.join(' '))
    .join('; ');
}

/** Writes the policy into the built page. Build only: the dev server needs inline code. */
export function contentSecurityPolicyPlugin(env: Env): Plugin {
  const content = contentSecurityPolicy(env);
  return {
    name: 'cadtree-content-security-policy',
    apply: 'build',
    // Right after the charset: the policy covers only what comes after it, and the charset
    // has to stay within the first 1024 bytes of the page.
    transformIndexHtml(html: string) {
      const charset = /<meta charset="[^"]*"\s*\/?>/i;
      if (!charset.test(html)) throw new Error('index.html must declare its charset in a meta tag.');
      return html.replace(
        charset,
        (tag) => `${tag}\n    <meta http-equiv="Content-Security-Policy" content="${content}">`,
      );
    },
  };
}
