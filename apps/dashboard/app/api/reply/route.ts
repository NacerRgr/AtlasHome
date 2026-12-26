import { dashboardReply } from '../../../../webhook/dashboard-reply.mjs';
import { serverEnvironment } from '../admin';
import { guard, limit, readJson } from '../guard';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const denied = guard(request);
  if (denied) return denied;
  const input = await readJson(request, 32768);
  if (input instanceof Response) return input;
  return dashboardReply(input, request.headers.get('authorization'), await serverEnvironment(),
    fetch, (id: string) => limit('reply:' + id, 30));
}
