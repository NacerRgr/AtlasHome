export type Check = {
  name: string;
  state: 'ready' | 'attention' | 'down' | 'unknown';
  detail: string;
  ms: number | null;
};

const ready = (detail: string) => ({state:'ready' as const, detail});
const attention = (detail: string) => ({state:'attention' as const, detail});
const down = (detail: string) => ({state:'down' as const, detail});

// Only fixed, read-only targets. Never pass response bodies or credentials to the browser.
export async function checkServices(env: Record<string,string | undefined>, request = fetch) {
  const docker = env.DASHBOARD_IN_DOCKER === '1';
  const local = 'http://127.0.0.1';
  const get = (url: string, headers?: Record<string,string>) => request(url, {
    method:'GET', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(5000), headers,
  });
  async function check(name: string, probe: () => Promise<Pick<Check,'state'|'detail'>>): Promise<Check> {
    const start = performance.now();
    try {
      const result = await probe();
      return {name, ...result, ms:result.state === 'unknown' ? null : Math.round(performance.now()-start)};
    } catch (error) {
      const timeout = error instanceof Error && error.name === 'TimeoutError';
      return {name, state:'down', detail:timeout ? 'No response within 5 seconds.' : 'Unreachable. Check the service and its network.', ms:null};
    }
  }
  return Promise.all([
    check('WhatsApp', async () => {
      const id = env.WHATSAPP_PHONE_NUMBER_ID;
      const token = env.WHATSAPP_ACCESS_TOKEN;
      if (!id || !/^\d+$/.test(id) || !token) return attention('Check the phone ID and access token.');
      const r = await get('https://graph.facebook.com/v25.0/'+id+'?fields=id', {Authorization:'Bearer '+token});
      const data = await r.json().catch(()=>null);
      if (data?.error?.code === 190 || r.status === 401) return attention('Token rejected. Update it and reload the dashboard and responder containers.');
      if (r.status === 403) return attention('Check Meta permissions for the test number.');
      if (r.status === 429) return attention('Meta rate limit reached. Wait before checking again.');
      return r.ok && data?.id === id ? ready('Meta confirmed access to the configured number.') : down('Could not verify the configured number.');
    }),
    check('Webhook', async () => {
      const r = await get((docker ? 'http://webhook:8787' : local+':8787')+'/webhooks/whatsapp');
      // A request without the verification token must be refused.
      return r.status === 403 ? ready('Callback rejected a missing verification token.') : attention('Unexpected response from the callback.');
    }),
    check('Cloudflare Tunnel', async () => {
      if (!docker) return {state:'unknown',detail:'Run the dashboard in Docker to check the tunnel.'};
      const r = await get('http://cloudflared:20241/ready');
      return r.ok ? ready('Tunnel connected to Cloudflare.') : down('Check the cloudflared container.');
    }),
    check('n8n', async () => {
      const r = await get((docker ? 'http://n8n:5678' : local+':5678')+'/healthz/readiness');
      return r.ok ? ready('Workflow engine is ready.') : down('Workflow engine is not ready.');
    }),
    check('Responder', async () => {
      if (!docker) return {state:'unknown',detail:'Run the dashboard in Docker to check the responder.'};
      const r = await get('http://responder:8080/healthz');
      const data = r.ok && await r.json().catch(()=>null);
      if (typeof data?.busy !== 'boolean') return down('Check the responder container.');
      return ready(data.busy ? 'Processing a request.' : 'Ready for new requests.');
    }),
    check('Ollama', async () => {
      const r = await get((docker ? 'http://host.docker.internal:11434' : local+':11434')+'/api/tags');
      const data = r.ok && await r.json().catch(()=>null);
      if (!Array.isArray(data?.models)) return down('Start Ollama on your Mac.');
      const missing = ['qwen3:4b','qwen3-embedding:0.6b'].filter(name =>
        !data.models.some((m: {name:string}) => m.name === name));
      return missing.length ? attention('Missing model · '+missing.join(', ')) : ready('Chat and embedding models installed.');
    }),
  ]);
}
