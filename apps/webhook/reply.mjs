import { safeFetch } from './retry.mjs';
import { createHash } from 'node:crypto';

export function matchesRecipient(recipient, hash) {
  return typeof recipient === 'string' && /^[0-9]{6,15}$/.test(recipient)
    && createHash('sha256').update(recipient).digest('hex') === hash;
}

export async function sendReply({ sourceId, version, body, agentId, requestId, notice = false }, env, request = fetch) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN } = env;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL) ||
      !SUPABASE_SECRET_KEY || !/^\d+$/.test(WHATSAPP_PHONE_NUMBER_ID) || !WHATSAPP_ACCESS_TOKEN) {
    throw new Error('Missing or invalid server configuration');
  }
  if (!sourceId || !Number.isSafeInteger(version) || !body?.trim() || body.length > 4096) {
    throw new Error('Expected message ID, conversation version and approved text');
  }

  function post(url, headers, payload, repeatable = false) {
    const options = {
      method: 'POST', redirect: 'error',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    };
    if (repeatable) return safeFetch(request, url, options);
    return request(url, { ...options, signal: AbortSignal.timeout(15000) });
  }

  async function rpc(name, args) {
    const response = await post(SUPABASE_URL + '/rest/v1/rpc/' + name,
      { apikey: SUPABASE_SECRET_KEY }, { source_id: sourceId, ...(agentId && requestId ? { request_id: requestId } : {}), ...args },
      name === 'record_agent_reply' || name === 'record_whatsapp_reply');
    if (!response.ok) throw new Error(name + ' failed: HTTP ' + response.status);
    return response;
  }

  // Check the operator token before reserving an outbound message.
  if (agentId) {
    const check = await safeFetch(request, 'https://graph.facebook.com/v25.0/me?fields=id', {
      method: 'GET', redirect: 'error',
      headers: { Authorization: 'Bearer ' + WHATSAPP_ACCESS_TOKEN },
    });
    const result = await check.json();
    if (result.error?.code === 190) {
      throw new Error('Meta rejected the WhatsApp access token. Update WHATSAPP_ACCESS_TOKEN in .env. No new reply was reserved.');
    }
    if (!check.ok || !result.id) throw new Error('Meta token check failed. No new reply was reserved.');
  }
  const reserve = agentId ? 'reserve_agent_reply' : notice ? 'reserve_handoff_notice' : 'reserve_whatsapp_reply';
  const reservation = await rpc(reserve, {
    expected_version: version, phone_id: WHATSAPP_PHONE_NUMBER_ID, reply: body,
    ...(agentId ? { agent_id: agentId } : {}),
  });
  const recipient = await reservation.json();
  if (env.AUTO_REPLY_RECIPIENT_HASH && !matchesRecipient(recipient, env.AUTO_REPLY_RECIPIENT_HASH)) {
    throw new Error('Recipient outside test scope');
  }
  if (!/^[0-9]{6,15}$/.test(recipient)) throw new Error('Invalid WhatsApp recipient');

  const response = await post('https://graph.facebook.com/v25.0/' + WHATSAPP_PHONE_NUMBER_ID + '/messages',
    { Authorization: 'Bearer ' + WHATSAPP_ACCESS_TOKEN },
    { messaging_product: 'whatsapp', to: recipient, type: 'text', text: { body, preview_url: false } });
  const result = await response.json();
  const id = result.messages?.[0]?.id;
  if (!response.ok || !id?.startsWith('wamid.')) {
    throw new Error('Check Meta before retrying. HTTP ' + response.status + ', code ' + result.error?.code);
  }
  // Recording is idempotent. Never retry the external POST on an ambiguous failure.
  try {
    await rpc(agentId ? 'record_agent_reply' : 'record_whatsapp_reply', { meta_id: id });
  } catch {
    const error = new Error('WhatsApp accepted the message but the receipt was not confirmed. Do not resend.');
    error.name = 'ReceiptUnconfirmed';
    throw error;
  }
}

if (import.meta.main) {
  const [sourceId, version] = process.argv.slice(2);
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  await sendReply({ sourceId, version: Number(version), body: Buffer.concat(chunks).toString().trim() }, process.env);
  console.log('Meta accepted the reply and Supabase recorded it.');
}
