import { setTimeout as sleep } from 'node:timers/promises';

const temporary = new Set([408, 429, 500, 502, 503, 504]);
const network = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN', 'ETIMEDOUT',
  'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET']);

function retryAfter(response) {
  const hint = response.headers.get('retry-after');
  if (!hint) return 0;
  if (/^\d+$/.test(hint)) return Number(hint) * 1000;
  return Math.max(0, Date.parse(hint) - Date.now()) || 0;
}

// Opt in only for reads, local inference and operations with database deduplication.
// The budget covers all attempts and sleeps. Every attempt needs a fresh signal.
export async function safeFetch(request, url, options, {
  timeout = 10000, budget = 20000, wait = sleep,
} = {}) {
  const deadline = Date.now() + budget;
  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new DOMException('Retry budget exhausted', 'TimeoutError');
    const signal = AbortSignal.timeout(Math.min(timeout, remaining));
    let response, failure;
    try {
      response = await request(url, { ...options, signal });
      if (!temporary.has(response.status)) return response;
    } catch (error) {
      if (error.name !== 'TimeoutError' && !network.has(error.cause?.code ?? error.code)) throw error;
      failure = error;
    }
    const delay = Math.max(500 * 2 ** attempt, response ? retryAfter(response) : 0);
    if (attempt === 2 || Date.now() + delay >= deadline) {
      if (failure) throw failure;
      return response;
    }
    await response?.body?.cancel().catch(() => {});
    console.warn('Transient request failure', response?.status ?? 'network', 'retry', attempt + 1, 'in', delay, 'ms');
    await wait(delay);
  }
}
