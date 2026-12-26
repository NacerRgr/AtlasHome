// Manual use: node --env-file=.env scripts/tunnel.mjs [--sync]
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { setInterval as keepAlive, setTimeout as sleep } from 'node:timers/promises';

const hostnamePattern = /^[a-z0-9-]+\.trycloudflare\.com$/;
const callbackPattern = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/webhooks\/whatsapp$/;
const options = () => ({ redirect: 'error', signal: AbortSignal.timeout(15000) });

export async function syncTunnel(host, env, { sync = false, request = fetch } = {}) {
  if (typeof host !== 'string' || !hostnamePattern.test(host)) throw Error('Invalid Quick Tunnel address');
  const callback = 'https://' + host + '/webhooks/whatsapp';
  const { META_APP_ID: app, META_APP_SECRET: secret, WHATSAPP_VERIFY_TOKEN: token } = env;
  if (!secret) throw Error('Missing META_APP_SECRET');
  if (sync && (!/^\d+$/.test(app ?? '') || !token)) throw Error('Missing META_APP_ID or WHATSAPP_VERIFY_TOKEN');

  // The probes have no events. Verify the callback before giving Meta its address.
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [], probe: randomUUID() });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  for (const [value, expected] of [['0'.repeat(64), 403], [signature, 200]]) {
    const result = await request(callback, {
      ...options(), method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + value },
    });
    if (result.status !== expected) throw Error('Webhook probe failed: HTTP ' + result.status);
  }
  console.log('Verified webhook:', callback);
  if (!sync) return;

  const endpoint = 'https://graph.facebook.com/v25.0/' + app + '/subscriptions';
  const headers = { Authorization: 'Bearer ' + app + '|' + secret };
  async function subscription() {
    const r = await request(endpoint, { ...options(), headers });
    if (!r.ok) throw Error('Subscription check failed: HTTP ' + r.status);
    const row = (await r.json()).data.find(s => s.object === 'whatsapp_business_account');
    if (!row?.active || !row.fields?.some(f => f.name === 'messages')) throw Error('Expected an active WhatsApp subscription');
    return row;
  }

  const current = await subscription();
  const names = row => row.fields.map(f => f.name).sort().join(',');
  if (current.callback_url !== callback) {
    if (!callbackPattern.test(current.callback_url)) throw Error('Refusing to overwrite a non-test callback');
    const r = await request(endpoint, {
      ...options(), headers, method: 'POST',
      body: new URLSearchParams({ object: current.object, callback_url: callback, verify_token: token,
        fields: names(current), include_values: 'true' }),
    });
    if (!r.ok || !(await r.json()).success) throw Error('Subscription update failed: HTTP ' + r.status);
    const updated = await subscription();
    if (updated.callback_url !== callback || names(updated) !== names(current)) throw Error('Verify the callback in Meta');
  }
  console.log('Active Meta callback confirmed. Subscription fields preserved.');
}

async function watchTunnel(env) {
  let confirmed;
  for (;;) {
    try {
      const response = await fetch('http://cloudflared:20241/quicktunnel', {
        redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error('Cloudflare tunnel is not ready (HTTP ' + response.status + ')');
      const { hostname } = await response.json();
      if (!confirmed || hostname !== confirmed) {
        await syncTunnel(hostname, env, { sync: true });
        confirmed = hostname;
      }
    } catch (error) {
      // Avoid logging upstream bodies, request URLs with credentials or headers.
      console.warn('Tunnel sync will retry in 30 seconds:', error instanceof SyntaxError ? 'Invalid service response' : error.message);
    }
    await sleep(30000);
  }
}

if (import.meta.main) {
  if (process.argv.includes('--watch')) {
    if (!/^\d+$/.test(process.env.META_APP_ID ?? '') || !process.env.META_APP_SECRET || !process.env.WHATSAPP_VERIFY_TOKEN) {
      console.log('Tunnel sync disabled. Set META_APP_ID, META_APP_SECRET and WHATSAPP_VERIFY_TOKEN.');
      keepAlive(() => {}, 3600000);
    } else await watchTunnel(process.env);
  } else {
    const host = execFileSync('docker', ['compose', 'exec', '-T', 'webhook', 'node', '-e',
      "fetch('http://cloudflared:20241/quicktunnel',{signal:AbortSignal.timeout(5000)}).then(r=>r.json()).then(x=>console.log(x.hostname))"
    ], { encoding: 'utf8' }).trim();
    await syncTunnel(host, process.env, { sync: process.argv.includes('--sync') });
  }
}
