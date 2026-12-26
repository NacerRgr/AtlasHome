#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

docker compose config --quiet
readiness_url=http://127.0.0.1:5678/healthz/readiness
curl --silent --show-error --fail --max-time 10 "$readiness_url" >/dev/null
printf '%s\n' 'n8n is ready on loopback.'

docker compose exec -T n8n node --input-type=module - <<'JS'
const response = await fetch('http://host.docker.internal:11434/api/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'qwen3:4b',
    messages: [{ role: 'user', content: 'Say hello in one short sentence.' }],
    stream: false,
    think: false,
    options: { num_ctx: 4096, num_predict: 64 },
  }),
  signal: AbortSignal.timeout(120_000),
});

if (!response.ok) {
  throw new Error(`Ollama returned HTTP ${response.status}: ${await response.text()}`);
}

const result = await response.json();
if (result.done !== true || !result.message?.content?.trim()) {
  throw new Error('Ollama did not return a completed assistant message.');
}

console.log('The n8n container reached native Ollama and qwen3:4b replied.');
JS

curl -fsS --max-time 10 http://127.0.0.1:3000/ >/dev/null
test "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:3000/api/reply)" = 401
docker compose exec -T webhook node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
const url = new URL('http://127.0.0.1:8787/webhooks/whatsapp');
url.search = new URLSearchParams({
  'hub.mode': 'subscribe', 'hub.challenge': 'atlas-check', 'hub.verify_token': process.env.WHATSAPP_VERIFY_TOKEN,
});
assert.equal(await (await fetch(url)).text(), 'atlas-check');
assert.ok((await fetch(process.env.N8N_ORIGIN + '/healthz/readiness')).ok);
assert.ok((await fetch('http://cloudflared:20241/ready')).ok);
console.log('Docker dashboard, callback, n8n network and Cloudflare connection passed.');
JS
printf '%s\n' 'Local infrastructure smoke test passed.'
