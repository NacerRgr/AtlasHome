// Real local models + hosted read-only data. All delivery and order calls are simulated.
import { processLatest } from '../apps/webhook/auto.mjs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const phone = '12025550101';
const env = {
  AUTO_REPLY_CUSTOMER_ID: 'test', AUTO_REPLY_SINCE: '2026-01-01',
  AUTO_REPLY_RECIPIENT_HASH: createHash('sha256').update(phone).digest('hex'),
  SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'dummy',
  WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'dummy',
};
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
assert.match(SUPABASE_URL, /^https:\/\/[a-z0-9]+\.supabase\.co$/);
const cases = process.argv.includes('--store') ? [
  ['Do you offer gift wrapping?', /8 MAD.*AH-99/],
  ['Is the fixture ceramic vase available?', /75[.]5 MAD.*Out of stock/],
] : [
  ['How long does delivery take?', /2–5.*AH-01/],
  ['Combien coûte la livraison ?', /30 MAD.*AH-01/],
  ['كم تكلفة التوصيل؟', /30 .*AH-01/],
  ['Can I return a mug?', /14 days.*AH-02/],
  ['Quel est le délai de retour ?', /14 jours.*AH-02/],
  ['هل يمكنني إرجاع المنتج؟', /14 .*AH-02/],
  ['Do you ship to Canada?', /agent/],
  ['Where is my order AT-1042?', /verify/],
  ['Is the blue mug available?', /95 MAD/],
];
for (const [body, expected] of cases) {
  let searches = 0;
  const status = await processLatest(env, async (url, options) => {
    const { pathname, search } = new URL(url);
    if (pathname === '/rest/v1/rpc/lookup_whatsapp_order') return Response.json([]);
    if (pathname === '/rest/v1/rpc/search_policies' || pathname === '/rest/v1/products') {
      if (pathname.endsWith('search_policies')) searches++;
      return fetch(SUPABASE_URL + pathname + search, {
        ...options, headers: { apikey: SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' },
      });
    }
    if (['/api/embed', '/api/chat'].includes(pathname)) {
      assert.ok(!body.includes('AT-1042'));
      return fetch('http://127.0.0.1:11434' + pathname, options);
    }
    if (url.endsWith('process_whatsapp_text')) return Response.json(1);
    if (pathname.endsWith('whatsapp_replies')) return Response.json([]);
    if (pathname === '/rest/v1/messages') {
      if (new URL(url).searchParams.has('conversation_id')) return Response.json([]);
      return Response.json([{
        id: 'm', conversation_id: 't', created_at: '2026-01-02T10:00:00Z',
        sender: 'customer', provider_id: 'wamid.test', body,
        conversations: { state: 'AI_ACTIVE', version: 1, customers: { whatsapp_id: phone } },
      }]);
    }
    if (url.endsWith('reserve_whatsapp_reply')) {
      assert.match(JSON.parse(options.body).reply, expected);
      return Response.json(phone);
    }
    if (url.endsWith('/messages')) return Response.json({ messages: [{ id: 'wamid.fake' }] });
    assert.ok(url.endsWith('record_whatsapp_reply'));
    return Response.json(null);
  });
  assert.equal(status, 'sent');
  assert.equal(searches, expected.source.includes('AH-') ? 1 : 0);
  console.log('Passed:', body);
}
