import { sendReply } from './reply.mjs';

const destinations = {
  claim: 'HUMAN_ACTIVE', release: 'WAITING_FOR_AGENT',
  pause: 'WAITING_FOR_AGENT', resume: 'AI_ACTIVE',
};

export async function operate(action, env, request = fetch, readText) {
  if (!['status', 'reply', ...Object.keys(destinations)].includes(action)) {
    throw new Error('Use status, claim, reply, resume, release or pause');
  }
  const { SUPABASE_URL: base, SUPABASE_PUBLISHABLE_KEY: key, AUTO_REPLY_CUSTOMER_ID: customer,
    AGENT_EMAIL: email, AGENT_PASSWORD: password } = env;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base) || !key || !email || !password ||
      !customer || !/^[a-f0-9]{64}$/.test(env.AUTO_REPLY_RECIPIENT_HASH ?? '')) {
    throw new Error('Missing local agent credentials or test account configuration');
  }

  let token;
  async function api(path, payload) {
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const result = await request(base + path, {
      method: payload ? 'POST' : 'GET', headers, redirect: 'error',
      signal: AbortSignal.timeout(15000), body: payload && JSON.stringify(payload),
    });
    if (!result.ok) throw new Error('Staff request failed (HTTP ' + result.status + '). Refresh status.');
    if (result.status !== 204) return result.json();
  }

  const login = await api('/auth/v1/token?grant_type=password', { email, password });
  token = login.access_token;
  if (!token || !login.user?.id) throw new Error('Invalid staff session');
  try {
    const query = new URLSearchParams({
      select: 'id,state,version,assignee', customer_id: 'eq.' + customer, state: 'neq.CLOSED',
    });
    const [thread] = await api('/rest/v1/conversations?' + query);
    if (!thread) return 'No visible test chat. Agents see queued chats and their own assignments.';
    const owned = thread.state === 'HUMAN_ACTIVE' && thread.assignee === login.user.id;
    if (action === 'status' || action === 'reply') {
      const messages = await api('/rest/v1/messages?' + new URLSearchParams({
        select: 'id,sender,body', conversation_id: 'eq.' + thread.id, order: 'created_at.desc,id.desc', limit: '10',
      }));
      if (action === 'status') {
        return [thread.state, ...messages.reverse().map(m => m.sender + ' ' + JSON.stringify(m.body))].join('\n');
      }
      if (!owned) throw new Error('Claim this conversation before replying');
      const source = messages.find(m => m.sender === 'customer');
      if (!source) throw new Error('No recent customer message');
      const body = (await readText()).trim();
      if (!body) return 'Cancelled';
      // Auth establishes the actor. The server checks ownership again at send time.
      await sendReply({ sourceId: source.id, version: thread.version, body, agentId: login.user.id }, env, request);
      return 'Meta accepted your reply. AI remains paused.';
    }

    if (action === 'claim' && thread.state !== 'WAITING_FOR_AGENT') throw new Error('No waiting request');
    if (action === 'release' && !owned) throw new Error('You do not own this conversation');
    if (action === 'pause' && !['NEW','AI_ACTIVE'].includes(thread.state)) throw new Error('Already paused');
    if (action === 'resume' && !owned && thread.state !== 'WAITING_FOR_AGENT') throw new Error('No paused chat to resume');
    const destination = destinations[action];
    await api('/rest/v1/rpc/transition_conversation', {
      thread_id: thread.id, expected_version: thread.version, destination,
    });
    return destination;
  } finally {
    await api('/auth/v1/logout?scope=local', {}).catch(() => console.error('Could not close the temporary session.'));
  }
}

if (import.meta.main) {
  try {
    console.log(await operate(process.argv[2], process.env, fetch, async () => {
      const { createInterface } = await import('node:readline/promises');
      const terminal = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await terminal.question('WhatsApp reply to the test number (Enter to send, blank to cancel): ');
      } finally {
        terminal.close();
      }
    }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
