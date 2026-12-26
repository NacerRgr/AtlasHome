import test from 'node:test';
import assert from 'node:assert/strict';
import { isOrderText, orderReply } from '../apps/webhook/orders.mjs';

for (const [body, expected] of [
  ['Where is my order AT-2048?', /shipped/],
  ['Suivi de ma commande at-2048', /expédiée/],
  ['أين طلبي AT-2048؟', /شحن/],
]) {
  test('verified tracking ' + body, async () => {
    assert.ok(isOrderText(body));
    const reply = await orderReply({ id: 'm', body }, '123', async (path, method, args) => {
      assert.equal(path, 'rpc/lookup_whatsapp_order');
      assert.equal(method, 'POST');
      assert.deepEqual(args, { source_id: 'm', phone_id: '123' });
      return [{ status: 'shipped', tracking_code: 'DEMO-48' }];
    });
    assert.match(reply, expected);
    assert.match(reply, /DEMO-48/);
    assert.ok(isOrderText(reply));
  });
}

test('ambiguous and missing references do not query orders', async () => {
  for (const body of ['Track my order', 'AT-2048 AT-1042', 'Suivi AT-4', 'أين طلبي؟']) {
    assert.ok(isOrderText(body));
    assert.match(await orderReply({ body }, '123', assert.fail), /AT-1234/);
  }
  assert.match(await orderReply({ body: 'Cancel my order AT-2048' }, '123', assert.fail), /agent/);
  assert.equal(isOrderText('How long does delivery take?'), false);
});

test('missing, foreign and unsupported orders have the same generic response', async () => {
  const request = rows => orderReply({ body: 'AT-1042' }, '123', async () => rows);
  const denied = await request([]);
  assert.match(denied, /couldn’t verify/);
  assert.equal(await request([{ status: 'secret', tracking_code: 'PRIVATE' }]), denied);
  assert.doesNotMatch(await request([{ status: 'processing', tracking_code: 'PRIVATE' }]), /PRIVATE/);
  assert.doesNotMatch(await request([{ status: 'shipped', tracking_code: 'http://example.org' }]), /http/);
});
