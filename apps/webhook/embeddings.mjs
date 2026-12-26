import { safeFetch } from './retry.mjs';
export const model = 'qwen3-embedding:0.6b';

export async function embed(input, request = fetch, host = 'http://host.docker.internal:11434') {
  const response = await safeFetch(request, host + '/api/embed', {
    method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input, truncate: false }),
  }, { timeout: 30000, budget: 45000 });
  if (!response.ok) throw new Error('Embedding request failed: ' + response.status);
  const { embeddings } = await response.json();
  if (embeddings?.length !== input.length ||
      embeddings.some(v => !Array.isArray(v) || v.length !== 1024 || !v.every(Number.isFinite) || !v.some(Boolean))) {
    throw new Error('Invalid embedding');
  }
  return embeddings;
}
