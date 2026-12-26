import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { processingServer } from '../apps/webhook/auto.mjs';
import { checkServices } from '../apps/dashboard/app/api/health/checks.ts';

const env = {DASHBOARD_IN_DOCKER:'1',WHATSAPP_PHONE_NUMBER_ID:'123',WHATSAPP_ACCESS_TOKEN:'private-fixture'};

test('read-only probes isolate failures and never send the token to local services', async () => {
  const calls = [];
  const checks = await checkServices(env,async(url,options)=>{
    calls.push({url,options});
    if (url.includes('graph.facebook.com')) return Response.json({error:{code:190,message:'private-fixture'}},{status:401});
    if (url.endsWith('/api/tags')) return Response.json({models:[{name:'qwen3:4b'}]});
    if (url.endsWith('/healthz')) throw new DOMException('timeout','TimeoutError');
    if (url.endsWith('/whatsapp')) return new Response(null,{status:403});
    return new Response('OK');
  });
  assert.equal(calls.length,6);
  for(const {url,options} of calls) {
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers?.Authorization,url.includes('graph.facebook.com')?'Bearer private-fixture':undefined);
    assert.doesNotMatch(url,/process|api\/chat|\/messages/);
  }
  assert.deepEqual(checks.map(c=>c.state),['attention','ready','ready','ready','down','attention']);
  assert.match(checks.at(-1).detail,/qwen3-embedding/);
  assert.doesNotMatch(JSON.stringify(checks),/private-fixture/);
});

test('wrong number, invalid callback and missing dependencies never show ready',async()=>{
  const results=await checkServices(env,async url=>{
    if(url.includes('graph.facebook.com')) return Response.json({id:'wrong'});
    if(url.endsWith('/whatsapp')) return new Response('unexpected');
    return new Response(null,{status:503});
  });
  assert.ok(results.every(c=>c.state!=='ready'));
});

test('polling the responder cannot start work',async t=>{
  let calls=0;
  const server=processingServer(async()=>{calls++;return 'idle';});
  server.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/healthz');
  assert.deepEqual(await response.json(),{busy:false,pending:false});
  assert.equal(calls,0);
});
