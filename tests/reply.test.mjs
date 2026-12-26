import test from 'node:test';
import assert from 'node:assert/strict';
import { sendReply } from '../apps/webhook/reply.mjs';

const env = {
  SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'test',
  WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'demo',
};
const draft = { sourceId: 'fixture', version: 0, body: 'Bienvenue !' };

test('an expired agent token cannot consume a reply reservation', async () => {
  let calls = 0;
  await assert.rejects(sendReply({ ...draft, agentId: 'agent' }, env, async (url, options) => {
    calls++;
    assert.equal(url, 'https://graph.facebook.com/v25.0/me?fields=id');
    assert.equal(options.method, 'GET');
    return Response.json({ error: { code: 190, error_subcode: 463 } }, { status: 401 });
  }), /No new reply was reserved/);
  assert.equal(calls, 1);
});

test('only send the approved body to the reserved sender and record the receipt', async () => {
  const requests = [];
  await sendReply(draft, env, async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    if (url.endsWith('reserve_whatsapp_reply')) return Response.json('12025550101');
    if (url.endsWith('/messages')) return Response.json({ messages: [{ id: 'wamid.test' }] });
    return new Response(null, { status: 204 });
  });
  assert.equal(requests.length, 3);
  assert.equal(requests[1].url, 'https://graph.facebook.com/v25.0/123/messages');
  assert.equal(requests[1].body.to, '12025550101');
  assert.equal(requests[1].body.text.body, draft.body);
  assert.equal(requests[2].body.meta_id, 'wamid.test');
});

test('never resend after a network timeout', async () => {
  let sends = 0;
  await assert.rejects(sendReply(draft, env, async url => {
    if (url.endsWith('reserve_whatsapp_reply')) return Response.json('12025550101');
    sends++;
    throw new Error('timeout');
  }), /timeout/);
  assert.equal(sends, 1);
});

test('retry recording the same receipt without sending a second message', async () => {
  let sends=0, records=0;
  await sendReply(draft,env,async (url,options)=>{
    if (url.endsWith('reserve_whatsapp_reply')) return Response.json('12025550101');
    if (url.endsWith('/messages')) {
      sends++;
      return Response.json({messages:[{id:'wamid.accepted'}]});
    }
    assert.equal(JSON.parse(options.body).meta_id,'wamid.accepted');
    return new Response(null,{status:++records===1?503:204});
  });
  assert.equal(sends,1);
  assert.equal(records,2);
});

test('never repeat the WhatsApp POST even on HTTP 503', async () => {
  let sends=0;
  await assert.rejects(sendReply(draft,env,async url=>{
    if(url.endsWith('reserve_whatsapp_reply')) return Response.json('12025550101');
    sends++;
    return Response.json({error:{code:1}},{status:503});
  }),/Check Meta/);
  assert.equal(sends,1);
});
