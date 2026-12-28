// Optional "Sign in with LinkedIn". Returns the member's name and photo to the page and stores nothing.
// Needs LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET in the Vercel project's environment variables.
// vercel.json sends /auth/linkedin and /auth/linkedin/callback here.

const BASE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const cookie = (value, age) => `li_state=${value}; Path=/auth/linkedin; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;

// The pop-up passes the result to the open page on the same site, then closes.
function finish(result, status = 200) {
  const nonce = crypto.randomUUID(), data = JSON.stringify(result).replace(/</g, '\\u003c');
  const html = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>LinkedIn sign-in</title><p>${result.error ? 'Sign-in did not finish.' : 'Signed in.'} You can close this window.</p>
<script nonce="${nonce}">const c=new BroadcastChannel('linkedin-sign-in');c.postMessage(${data});setTimeout(()=>{c.close();window.close()},150)</script></html>`;
  return new Response(html, { status, headers: { ...BASE, 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': cookie('', 0), 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'` } });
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
  if (!id || !secret) return finish({ error: 'setup' }, 503);

  // LinkedIn always comes back with a code or an error; anything else is a new sign-in.
  if (!query.has('code') && !query.has('error')) {
    const state = crypto.randomUUID();
    const to = 'https://www.linkedin.com/oauth/v2/authorization?' + new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, state, scope: 'openid profile' });
    return new Response(null, { status: 302, headers: { ...BASE, Location: to, 'Set-Cookie': cookie(state, 600) } });
  }

  const saved = /(?:^|;\s*)li_state=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1];
  if (!saved || saved !== query.get('state')) return finish({ error: 'expired' }, 401);
  if (query.get('error')) return finish({ error: /^user_cancelled/.test(query.get('error')) ? 'cancelled' : 'failed' });
  try {
    const token = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ grant_type: 'authorization_code', code: query.get('code') || '', client_id: id, client_secret: secret, redirect_uri: redirect })
    });
    if (!token.ok) throw new Error(`token ${token.status}`);
    const { access_token } = await token.json();
    const info = await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(8000) });
    if (!info.ok) throw new Error(`userinfo ${info.status}`);
    const me = await info.json();
    return finish({ name: String(me.name || '').slice(0, 60), photo: me.picture ? await photo(me.picture) : null });
  } catch (e) {
    console.error('LinkedIn sign-in failed:', e.message); // status only, never tokens or member details
    return finish({ error: 'failed' }, 502);
  }
}

export default { fetch: handle };
