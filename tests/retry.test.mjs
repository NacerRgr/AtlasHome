import test from 'node:test';
import assert from 'node:assert/strict';
import { safeFetch } from '../apps/webhook/retry.mjs';
import { saveEvents } from '../apps/webhook/server.mjs';

test('retry a timeout and a gateway outage with fresh signals and bounded backoff', async () => {
  const delays = [], signals = new Set();
  const response = await safeFetch(async (_, {signal}) => {
    signals.add(signal);
    if (signals.size === 1) throw new DOMException('timeout','TimeoutError');
    return new Response(null,{status:signals.size===2?502:200});
  },'fixture',{}, {wait:ms=>delays.push(ms)});
  assert.deepEqual(delays,[500,1000]);
  assert.equal(response.status,200);
  assert.equal(signals.size,3);
});

test('retry-after is honored without exceeding the request budget', async () => {
  const delays = [];
  let calls = 0;
  const response = await safeFetch(async () => new Response(null, {
    status:429, headers:{'Retry-After': ++calls === 1 ? '2' : '90'},
  }),'fixture',{}, {wait:ms=>delays.push(ms)});
  assert.deepEqual(delays,[2000]);
  assert.equal(response.status,429);
  assert.equal(calls,2);
});

test('permanent errors stop immediately and transient failures stop at three attempts', async () => {
  for (const status of [400,401,403,409,503]) {
    let calls=0;
    const response=await safeFetch(async () => {
      calls++;
      return new Response(null,{status});
    },'fixture',{}, {wait:async()=>{}});
    assert.equal(response.status,status);
    assert.equal(calls,status===503?3:1);
  }
  await assert.rejects(safeFetch(async()=>{throw new Error('programming error');},'fixture',{}, {wait:assert.fail}),/programming/);
});

test('webhook retries the same deduplicated batch after a connection reset', async () => {
  const bodies=[];
  await saveEvents('fixture','dummy',[{id:'one'}],async (_,opts)=>{
    bodies.push(opts.body);
    if (bodies.length===1) throw new TypeError('fetch failed',{cause:{code:'ECONNRESET'}});
    return new Response(null,{status:204});
  });
  assert.equal(bodies.length,2);
  assert.equal(bodies[0],bodies[1]);
});
