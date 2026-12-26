import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dashboardReply } from '../apps/webhook/dashboard-reply.mjs';

const phone = '12025550107';
const customer = '10000000-0000-4000-8000-000000000001';
const agent = '30000000-0000-4000-8000-000000000001';
const input = {
  requestId: '50000000-0000-4000-8000-000000000001',
  sourceId: '40000000-0000-4000-8000-000000000001',
  threadId: '20000000-0000-4000-8000-000000000001',
  version: 3, body: ' Hello ', agentId: 'forged', to: '12025550108',
};
const env = {
  AUTO_REPLY_CUSTOMER_ID: customer,
  AUTO_REPLY_RECIPIENT_HASH: createHash('sha256').update(phone).digest('hex'),
  SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SECRET_KEY: 'secret',
  SUPABASE_PUBLISHABLE_KEY: 'public', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'demo',
};
test('reject missing session, malformed requests and absent recipient restriction', async () => {
  assert.equal((await dashboardReply({...input,requestId:null}, 'Bearer ok', env, assert.fail)).status,400);
  assert.equal((await dashboardReply(input, null, env, assert.fail)).status,401);
  assert.equal((await dashboardReply({...input,body:' '}, 'Bearer ok', env, assert.fail)).status,400);
  assert.equal((await dashboardReply(input,'Bearer ok',{},assert.fail)).status,503);
});

for (const scenario of ['expired','not owned','stale','wrong number','ok','timeout','unsaved']) {
  test('dashboard reply: ' + scenario, async () => {
    let sends = 0, saved = false;
    const response = await dashboardReply(input, 'Bearer signed', env, async (url, options) => {
      if (url.endsWith('auth/v1/user')) {
        assert.equal(options.headers.Authorization, 'Bearer signed');
        return Response.json({ id: agent },{status:scenario==='expired'?401:200});
      }
      if (url.includes('/messages?')) {
        const params = new URL(url).searchParams;
        assert.equal(options.headers.apikey,'public');
        assert.equal(params.get('conversations.customer_id'),'eq.'+customer);
        assert.equal(params.get('conversations.assignee'),'eq.'+agent);
        assert.equal(params.get('conversations.state'),'eq.HUMAN_ACTIVE');
        assert.equal(params.get('conversation_id'),'eq.'+input.threadId);
        assert.equal(params.get('id'),'eq.'+input.sourceId);
        return Response.json(scenario==='not owned'?[]:[{ id:input.sourceId }]);
      }
      if (url.endsWith('/me?fields=id')) return Response.json({id:'ok'});
      const body=JSON.parse(options.body);
      if (url.endsWith('reserve_agent_reply')) {
        assert.equal(body.request_id,input.requestId);
        assert.equal(body.agent_id,agent);
        assert.equal(body.expected_version,3);
        assert.equal(body.reply,'Hello');
        return Response.json(scenario==='wrong number'?'12025550109':phone,{status:scenario==='stale'?409:200});
      }
      if (url.endsWith('/messages')) {
        sends++;
        assert.equal(body.to,phone);
        if (scenario==='timeout') throw Error('timeout');
        return Response.json({messages:[{ id:'wamid.test' }]});
      }
      assert.ok(url.endsWith('record_agent_reply'));
      assert.equal(body.request_id,input.requestId);
      if (scenario==='unsaved') return new Response(null,{status:503});
      saved=true;
      return new Response(null,{status:204});
    });
    assert.equal(response.status,({expired:401,'not owned':409,stale:409,'wrong number':502,ok:200,timeout:502,unsaved:202})[scenario]);
    if (scenario==='unsaved') {
      const result=await response.json();
      assert.equal(result.accepted,true);
      assert.match(result.warning,/Do not resend/);
    }
    assert.equal(sends, ['timeout','ok','unsaved'].includes(scenario)?1:0);
    assert.equal(saved, scenario==='ok');
  });
}
