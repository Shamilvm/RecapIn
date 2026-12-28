import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs the real Vercel build command on a copy of the site.
function build(keys) {
  const dir = mkdtempSync(join(tmpdir(), 'recapin-'));
  try {
    for (const f of ['index.html', 'assets']) cpSync(new URL(`../${f}`, import.meta.url), join(dir, f), { recursive: true });
    const { buildCommand } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    execFileSync('sh', ['-c', buildCommand], { cwd: dir, env: { PATH: process.env.PATH, ...keys }, stdio: 'pipe' });
    return readFileSync(join(dir, 'dist/index.html'), 'utf8');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('without keys the page is published unchanged, with sign-in off', () => {
  for (const keys of [{}, { LINKEDIN_CLIENT_ID: 'a' }, { LINKEDIN_CLIENT_SECRET: 'b' }]) assert.equal(build(keys), source);
});
test('with keys only the html tag changes, so the rule that hides the button stays off', () => {
  const page = build({ LINKEDIN_CLIENT_ID: 'a', LINKEDIN_CLIENT_SECRET: 'b' });
  assert.match(page, /<html[^>]* data-signin="on">/);
  assert.match(page, /\[data-signin="?off"?\] \.signin/);
  assert.equal(page.replace('data-signin="on"', 'data-signin="off"'), source);
});
