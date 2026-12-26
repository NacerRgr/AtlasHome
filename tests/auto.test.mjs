import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { processLatest } from '../apps/webhook/auto.mjs';

const phone = '12025550101';
const env = {
  AUTO_REPLY_CUSTOMER_ID: 'test', AUTO_REPLY_SINCE: '2026-01-01T00:00:00Z',
  AUTO_REPLY_RECIPIENT_HASH: createHash('sha256').update(phone).digest('hex'),
  SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'test',
  WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'demo',
};
for (const scenario of ['allowed', 'other', 'changed', 'reserved', 'paused', 'incomplete', 'memory', 'long', 'invalid', 'notes', 'order', 'offline', 'recover', 'bad-embedding', 'sensitive']) {
  test('automatic reply: ' + scenario, async () => {
    let sends = 0, calls = 0;
    const current = '2026-01-02T10:00:00+00:00';
    const rows = scenario === 'memory' ? [
      { sender: 'ai', body: '📦 Your order has shipped. Tracking code DEMO-48' },
      { sender: 'customer', body: 'AT-2048' },
      { sender: 'customer', body: 'OTP 123456' },
      { sender: 'ai', body: 'Hello Mira!' },
      { sender: 'customer', body: 'My name is Mira.' },
      { sender: 'agent', body: 'Welcome!' },
    ] : scenario === 'long' ? [
      { sender: 'customer', body: 'Salut' },
      { sender: 'ai', body: 'م'.repeat(800) },
      { sender: 'customer', body: 'older' },
    ] : [];
    const run = processLatest(env, async (url, options) => {
      if (url.endsWith('process_whatsapp_text')) return Response.json(1);
      if (url.includes('/products?')) {
        assert.equal(new URL(url).searchParams.get('active'),'eq.true');
        return Response.json([]);
      }
      if (url.includes('/messages?')) {
        const params = new URL(url).searchParams;
        if (params.has('conversation_id')) {
          assert.ok(!['other', 'paused', 'reserved'].includes(scenario));
          assert.equal(params.get('conversation_id'), 'eq.thread-1');
          assert.equal(params.get('created_at'), 'lt.' + current);
          assert.equal(params.get('order'), 'created_at.desc,id.desc');
          assert.equal(params.get('limit'), '10');
          assert.equal(params.get('select'), 'sender,body');
          return Response.json(rows);
        }
        assert.equal(params.get('conversations.state'), 'in.(NEW,AI_ACTIVE,WAITING_FOR_AGENT)');
        assert.equal(params.get('conversations.customer_id'), 'eq.test');
        assert.equal(params.get('created_at'), 'gte.' + env.AUTO_REPLY_SINCE);
        return Response.json(scenario === 'paused' ? [] : [{
          id: 'm', conversation_id: 'thread-1', created_at: current,
          sender: 'customer', provider_id: 'wamid.a', body: scenario === 'sensitive' ? 'OTP 123456' : scenario === 'order' ? 'AT-2048' : 'Bonjour',
          conversations: { state: 'AI_ACTIVE', version: 1, customers: { whatsapp_id: scenario === 'other' ? '12025550102' : phone } },
        }]);
      }
      if (url.includes('whatsapp_replies?')) return Response.json(scenario === 'reserved' ? [{}] : []);
      if (url.endsWith('lookup_whatsapp_order')) {
        assert.deepEqual(JSON.parse(options.body), { source_id: 'm', phone_id: '123' });
        return Response.json([{ status: 'shipped', tracking_code: 'DEMO-48' }]);
      }
      if (url.endsWith('/queue_ai_failure')) {
        assert.deepEqual(JSON.parse(options.body), {source_id:'m',expected_version:1});
        return Response.json(true);
      }
      if (url.endsWith('/api/embed')) return Response.json({ embeddings: [[]] });
      if (url.endsWith('/api/chat')) {
        if (scenario === 'bad-embedding') return Response.json({
          done_reason:'stop', message:{content:JSON.stringify({language:'fr',selection:'DELIVERY',reply:''})}
        });
        calls++;
        if (scenario === 'offline' || (scenario === 'recover' && calls === 1)) return new Response(null,{status:503});
        assert.notEqual(scenario, 'order');
        const prompt = JSON.parse(options.body);
        assert.equal(prompt.think, false);
        assert.deepEqual(prompt.format.required, ['language', 'selection', 'reply']);
        const [system, ...chat] = prompt.messages;
        assert.equal(system.role, 'system');
        const expected = scenario === 'memory' ? [
          { role: 'assistant', content: 'Welcome!' },
          { role: 'user', content: 'My name is Mira.' },
          { role: 'assistant', content: 'Hello Mira!' },
        ] : scenario === 'long' ? [{ role: 'user', content: 'Salut' }] : [];
        assert.deepEqual(chat, [...expected, { role: 'user', content: 'Bonjour' }]);
        const reply = scenario === 'notes' ? '</think>Bienvenue !' : 'Bienvenue !';
        return Response.json({
          done_reason: scenario === 'incomplete' ? 'length' : 'stop',
          message: { content: scenario === 'invalid' ? 'bad JSON' : JSON.stringify({ language: 'fr', selection: 'CHAT', reply }) },
        });
      }
      if (url.endsWith('reserve_whatsapp_reply')) return Response.json(scenario === 'changed' ? '12025550102' : phone);
      if (url.endsWith('/messages')) {
        sends++;
        assert.equal(JSON.parse(options.body).to, phone);
        const reply = JSON.parse(options.body).text.body;
        if (scenario === 'order') assert.match(reply, /shipped.*DEMO-48/);
        else assert.equal(reply, 'Bienvenue !');
        return Response.json({ messages: [{ id: 'wamid.reply' }] });
      }
      assert.ok(url.endsWith('record_whatsapp_reply'));
      return new Response(null, { status: 204 });
    });
    if (scenario === 'changed') await assert.rejects(run, /outside test scope/);
    else assert.equal(await run, { allowed: 'sent', memory: 'sent', long: 'sent', order: 'sent', other: 'blocked', paused: 'idle', reserved: 'reserved', incomplete: 'waiting-for-agent', invalid: 'waiting-for-agent', notes: 'waiting-for-agent', offline:'waiting-for-agent', recover:'sent', 'bad-embedding':'waiting-for-agent', sensitive:'waiting-for-agent' }[scenario]);
    if (scenario === 'sensitive') assert.equal(calls,0);
    if (scenario === 'offline') assert.equal(calls,3);
    if (scenario === 'recover') assert.equal(calls,2);
    assert.equal(sends, ['allowed','recover', 'memory', 'long', 'order'].includes(scenario) ? 1 : 0);
  });
}
