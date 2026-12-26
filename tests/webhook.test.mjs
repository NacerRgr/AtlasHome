import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { callbackServer } from '../apps/webhook/server.mjs';

test('verify Meta, filter by phone, and acknowledge only successful writes', async t => {
  const batches = [];
  const notifications = [];
  let unavailable = false;
  const server = callbackServer({
    appSecret: 'fixture', verifyToken: 'demo', phoneId: '123',
    async notify() { notifications.push(batches.length); },
    async save(events) {
      if (unavailable) throw new Error('test outage');
      batches.push(events);
    },
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/webhooks/whatsapp';
  const challenge = url + '?hub.mode=subscribe&hub.challenge=42&hub.verify_token=';
  assert.equal((await fetch(challenge + 'wrong')).status, 403);
  assert.equal(await (await fetch(challenge + 'demo')).text(), '42');

  const change = phone => ({
    field: 'messages',
    value: {
      metadata: { phone_number_id: phone },
      messages: [{ id: 'm1', from: '12025550101', type: 'text', text: { body: 'مرحبا' } }],
      statuses: [{ id: 'm2', status: 'sent' }],
    },
  });
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [change('123'), change('999')] }],
  });
  const signature = createHmac('sha256', 'fixture').update(body).digest('hex');
  const send = data => fetch(url, {
    method: 'POST', body: data, headers: { 'X-Hub-Signature-256': 'sha256=' + signature },
  });
  assert.equal((await send(body + ' ')).status, 403);
  assert.equal(batches.length, 0);
  unavailable = true;
  assert.equal((await send(body)).status, 503);
  unavailable = false;
  assert.equal((await send(body)).status, 200);
  assert.deepEqual(batches.flat().map(event => event.event_type), ['message', 'status']);
  assert.equal(batches[0][0].payload.text.body, 'مرحبا');
  const receipt = JSON.parse(body);
  delete receipt.entry[0].changes[0].value.messages;
  const data = JSON.stringify(receipt);
  const digest = createHmac('sha256', 'fixture').update(data).digest('hex');
  assert.equal((await fetch(url, { method: 'POST', body: data,
    headers: { 'X-Hub-Signature-256': 'sha256=' + digest } })).status, 200);
  assert.deepEqual(notifications, [1]);
});
