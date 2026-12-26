import { requireAdmin, serverEnvironment, fail } from '../admin';
import { checkServices, type Check } from './checks';

export async function GET(request: Request) {
  const start = performance.now();
  // A verified login and current_staff_role query already exercise Auth and Postgres.
  const access = await requireAdmin(request, AbortSignal.timeout(6000)).catch(()=>null);
  if (!access) return fail('Could not verify admin access with Supabase.', 503);
  if (access instanceof Response) return access;
  const database: Check = {
    name:'Supabase', state:'ready', detail:'Authentication and database role check passed.',
    ms:Math.round(performance.now()-start),
  };
  const services = await checkServices(await serverEnvironment());
  return Response.json({ checkedAt:Date.now(), checks:[database,...services] },
    { headers:{'Cache-Control':'private, no-store'} });
}
