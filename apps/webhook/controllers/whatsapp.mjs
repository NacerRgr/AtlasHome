import { createHmac, timingSafeEqual } from 'node:crypto';

const maxBytes = 3 * 1024 * 1024;

export function reply(res, status, text = '') {
  res.writeHead(status, {
    'Content-Type': 'text/plain',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

export function verifySubscription(req, res, verifyToken) {
  const query = new URL(req.originalUrl, 'http://localhost').searchParams;
  const challenge = query.get('hub.challenge');
  if (query.get('hub.mode') !== 'subscribe' || !challenge ||
      query.get('hub.verify_token') !== verifyToken) return reply(res, 403);
  reply(res, 200, challenge);
}

// Meta signs the original bytes. Do not parse JSON or decompress before verification.
async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function extractEvents(body, phoneId) {
  if (body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) {
    throw new Error('Invalid WhatsApp envelope');
  }
  const events = [];
  for (const entry of body.entry) {
    for (const { field, value } of entry.changes) {
      if (field !== 'messages' || value.metadata?.phone_number_id !== phoneId) continue;
      for (const payload of value.messages ?? []) {
        if (!payload.id || !payload.from) throw new Error('Invalid message');
        events.push({ phone_id: phoneId, event_type: 'message', payload });
      }
      for (const payload of value.statuses ?? []) {
        if (!payload.id || !payload.status) throw new Error('Invalid receipt');
        events.push({ phone_id: phoneId, event_type: 'status', payload });
      }
    }
  }
  return events;
}

export function receiveEvents({ appSecret, phoneId, save, notify }) {
  // Limit concurrent callbacks separately for each server instance.
  let active = 0;
  return async function receive(req, res) {
    const signature = req.headers['x-hub-signature-256'] ?? '';
    if (!/^sha256=[a-f0-9]{64}$/.test(signature)) return reply(res, 403);
    if (Number(req.headers['content-length']) > maxBytes) return reply(res, 413);
    if (active >= 12) return reply(res, 503);

    active++;
    try {
      const raw = await readRawBody(req);
      if (!raw) return reply(res, 413);
      const expected = createHmac('sha256', appSecret).update(raw).digest();
      if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) return reply(res, 403);

      const events = extractEvents(JSON.parse(raw), phoneId);
      if (events.length) {
        try {
          await save(events);
        } catch {
          console.error('WhatsApp inbox write failed. Callback unacknowledged.');
          return reply(res, 503);
        }
      }
      reply(res, 200);
      if (events.some(e => e.event_type === 'message' && e.payload.type === 'text')) {
        try {
          await notify();
        } catch {
          console.error('Text saved. Scheduled recovery will retry processing.');
        }
      }
    } finally {
      active--;
    }
  };
}
