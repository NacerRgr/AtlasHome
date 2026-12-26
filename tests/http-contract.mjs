// Run separately from the original suite. A stable JSON transcript allows before/after comparison.
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { writeFileSync } from 'node:fs';

const base = process.argv[2] ?? '../apps/webhook';
const { callbackServer } = await import(base + '/server.mjs');
const { processingServer } = await import(base + '/auto.mjs');
const results = [];
async function check(server, method, path, status, expected = '', body = '', headers = {}) {
  const response = await new Promise((resolve,reject) => {
    const req = request({hostname:'127.0.0.1',port:server.address().port,method,path,headers}, resolve);
    req.on('error',reject);
    req.end(body);
  });
  let text = '';
  response.setEncoding('utf8');
  for await (const chunk of response) text += chunk;
  assert.equal(response.statusCode,status,method+' '+path);
  assert.equal(text,expected);
  const { date, ...stable } = response.headers;
  results.push({method,path,status,text,headers:stable});
}
const events = [];
const callback = callbackServer({
  appSecret:'fixture',verifyToken:'ok',phoneId:'123',
  async save(batch) { events.push('save'); if(batch[0].payload.id==='fail') throw Error('fixture'); },
  async notify() { events.push('notify'); },
});
let calls = 0;
const responder = processingServer(async () => {
  if (++calls===2) throw Error('fixture');
  return 'idle';
});
for (const server of [callback,responder]) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
}
try {
  const path = '/webhooks/whatsapp';
  const query = '?hub.mode=subscribe&hub.verify_token=ok&hub.challenge=003+abc';
  await check(callback,'GET',path+query,200,'003 abc');
  await check(callback,'GET',path,403);
  await check(callback,'POST',path,403);
  for (const method of ['HEAD','PUT','OPTIONS']) await check(callback,method,path+query,405);
  for (const wrong of [path+'/',path.toUpperCase(),'/other']) await check(callback,'GET',wrong,404);
  const post = (body,status,signature=body) => check(callback,'POST',path,status,'',body,{
    'x-hub-signature-256':'sha256='+createHmac('sha256','fixture').update(signature).digest('hex'),
  });
  const payload = id => JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{
    field:'messages',value:{metadata:{phone_number_id:'123'},messages:[{id,from:'123',type:'text',text:{body:'مرحبا'}}]},
  }]}]},null,2);
  await post('{',400);
  await post('{}',400);
  await post(payload('ok'),403,'wrong');
  await post(payload('fail'),503);
  await post(payload('ok'),200);
  await post('x'.repeat(3*1024*1024+1),413);
  assert.deepEqual(events,['save','save','notify']);
  for (const method of ['GET','HEAD','OPTIONS']) await check(responder,method,'/process',404);
  for (const other of ['/process?x=1','/process/','/PROCESS']) await check(responder,'POST',other,404);
  await check(responder,'HEAD','/healthz',404);
  await check(responder,'GET','/healthz?x=1',404);
  await check(responder,'GET','/healthz',200,'{"busy":false,"pending":false}');
  await check(responder,'POST','/process',200,'idle');
  await check(responder,'POST','/process',503,'Processing failed');
  assert.equal(calls,2);
  if (process.argv[3]) writeFileSync(process.argv[3],JSON.stringify({results,events,calls},null,2));
  console.log(results.length+' HTTP checks passed');
} finally {
  callback.close();
  responder.close();
}
