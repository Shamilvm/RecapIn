import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/linkedin.mjs';

const real = globalThis.fetch;
let calls, me, tokenStatus;
beforeEach(() => {
  process.env.LINKEDIN_CLIENT_ID = 'test-id'; process.env.LINKEDIN_CLIENT_SECRET = 'test-secret';
  calls = []; tokenStatus = 200; me = { name: 'Ada </script> Lovelace', picture: 'https://media.licdn.com/a.jpg' };
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('accessToken')) return Response.json({ access_token: 'test-token' }, { status: tokenStatus });
    if (String(url).includes('userinfo')) return Response.json(me);
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
  };
});
afterEach(() => { globalThis.fetch = real; });

// The function may see either the public address or the rewritten one.
const get = (path, cookie) => handler.fetch(new Request('https://recap.example' + path, { headers: { host: 'recap.example', ...(cookie && { cookie }) } }));
const result = async res => JSON.parse(/postMessage\((.*?)\);setTimeout/.exec(await res.text())[1]);

for (const base of ['/auth/linkedin', '/api/linkedin']) test(`start via ${base} redirects to LinkedIn with state and no email scope`, async () => {
  const res = await get(base), to = new URL(res.headers.get('location')), q = to.searchParams;
  assert.equal(res.status, 302); assert.equal(to.origin, 'https://www.linkedin.com');
  assert.equal(q.get('scope'), 'openid profile');
  assert.equal(q.get('redirect_uri'), 'https://recap.example/auth/linkedin/callback');
  assert.match(res.headers.get('set-cookie'), new RegExp(`li_state=${q.get('state')};.*HttpOnly; Secure; SameSite=Lax`));
});
for (const path of ['/auth/linkedin/callback', '/api/linkedin']) test(`callback via ${path} returns name and photo`, async () => {
  const res = await get(path + '?code=c&state=s', 'x=1; li_state=s');
  const html = await res.clone().text();
  assert.equal(html.match(/<\/script>/g).length, 1); // the name cannot break out of the script
  assert.deepEqual(await result(res), { name: me.name, photo: 'data:image/jpeg;base64,AQID' });
  assert.equal(calls[0].init.body.get('redirect_uri'), 'https://recap.example/auth/linkedin/callback');
  assert.doesNotMatch(html, /test-(token|secret)/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});
test('wrong or missing state is refused before contacting LinkedIn', async () => {
  for (const c of ['li_state=other', undefined]) assert.deepEqual(await result(await get('/auth/linkedin/callback?code=c&state=s', c)), { error: 'expired' });
  assert.equal(calls.length, 0);
});
test('cancelling is reported as cancelled', async () => {
  assert.deepEqual(await result(await get('/auth/linkedin/callback?error=user_cancelled_login&state=s', 'li_state=s')), { error: 'cancelled' });
});
test('a failed token exchange is reported', async () => {
  tokenStatus = 401;
  assert.deepEqual(await result(await get('/auth/linkedin/callback?code=c&state=s', 'li_state=s')), { error: 'failed' });
});
test('photos from other hosts are never fetched', async () => {
  me.picture = 'https://licdn.com.evil.example/a.jpg';
  assert.equal((await result(await get('/auth/linkedin/callback?code=c&state=s', 'li_state=s'))).photo, null);
  assert.equal(calls.length, 2);
});
test('missing keys are reported', async () => {
  delete process.env.LINKEDIN_CLIENT_SECRET;
  assert.deepEqual(await result(await get('/auth/linkedin')), { error: 'setup' });
});
