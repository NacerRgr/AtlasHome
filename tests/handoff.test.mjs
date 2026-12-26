import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { processLatest } from '../apps/webhook/auto.mjs';
import { operate } from '../apps/webhook/agent.mjs';

const phone = '12025550107';
const env = {
  AUTO_REPLY_CUSTOMER_ID: 'customer', AUTO_REPLY_SINCE: '2026-01-01T00:00:00Z',
  AUTO_REPLY_RECIPIENT_HASH: createHash('sha256').update(phone).digest('hex'),
  SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'test',
  SUPABASE_PUBLISHABLE_KEY: 'public', AGENT_EMAIL: 'test@example.com', AGENT_PASSWORD: 'fixture',
  WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'demo',
};
for (const state of ['HUMAN_ACTIVE', 'WAITING_FOR_AGENT', 'AI_ACTIVE']) {
  test('no AI for a paused or pre-resume order in ' + state, async () => {
    let notices = 0;
    const run = () => processLatest(env, async (url, options) => {
      if (url.endsWith('process_whatsapp_text')) return Response.json(1);
      if (url.includes('/messages?select=body')) return Response.json([{ body: 'Parler à un conseiller' }]);
      if (url.includes('/messages?')) return Response.json([{
        id: 'm2', body: 'AT-2048', sender: 'customer', provider_id: 'wamid.test', created_at: '2026-01-02T00:00:00Z',
        conversations: { state, version: 1, customers: { whatsapp_id: phone },
          handoff_source: 'm1', ai_resumed_at: state === 'AI_ACTIVE' ? '2026-01-03T00:00:00Z' : null },
      }]);
      if (url.includes('whatsapp_replies?')) return Response.json(notices ? [{}] : []);
      if (url.endsWith('reserve_handoff_notice')) {
        const payload = JSON.parse(options.body);
        assert.equal(payload.source_id, 'm1');
        assert.match(payload.reply, /conseiller/);
        return Response.json(phone);
      }
      if (url.endsWith('/messages')) {
        notices++;
        return Response.json({ messages: [{ id: 'wamid.ack' }] });
      }
      assert.ok(url.endsWith('record_whatsapp_reply'));
      return new Response(null, {status:204});
    });
    const waiting = state === 'WAITING_FOR_AGENT';
    assert.equal(await run(), waiting ? 'queued' : 'idle');
    assert.equal(await run(), waiting ? 'reserved' : 'idle');
    assert.equal(notices, waiting ? 1 : 0);
  });
}

test('operator authenticates, claims, sends a human reply and resumes', async () => {
  let state = 'WAITING_FOR_AGENT', sent = 0;
  async function mock(url, options) {
    if (url.endsWith('/me?fields=id')) return Response.json({ id: 'test' });
    if (url.includes('/token?')) return Response.json({ access_token: 'session', user: { id: 'alice' } });
    if (url.includes('/logout?')) return new Response(null, {status:204});
    if (url.includes('/conversations?')) {
      assert.equal(options.headers.Authorization, 'Bearer session');
      return Response.json([{id:'thread',state,assignee:state==='HUMAN_ACTIVE'?'alice':null,version:2}]);
    }
    if (url.includes('/messages?')) return Response.json([{id:'m1',sender:'customer',body:'Agent'}]);
    const payload = JSON.parse(options.body);
    if (url.endsWith('transition_conversation')) {
      assert.equal(options.headers.Authorization, 'Bearer session');
      state = payload.destination;
      return Response.json(3);
    }
    if (url.endsWith('reserve_agent_reply')) {
      assert.equal(payload.agent_id, 'alice');
      assert.equal(payload.reply, 'Hello from Alice');
      return Response.json(phone);
    }
    if (url.endsWith('/messages')) {
      sent++;
      return Response.json({ messages: [{id:'wamid.agent'}] });
    }
    assert.ok(url.endsWith('record_agent_reply'));
    return new Response(null,{status:204});
  }
  await assert.rejects(operate('reply',env,mock,assert.fail),/Claim/);
  assert.equal(await operate('claim',env,mock),'HUMAN_ACTIVE');
  await operate('reply',env,mock,async () => 'Hello from Alice');
  assert.equal(state,'HUMAN_ACTIVE');
  assert.equal(sent,1);
  assert.equal(await operate('resume',env,mock),'AI_ACTIVE');
});
