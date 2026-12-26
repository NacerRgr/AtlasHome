import { readJson, limit } from '../guard';
import { fail, requireAdmin } from '../admin';

export async function POST(request: Request) {
  const access = await requireAdmin(request);
  if (access instanceof Response) return access;
  const { db, user, server } = access;
  const admin = server.auth.admin;
  const input = await readJson(request);
  if (input instanceof Response) return input;
  if (input?.action === 'list') {
    const { data: staff, error } = await db.from('staff').select('user_id,role');
    if (error) return fail('Cannot load staff.', 503);
    const roles = new Map(staff.map(row => [row.user_id, row.role]));
    const members = [];
    for (let page = 1; ; page++) {
      const result = await admin.listUsers({ page, perPage: 100 });
      if (result.error) return fail('Cannot load accounts.', 503);
      for (const account of result.data.users) {
        const role = roles.get(account.id);
        if (!role && !account.app_metadata.team && !account.invited_at) continue;
        members.push({ id: account.id, email: account.email, role: role ?? 'disabled',
          pending: !account.email_confirmed_at });
      }
      if (result.data.users.length < 100) break;
    }
    return Response.json({ members });
  }

  let target = typeof input.id === 'string' ? input.id : '';
  let next = typeof input.role === 'string' ? input.role : '';
  if (input?.action === 'invite') {
    const blocked = limit('invite:' + user.id, 5);
    if (blocked) return blocked;
    const email = typeof input.email === 'string' ? input.email.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return fail('Enter a valid email.');
    const { data, error } = await admin.inviteUserByEmail(email, { redirectTo: 'http://127.0.0.1:3000/' });
    if (error) return fail('Invite failed. Check for an existing account or Supabase email restrictions.');
    target = data.user.id;
    next = 'agent';
  } else {
    if (input?.action !== 'role' || typeof target !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(target)
        || !['admin', 'agent', 'disabled'].includes(next)) return fail('Invalid change.');
    if (target === user.id) return fail('You cannot change your own access.', 403);
    const { data } = await db.from('staff').select('role').eq('user_id', target).maybeSingle();
    const account = (await admin.getUserById(target)).data.user;
    if (!account || (!data && !account.app_metadata.team && !account.invited_at)) return fail('Unknown member.');
    if (next === 'admin' && !account.email_confirmed_at) return fail('Wait for the invitation to be accepted.');
    if (next === 'disabled') {
      // Keep disabled accounts visible for reactivation. Only staff rows grant access.
      const { error } = await admin.updateUserById(target, { app_metadata: { team: true } });
      if (error) return fail('Cannot update this account.');
    }
  }
  // Run as the signed-in administrator so Postgres checks permissions again.
  const { error } = await db.rpc('set_staff_role', { target, new_role: next === 'disabled' ? null : next });
  if (error?.code === '23503') return fail('Release assigned conversations before disabling access.', 409);
  if (error) return fail(input.action === 'invite' ? 'Invite sent. Refresh and enable agent access.' : 'Access change failed.', 409);
  return Response.json({ ok: true });
}
