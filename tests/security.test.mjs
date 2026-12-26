import test from 'node:test';
import assert from 'node:assert/strict';
import { guard, readJson, limit } from '../apps/dashboard/app/api/guard.ts';
import { validChoice, sensitiveText } from '../apps/webhook/ai-safety.mjs';
import { replyFormat } from '../apps/webhook/catalog.mjs';

test('bounded JSON reader enforces actual UTF-8 bytes with or without a declared length', async () => {
  const request = (body,type='application/json') => new Request('http://localhost/',{
    method:'POST', headers:{'content-type':type},body,
  });
  assert.equal(guard(request('{}')).status,401);
  assert.equal((await readJson(request('{}','text/plain'))).status,415);
  assert.equal((await readJson(request('[]'))).status,400);
  assert.equal((await readJson(request('{'))).status,400);
  const raw=JSON.stringify({name:'مرحبا'});
  assert.equal((await readJson(request(raw),raw.length)).status,413);
  assert.deepEqual(await readJson(request(raw,'application/json; charset=utf-8')),{name:'مرحبا'});
});

test('limits are separated by staff identity and reset after one minute',()=>{
  assert.equal(limit('reply:alice',1,0),undefined);
  assert.equal(limit('reply:bob',1,1000),undefined);
  const response=limit('reply:alice',1,1000);
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'59');
  assert.equal(limit('reply:alice',1,60000),undefined);
});

test('response validation only accepts supported model choices and keeps private details out of chat',()=>{
  const format=replyFormat([{sku:'MUG-BLUE'}]);
  const choice={language:'en',selection:'CHAT',reply:'Hello Nacer!'};
  assert.ok(validChoice(choice,format));
  assert.ok(validChoice({...choice,selection:'MUG-BLUE',reply:''},format));
  for (const change of [{selection:'OTHER'},{language:'xx'},{to:'fixture'},{reply:'45 MAD'},
    {reply:'Please share your password'},{reply:'https://example.com'},{reply:'AT-2048'}]) {
    assert.equal(validChoice({...choice,...change},format),false);
  }
  for(const text of ['Mon mot de passe','رمز التحقق','OTP','1234 5678 9012 3456']) assert.ok(sensitiveText(text));
});
