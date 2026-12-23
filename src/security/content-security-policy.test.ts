import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, loadEnv } from 'vite';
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

test('a really built page carries the policy right after the charset, ahead of all it covers', async (t) => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const outDir = await mkdtemp(path.join(tmpdir(), 'cadtree-csp-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await build({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true, minify: false, reportCompressedSize: false },
  });
  const page = await readFile(path.join(outDir, 'index.html'), 'utf8');

  const policy = contentSecurityPolicy(loadEnv('production', root, 'VITE_'));
  const head = page.slice(page.indexOf('<head>') + '<head>'.length).trimStart();
  assert.ok(
    head.startsWith('<meta charset="UTF-8" />'),
    'the charset comes first',
  );
  assert.ok(
    head
      .slice('<meta charset="UTF-8" />'.length)
      .trimStart()
      .startsWith(`<meta http-equiv="Content-Security-Policy" content="${policy}">`),
    'the policy comes next',
  );
  assert.equal(page.match(/Content-Security-Policy/g)!.length, 1);
  // What the built page loads is what the policy allows: its own files and no inline code.
  const scripts = page.match(/<script\b[^>]*>/g)!;
  for (const tag of scripts) assert.match(tag, /\ssrc="\//);
  for (const [, url] of page.matchAll(/<link\b[^>]*\shref="([^"]*)"/g)) assert.match(url, /^(\/|data:)/);
  assert.doesNotMatch(page, /<style\b|\sstyle="|\son[a-z]+="/);
});

test('a page without a charset tag stops the build', () => {
  const transform = contentSecurityPolicyPlugin({}).transformIndexHtml as (html: string) => string;
  assert.throws(() => transform('<html><head></head></html>'), /charset/);
});
