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

// Post now
const ID = '11111111-1111-4111-8111-111111111111', STATE = `post.${ID}.22222222-2222-4222-8222-222222222222`;
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const send = ({ state = STATE, cookie = `li_state=${STATE}`, origin = 'https://recap.example', cards = [PNG], text = 'Hi (all)\n\n@you' } = {}) => {
  const body = new FormData();
  body.set('code', 'c'); body.set('state', state); body.set('text', text); for (const c of cards) body.append('card', new Blob([c]));
  return handler.fetch(new Request('https://recap.example/auth/linkedin/post', { method: 'POST', body, headers: { host: 'recap.example', origin, cookie } }));
};
const linkedIn = (over = {}) => {
  globalThis.fetch = async (url, init) => {
    url = String(url); calls.push({ url, init });
    for (const [part, reply] of Object.entries(over)) if (url.includes(part)) return reply();
    if (url.includes('accessToken')) return Response.json({ access_token: 'test-token' });
    if (url.includes('userinfo')) return Response.json({ sub: 'abc' });
    if (url.includes('registerUpload')) return Response.json({ value: { asset: 'urn:li:digitalmediaAsset:1', uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { headers: {}, uploadUrl: 'https://upload.example/1' } } } });
    if (url.includes('ugcPosts')) return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:42' } });
    return new Response(null, { status: 201 });
  };
};

test('only Post now asks for permission to post', async () => {
  const q = new URL((await get('/auth/linkedin?post=' + ID)).headers.get('location')).searchParams;
  assert.equal(q.get('scope'), 'openid profile w_member_social');
  assert.ok(q.get('state').startsWith(`post.${ID}.`));
  const bad = new URL((await get('/auth/linkedin?post=x')).headers.get('location')).searchParams;
  assert.equal(bad.get('scope'), 'openid profile');
});
test('the posting pop-up waits for the card and does not use the code yet', async () => {
  const res = await get(`/auth/linkedin/callback?code=%3C/script%3E&state=${STATE}`, `li_state=${STATE}`), html = await res.text();
  assert.equal(calls.length, 0); assert.equal(html.match(/<\/script>/g).length, 1);
  assert.match(res.headers.get('content-security-policy'), /connect-src 'self'/);
});
test('refusing permission is reported to the post box, not the sign-in card', async () => {
  for (const [error, expected] of [['user_cancelled_authorize', 'cancelled'], ['unauthorized_scope_error', 'setup']]) {
    const res = await get(`/auth/linkedin/callback?error=${error}&state=${STATE}`, `li_state=${STATE}`);
    assert.match(await res.clone().text(), /'linkedin-post'/);
    assert.deepEqual(await result(res), { id: ID, result: { error: expected } });
  }
});
test('Post now uploads the card and publishes it with the text', async () => {
  linkedIn();
  const res = await send(), out = await res.text();
  assert.deepEqual(JSON.parse(out), { url: 'https://www.linkedin.com/feed/update/urn:li:share:42/' });
  assert.match(res.headers.get('set-cookie'), /li_state=;.*Max-Age=0/);
  const upload = calls.find(c => c.url.startsWith('https://upload.example')), made = JSON.parse(calls.at(-1).init.body);
  assert.equal(upload.init.method, 'PUT'); assert.deepEqual(new Uint8Array(upload.init.body), PNG);
  const content = made.specificContent['com.linkedin.ugc.ShareContent'];
  assert.equal(made.author, 'urn:li:person:abc'); assert.equal(content.shareCommentary.text, 'Hi (all)\n\n@you');
  assert.equal(content.media[0].media, 'urn:li:digitalmediaAsset:1');
});
test('posts from elsewhere, with the wrong state or a bad card never reach LinkedIn', async () => {
  linkedIn();
  for (const [bad, status] of [[{ origin: 'https://evil.example' }, 403], [{ cookie: 'x=1' }, 401], [{ state: 's', cookie: 'li_state=s' }, 401], [{ cards: [new Uint8Array(9)] }, 400], [{ cards: [PNG, new Uint8Array(9)] }, 400], [{ cards: [] }, 400], [{ cards: Array(10).fill(PNG) }, 400], [{ cards: [new Uint8Array(4.3e6)] }, 400], [{ text: 'a'.repeat(3001) }, 400]])
    assert.equal((await send(bad)).status, status);
  assert.equal(calls.length, 0);
});
test('a failed upload is never published, and an unclear answer is not called a failure', async () => {
  linkedIn({ 'upload.example': () => new Response(null, { status: 500 }) });
  assert.deepEqual(await (await send()).json(), { error: 'failed' });
  assert.ok(!calls.some(c => c.url.includes('ugcPosts')));
  linkedIn({ ugcPosts: () => new Response(null, { status: 422 }) });
  assert.deepEqual(await (await send()).json(), { error: 'failed' });
  linkedIn({ ugcPosts: () => { throw new Error('timeout'); } });
  assert.deepEqual(await (await send()).json(), { error: 'unsure' });
});
test('several cards go into one post, in the order they were chosen', async () => {
  linkedIn();
  const plain = globalThis.fetch; let n = 0;
  globalThis.fetch = async (url, init) => { // each image gets its own place, and the first upload finishes last
    if (String(url).includes('registerUpload')) { const i = ++n; return Response.json({ value: { asset: `asset-${i}`, uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { headers: {}, uploadUrl: `https://upload.example/${i}` } } } }); }
    if (String(url).endsWith('/1')) await new Promise(r => setTimeout(r, 30));
    return plain(url, init);
  };
  const JPG = new Uint8Array([255, 216, 255, 224, 2]);
  assert.equal((await send({ cards: [PNG, JPG, PNG] })).status, 200);
  const made = calls.filter(c => c.url.includes('ugcPosts'));
  assert.equal(made.length, 1);
  assert.deepEqual(JSON.parse(made[0].init.body).specificContent['com.linkedin.ugc.ShareContent'].media.map(m => m.media), ['asset-1', 'asset-2', 'asset-3']);
  assert.deepEqual(new Uint8Array(calls.find(c => c.url.endsWith('/2')).init.body), JPG);
});
