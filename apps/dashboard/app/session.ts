import type { SupabaseClient } from '@supabase/supabase-js';

const idleMs = 30 * 60_000;
const activityKey = 'atlas-activity';

// Background polling and token refresh must never count as user activity.
export function watchSession(client: SupabaseClient, role: string, lock: (reason: string) => void) {
  let last = Number(sessionStorage.getItem(activityKey)) || Date.now();
  let stopped = false;
  let checking = false;
  const controller = new AbortController();
  const options = { signal: controller.signal, passive: true };

  function stop(reason: string) {
    if (stopped) return;
    stopped = true;
    controller.abort();
    lock(reason);
  }

  function expired() {
    if (Date.now() - last >= idleMs) stop('Signed out after 30 minutes of inactivity.');
    return stopped;
  }

  function activity() {
    if (expired()) return;
    last = Date.now();
    sessionStorage.setItem(activityKey, String(last));
  }

  async function verify() {
    if (expired() || checking || document.hidden) return;
    checking = true;
    const { data, error } = await client.rpc('current_staff_role')
      .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
    checking = false;
    if (error) stop('Could not verify staff access. Sign in again.');
    else if (data !== role) stop('Your access changed. Sign in again.');
  }

  if (expired()) return;
  sessionStorage.setItem(activityKey, String(last));
  for (const event of ['pointerdown','keydown','wheel','touchstart']) window.addEventListener(event, activity, options);
  document.addEventListener('visibilitychange', verify, options);
  const timer = setInterval(verify, 60000);
  return () => {
    stopped = true;
    clearInterval(timer);
    controller.abort();
  };
}
