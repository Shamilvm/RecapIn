// Optional "Sign in with LinkedIn" and "Post now". Stores nothing.
// Sign-in returns the member's name and photo to the page. Post now publishes the cards the member chose, as one post:
// the pop-up sends the cards with LinkedIn's one-time code, so the access token never leaves this function.
// Needs LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET in the Vercel project's environment variables.
// vercel.json sends /auth/linkedin, /auth/linkedin/callback and /auth/linkedin/post here.

const BASE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const POSTING = /^post\.([0-9a-f-]{36})\.[0-9a-f-]{36}$/;
const cookie = (value, age) => `li_state=${value}; Path=/auth/linkedin; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;

// The pop-up passes the result to the open page on the same site, then closes.
function finish(result, status = 200, postId) {
  const nonce = crypto.randomUUID(), data = JSON.stringify(postId ? { id: postId, result } : result).replace(/</g, '\\u003c');
  const html = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>LinkedIn sign-in</title><p>${result.error ? 'Sign-in did not finish.' : 'Signed in.'} You can close this window.</p>
<script nonce="${nonce}">const c=new BroadcastChannel('${postId ? 'linkedin-post' : 'linkedin-sign-in'}');c.postMessage(${data});setTimeout(()=>{c.close();window.close()},150)</script></html>`;
  return new Response(html, { status, headers: { ...BASE, 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': cookie('', 0), 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'` } });
}

// Shown after someone allows posting. It asks the open page for the cards, sends them here once and reports back.
function poster(id, code, state) {
  const nonce = crypto.randomUUID(), data = JSON.stringify({ id, code, state }).replace(/</g, '\\u003c');
  const html = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Posting to LinkedIn</title><p>Posting to LinkedIn. Keep this window open.</p>
<script nonce="${nonce}">const d=${data},c=new BroadcastChannel('linkedin-post');let sent=false;history.replaceState(null,'','/auth/linkedin/callback');
c.onmessage=async({data:m})=>{const cards=m.cards||(m.card?[m.card]:[]);if(sent||m.id!==d.id||!cards.length)return;sent=true;const f=new FormData();f.set('code',d.code);f.set('state',d.state);f.set('text',m.text);for(const k of cards)f.append('card',k);
let r;try{r=await(await fetch('/auth/linkedin/post',{method:'POST',body:f})).json()}catch{r={error:'unsure'}}
c.postMessage({id:d.id,result:r});document.querySelector('p').textContent=(r.url?'Posted.':'The post did not finish.')+' You can close this window.';setTimeout(()=>{c.close();window.close()},150)};
c.postMessage({id:d.id,ready:true})</script></html>`;
  return new Response(html, { headers: { ...BASE, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'` } });
}

const json = (result, status = 200) => Response.json(result, { status, headers: { ...BASE, 'Set-Cookie': cookie('', 0) } });
const savedState = req => /(?:^|;\s*)li_state=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1];

async function signIn(code, redirect) {
  const token = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: process.env.LINKEDIN_CLIENT_ID, client_secret: process.env.LINKEDIN_CLIENT_SECRET, redirect_uri: redirect })
  });
  if (!token.ok) throw new Error(`token ${token.status}`);
  const { access_token } = await token.json();
  const info = await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(8000) });
  if (!info.ok) throw new Error(`userinfo ${info.status}`);
  return { access_token, me: await info.json() };
}

