// Runs inside the disposable n8n container started by tests/database.sh.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { callbackServer, saveEvents } from './server.mjs';

const api = 'http://127.0.0.1:3000/rpc/';
const appSecret = randomUUID();
const server = callbackServer({
  appSecret, verifyToken: randomUUID(), phoneId: '123',
  notify: async () => {}, // The isolated workflow is executed below.
  async save(events) {
    await saveEvents(api + 'accept_whatsapp_events', 'local-fixture', events, async (url, opts) => {
      const result = await fetch(url, opts);
      if (!result.ok) console.error('Local gateway:',result.status,await result.clone().text());
      return result;
    });
  },
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const value = {
    metadata: { phone_number_id: '123' },
    messages: [{ id: 'workflow-test', from: '12025550103', type: 'text', text: { body: 'Bonjour' } }],
  };
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value }] }],
  });
  const signature = createHmac('sha256', appSecret).update(body).digest('hex');
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/webhooks/whatsapp', {
      method: 'POST', body, headers: { 'X-Hub-Signature-256': 'sha256=' + signature },
    });
    assert.equal(response.status, 200);
  }
} finally {
  server.close();
}

const workflow = JSON.parse(readFileSync('/tmp/intake.json', 'utf8'));
workflow.id = 'LocalIntakeTest1';
const request = workflow.nodes.find(node => node.type === 'n8n-nodes-base.httpRequest');
const path = new URL(request.parameters.url).pathname;
assert.equal(path, '/rest/v1/rpc/process_whatsapp_text');
request.parameters.url = api + path.split('/').pop();
const credential = { id: 'LocalTestHeader1', name: 'Local test header' };
request.credentials = { httpHeaderAuth: credential };
writeFileSync('/tmp/header.json', JSON.stringify([{
  ...credential, type: 'httpHeaderAuth', data: { name: 'apikey', value: 'local-fixture' },
}]));
writeFileSync('/tmp/local.json', JSON.stringify(workflow));
execFileSync('n8n', ['import:credentials', '--input=/tmp/header.json']);
execFileSync('n8n', ['import:workflow', '--input=/tmp/local.json']);
execFileSync('n8n', ['execute', '--id', workflow.id]);
