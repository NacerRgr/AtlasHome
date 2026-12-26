import test from 'node:test';
import assert from 'node:assert/strict';
import { syncTunnel } from '../scripts/tunnel.mjs';

const env = { META_APP_ID:'123', META_APP_SECRET:'test', WHATSAPP_VERIFY_TOKEN:'test' };
const host = 'new-test.trycloudflare.com';
const callback = 'https://' + host + '/webhooks/whatsapp';

for (const [label, previous, writes] of [
  ['rotated URL', 'https://old-test.trycloudflare.com/webhooks/whatsapp', 1],
  ['unchanged URL', callback, 0],
  ['permanent URL', 'https://example.com/webhooks/whatsapp', 0],
]) test('tunnel sync handles ' + label, async () => {
  let registered = previous, updates = 0, probes = 0;
  const request = async (url, opts) => {
    if (url === callback) {
      assert.deepEqual(JSON.parse(opts.body).entry, []);
      assert.equal(opts.headers.Authorization, undefined);
      return new Response(null, {status: ++probes === 1 ? 403 : 200});
    }
    assert.equal(probes, 2);
    assert.equal(url, 'https://graph.facebook.com/v25.0/123/subscriptions');
    if (opts.method === 'POST') {
      updates++;
      assert.equal(opts.body.get('fields'), 'message_template_status_update,messages');
      registered = opts.body.get('callback_url');
      return Response.json({success:true});
    }
    return Response.json({data:[{object:'whatsapp_business_account',active:true,callback_url:registered,
      fields:[{name:'messages'},{name:'message_template_status_update'}]}]});
  };
  const result = syncTunnel(host, env, {sync:true, request});
  if (label === 'permanent URL') await assert.rejects(result, /Refusing/);
  else {
    await result;
    assert.equal(registered, callback);
  }
  assert.equal(updates, writes);
});

test('failed probe stops before contacting Meta', async () => {
  let calls = 0;
  await assert.rejects(syncTunnel(host, env, {sync:true, request:async url => {
    calls++;
    assert.equal(url, callback);
    return new Response(null, {status: calls === 1 ? 403 : 503});
  }}), /HTTP 503/);
  assert.equal(calls, 2);
});