async function post(req, redirect) {
  // Only our own pop-up may post, and only with the state from the sign-in it came from.
  if (req.headers.get('origin') !== new URL(redirect).origin) return json({ error: 'failed' }, 403);
  let form;
  try { form = await req.formData(); } catch { return json({ error: 'failed' }, 400); }
  const state = form.get('state'), saved = savedState(req);
  if (!saved || saved !== state || !POSTING.test(saved)) return json({ error: 'expired' }, 401);
  const cards = form.getAll('card'), text = form.get('text')?.toString().replace(/\r\n/g, '\n'); // forms send line breaks as CRLF
  if (typeof text !== 'string' || text.length > 3000 || !cards.length || cards.length > 9 || !cards.every(c => c instanceof Blob) || cards.reduce((n, c) => n + c.size, 0) > 4.2e6) return json({ error: 'failed' }, 400);
  const images = await Promise.all(cards.map(async c => Buffer.from(await c.arrayBuffer())));
  if (!images.every(b => /^(89504e470d0a1a0a|ffd8ff)/.test(b.subarray(0, 8).toString('hex')))) return json({ error: 'failed' }, 400); // PNG or JPEG

  let sending = false;
  try {
    const { access_token, me } = await signIn(String(form.get('code') || ''), redirect);
    const author = `urn:li:person:${me.sub}`;
    const call = (path, body) => fetch(`https://api.linkedin.com/v2/${path}`, {
      method: 'POST', signal: AbortSignal.timeout(10000), body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json', 'X-Restli-Protocol-Version': '2.0.0' }
    });
    const upload = async bytes => {
      const place = await call('assets?action=registerUpload', { registerUploadRequest: {
        recipes: ['urn:li:digitalmediaRecipe:feedshare-image'], owner: author,
        serviceRelationships: [{ relationshipType: 'OWNER', identifier: 'urn:li:userGeneratedContent' }]
      } });
      if (!place.ok) throw new Error(`register ${place.status}`);
      const { value } = await place.json();
      const { uploadUrl, headers } = value.uploadMechanism['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'];
      const sent = await fetch(uploadUrl, { method: 'PUT', signal: AbortSignal.timeout(20000), body: bytes, headers: { ...headers, Authorization: `Bearer ${access_token}` } });
      if (!sent.ok) throw new Error(`upload ${sent.status}`);
      return value.asset;
    };
    const assets = await Promise.all(images.map(upload)); // keeps the order they were chosen in
    sending = true;
    const made = await call('ugcPosts', {
      author, lifecycleState: 'PUBLISHED',
      specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text }, shareMediaCategory: 'IMAGE', media: assets.map(media => ({ status: 'READY', media })) } },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
    });
    if (made.status < 500) sending = false; // LinkedIn answered, so we know whether it posted
    if (!made.ok) throw new Error(`post ${made.status}`);
    const urn = made.headers.get('x-restli-id') || '';
    return json({ url: 'https://www.linkedin.com/feed/' + (/^urn:li:(share|ugcPost|activity):\d+$/.test(urn) ? `update/${urn}/` : '') });
  } catch (e) {
    console.error('LinkedIn post failed:', e.message); // status only, never tokens, text or member details
    return json({ error: sending ? 'unsure' : 'failed' }, 502);
  }
}

async function photo(address) {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || !/(^|\.)licdn\.com$/.test(url.hostname)) return null;
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length > 2e6 ? null : `data:${type};base64,${bytes.toString('base64')}`;
  } catch { return null; } // a missing photo should not stop the sign-in
}

async function handle(req) {
  const id = process.env.LINKEDIN_CLIENT_ID, secret = process.env.LINKEDIN_CLIENT_SECRET;
  const query = new URL(req.url, 'https://localhost').searchParams;
  const redirect = `https://${req.headers.get('x-forwarded-host') || req.headers.get('host')}/auth/linkedin/callback`;
  if (!id || !secret) return req.method === 'POST' ? json({ error: 'setup' }, 503) : finish({ error: 'setup' }, 503);
  if (req.method === 'POST') return post(req, redirect);

  // LinkedIn always comes back with a code or an error; anything else is a new sign-in.
  if (!query.has('code') && !query.has('error')) {
    const asked = `post.${query.get('post')}.${crypto.randomUUID()}`, posting = POSTING.test(asked);
    const state = posting ? asked : crypto.randomUUID();
    const to = 'https://www.linkedin.com/oauth/v2/authorization?' + new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, state, scope: posting ? 'openid profile w_member_social' : 'openid profile' });
    return new Response(null, { status: 302, headers: { ...BASE, Location: to, 'Set-Cookie': cookie(state, 600) } });
  }

  const saved = savedState(req), postId = POSTING.exec(query.get('state') || '')?.[1];
  if (!saved || saved !== query.get('state')) return finish({ error: 'expired' }, 401, postId);
  if (query.get('error')) {
    const why = query.get('error');
    return finish({ error: /^user_cancelled/.test(why) ? 'cancelled' : /scope/.test(why) ? 'setup' : 'failed' }, 200, postId);
  }
  if (postId) return poster(postId, query.get('code'), saved);
  try {
    const { me } = await signIn(query.get('code') || '', redirect);
    return finish({ name: String(me.name || '').slice(0, 60), photo: me.picture ? await photo(me.picture) : null });
  } catch (e) {
    console.error('LinkedIn sign-in failed:', e.message); // status only, never tokens or member details
    return finish({ error: 'failed' }, 502);
  }
}

export default { fetch: handle };
