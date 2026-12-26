import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { processingServer } from '../apps/webhook/auto.mjs';

test('texts during generation trigger one follow-up check', { timeout: 5000 }, async t => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const checked = Promise.withResolvers();
  let calls = 0;
  const server = processingServer(async () => {
    if (++calls === 1) {
      started.resolve();
      await release.promise;
    } else checked.resolve();
    return 'idle';
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { release.resolve(); server.close(); });
  await once(server, 'listening');
  const trigger = () => fetch('http://127.0.0.1:' + server.address().port + '/process',
    { method: 'POST' }).then(r => r.text());
  const first = trigger();
  await started.promise;
  assert.equal(await trigger(), 'queued');
  assert.equal(await trigger(), 'queued');
  assert.equal(calls, 1);
  release.resolve();
  assert.equal(await first, 'idle');
  await checked.promise;
  assert.equal(calls, 2);
});
