// One local Next.js process. Use a shared limiter before running multiple replicas.
const windows = new Map<string, { count: number; reset: number }>();

export function limit(key: string, maximum: number, now = Date.now()) {
  for (const [id, window] of windows) if (now >= window.reset) windows.delete(id);
  const window = windows.get(key) ?? { count: 0, reset: now + 60_000 };
  windows.set(key, window);
  if (++window.count <= maximum) return;
  return Response.json({ error: 'Too many requests. Wait a minute and try again.' }, {
    status: 429, headers: { 'Retry-After': String(Math.ceil((window.reset - now) / 1000)) },
  });
}

export function guard(request: Request) {
  const token = request.headers.get('authorization') ?? '';
  if (!/^Bearer [^\s]{1,8192}$/.test(token)) {
    return Response.json({error:'Sign in again.'}, {status:401});
  }
  // Fixed bucket for the local instance. Never trust a client-supplied forwarding header.
  return limit('dashboard', 240);
}

export async function readJson(request: Request, maximum = 16384) {
  const fail = (status: number) => Response.json({error: status === 413 ? 'Request too large.' : 'Expected a JSON object.'}, {status});
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415);
  if (Number(request.headers.get('content-length')) > maximum) return fail(413);
  const reader = request.body?.getReader();
  if (!reader) return fail(400);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        void reader.cancel().catch(() => {});
        return fail(413);
      }
      raw += decoder.decode(value, {stream:true});
    }
    const input = JSON.parse(raw + decoder.decode());
    if (!input || Array.isArray(input) || typeof input !== 'object') return fail(400);
    return input as Record<string, unknown>;
  } catch {
    return fail(400);
  } finally { reader.releaseLock(); }
}
