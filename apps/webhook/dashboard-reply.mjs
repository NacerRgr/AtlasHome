import { safeFetch } from './retry.mjs';
import { sendReply } from './reply.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** @param {((id: string) => Response | undefined)} [checkLimit] */
export async function dashboardReply(input, authorization, env, request = fetch, checkLimit = (_id) => undefined) {
  function fail(status, error) {
    return Response.json({ error }, { status });
  }
  if (!/^Bearer [^\s]+$/.test(authorization ?? '')) return fail(401, 'Please sign in again.');
  const { threadId, sourceId, requestId, version, body } = input ?? {};
  if (typeof threadId !== 'string' || typeof sourceId !== 'string' || typeof requestId !== 'string' || !uuid.test(requestId) || !uuid.test(threadId) || !uuid.test(sourceId) || !Number.isSafeInteger(version) || version < 0 ||
      typeof body !== 'string' || !body.trim() || body.length > 4096) {
    return fail(400, 'Check the conversation and reply text.');
  }
  const { SUPABASE_URL: base, SUPABASE_PUBLISHABLE_KEY: key, AUTO_REPLY_CUSTOMER_ID: customer } = env;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base) || !key || !uuid.test(customer) ||
      !/^[a-f0-9]{64}$/.test(env.AUTO_REPLY_RECIPIENT_HASH ?? '')) {
    return fail(503, 'The test sender is not configured.');
  }
  const read = path => safeFetch(request, base + path, {
    headers: { apikey: key, Authorization: authorization },
    cache: 'no-store', redirect: 'error',
  });
  let agentId;
  try {
    const auth = await read('/auth/v1/user');
    if (auth.status >= 500 || auth.status === 429) throw new Error('Auth unavailable');
    if (!auth.ok) return fail(401, 'Please sign in again.');
    agentId = (await auth.json()).id;
    if (!uuid.test(agentId)) return fail(401, 'Please sign in again.');
    const denied = checkLimit(agentId);
    if (denied) return denied;
    // Use the staff session and its row policies before accessing the server-only sender.
    const query = new URLSearchParams({
      select: 'id,conversations!inner(id)', id: 'eq.' + sourceId,
      conversation_id: 'eq.' + threadId, sender: 'eq.customer',
      'conversations.customer_id': 'eq.' + customer, 'conversations.assignee': 'eq.' + agentId,
      'conversations.version': 'eq.' + version, 'conversations.state': 'eq.HUMAN_ACTIVE',
    });
    const check = await read('/rest/v1/messages?' + query);
    if (check.status >= 500 || check.status === 429) throw new Error('Inbox unavailable');
    if (!check.ok) return fail(403, 'Cannot verify access to this chat.');
    if ((await check.json()).length !== 1) return fail(409, 'Only your assigned test chat can receive replies. Refresh and check ownership.');
  } catch {
    return fail(503, 'Could not verify access. No reply was sent.');
  }

  try {
    await sendReply({ sourceId, requestId, version, body: body.trim(), agentId }, env, request);
    return Response.json({ accepted: true });
  } catch (error) {
    if (error.name === 'ReceiptUnconfirmed') {
      return Response.json({ accepted: true, warning: error.message }, { status: 202 });
    }
    if (error.message.startsWith('reserve_agent_reply failed')) {
      return fail(409, 'Reply unavailable. Check for a newer message, a duplicate send or an expired messaging window.');
    }
    if (error.message.includes('No new reply was reserved')) {
      return fail(503, 'WhatsApp authentication failed. Ask the administrator to check the Meta token.');
    }
    return fail(502, 'Delivery unconfirmed. Check WhatsApp before trying again.');
  }
}
