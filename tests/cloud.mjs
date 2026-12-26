import assert from 'node:assert/strict';

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = process.env;
assert.ok(SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'));
const headers = { apikey: SUPABASE_PUBLISHABLE_KEY };
const health = await fetch(new URL('/auth/v1/health', SUPABASE_URL), { headers });
assert.equal(health.status, 200, 'Supabase Auth health check failed');
for (const table of ['messages', 'whatsapp_inbox', 'orders']) {
  const response = await fetch(new URL('/rest/v1/' + table + '?select=*&limit=1', SUPABASE_URL), {
    headers, method: 'HEAD',
  });
  assert.ok([401, 403].includes(response.status), table + ' returned ' + response.status);
}
console.log('Hosted Auth is healthy. Anonymous reads denied on messages, inbox and orders.');
