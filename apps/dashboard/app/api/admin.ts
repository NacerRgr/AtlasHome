import { guard, limit } from './guard';
import { createClient } from '@supabase/supabase-js';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

export function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}

export async function serverEnvironment() {
  const local = parseEnv(await readFile('../../.env', 'utf8').catch(() => ''));
  return { ...local, ...process.env };
}

export async function requireAdmin(request: Request, signal?: AbortSignal) {
  const denied = guard(request);
  if (denied) return denied;
  const authorization = request.headers.get('authorization')!;
  const env = await serverEnvironment();
  const auth = { persistSession: false, autoRefreshToken: false };
  const db = createClient(env.SUPABASE_URL!, env.SUPABASE_PUBLISHABLE_KEY!, {
    auth, global: {
      headers: { Authorization: authorization },
      ...(signal && { fetch: (url: RequestInfo | URL, init?: RequestInit) =>
        fetch(url, { ...init, signal, cache: 'no-store' }) }),
    },
  });
  const { data: { user }, error: authError } = await db.auth.getUser(authorization.slice(7));
  if (authError && (!authError.status || authError.status >= 500 || authError.status === 429))
    return fail('Supabase authentication unavailable.', 503);
  if (!user) return fail('Sign in again.', 401);
  const { data: role, error } = await db.rpc('current_staff_role');
  if (error) return fail('Supabase role check unavailable.', 503);
  if (role !== 'admin') return fail('Admin access required.', 403);

  const throttled = limit('admin:' + user.id, 90);
  if (throttled) return throttled;
  const server = createClient(env.SUPABASE_URL!, env.SUPABASE_SECRET_KEY!, { auth });
  return { db, user, server };
}
