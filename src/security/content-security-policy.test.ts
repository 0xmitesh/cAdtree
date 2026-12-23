import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import viteConfig from '../../vite.config';
import { contentSecurityPolicy, contentSecurityPolicyPlugin } from './content-security-policy';

const directives = (policy: string) =>
  Object.fromEntries(
    policy.split(';').map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources.join(' ')];
    }),
  );

const firebase = {
  VITE_FIREBASE_API_KEY: 'key',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo',
  VITE_FIREBASE_APP_ID: 'app',
};

async function pluginNames(command: 'build' | 'serve') {
  const config = await viteConfig({ command, mode: command === 'build' ? 'production' : 'development' });
  return (config.plugins ?? []).flat().map((plugin) => (plugin as { name?: string } | null)?.name);
}

test('the build sets a content security policy and the dev server does not', async () => {
  assert.ok((await pluginNames('build')).includes('cadtree-content-security-policy'));
  assert.ok(!(await pluginNames('serve')).includes('cadtree-content-security-policy'));
});

test('without sign-in or Drive backup the page may load only its own files and contact nothing', () => {
  assert.deepEqual(directives(contentSecurityPolicy({})), {
    'default-src': "'none'",
    'script-src': "'self'",
    'style-src': "'self'",
    'img-src': "'self' data:",
    'worker-src': "'none'",
    'base-uri': "'none'",
    'form-action': "'none'",
  });
});

test('Google addresses are allowed only for the features the build offers', () => {
  const signIn = directives(contentSecurityPolicy(firebase));
  assert.equal(signIn['script-src'], "'self' https://apis.google.com");
  assert.equal(signIn['frame-src'], 'https://demo.firebaseapp.com');
  assert.equal(
    signIn['connect-src'],
    'https://identitytoolkit.googleapis.com https://securetoken.googleapis.com',
  );
  assert.equal(signIn['style-src'], "'self'");

  const drive = directives(contentSecurityPolicy({ VITE_GOOGLE_OAUTH_CLIENT_ID: 'client' }));
  assert.equal(drive['script-src'], "'self' https://accounts.google.com/gsi/client");
  assert.equal(drive['style-src'], "'self' https://accounts.google.com/gsi/style");
  assert.equal(drive['frame-src'], 'https://accounts.google.com/gsi/');
  assert.equal(
    drive['connect-src'],
    'https://accounts.google.com/gsi/ https://oauth2.googleapis.com/revoke https://www.googleapis.com',
  );

  const both = contentSecurityPolicy({ ...firebase, VITE_GOOGLE_OAUTH_CLIENT_ID: 'client' });
  assert.doesNotMatch(both, /unsafe|\*/);
});

test('a sign-in domain that is not a plain host name stops the build', () => {
  assert.throws(
    () => contentSecurityPolicy({ ...firebase, VITE_FIREBASE_AUTH_DOMAIN: "demo.app; script-src *" }),
    /VITE_FIREBASE_AUTH_DOMAIN/,
  );
});

test('the policy sits right after the charset, ahead of everything it has to cover', async () => {
  const page = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const transform = contentSecurityPolicyPlugin({}).transformIndexHtml as (html: string) => string;
  assert.match(
    transform(page),
    /<head>\s*<meta charset="UTF-8" \/>\s*<meta http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*">/,
  );
  assert.throws(() => transform('<html><head></head></html>'), /charset/);
});
