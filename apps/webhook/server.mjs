import { safeFetch } from './retry.mjs';
import express from 'express';
import { verifySubscription, receiveEvents, reply } from './controllers/whatsapp.mjs';
import { createServer } from 'node:http';

export async function notifyN8n() {
  const origin = process.env.N8N_ORIGIN ?? 'http://127.0.0.1:5678';
  const result = await safeFetch(fetch, origin + '/webhook/atlas-whatsapp-text', {
    method: 'POST', redirect: 'error',
  }, { timeout: 3000, budget: 11000 });
  await result.body?.cancel();
  if (!result.ok) throw new Error('Workflow unavailable');
}

export function callbackServer({ verifyToken, appSecret, phoneId, save, notify = notifyN8n }) {
  const app = express();
  app.disable('x-powered-by');
  app.enable('case sensitive routing');
  app.enable('strict routing');

  const path = '/webhooks/whatsapp';
  // Express normally maps HEAD to GET. The callback only accepts GET and POST.
  app.head(path, (req, res) => reply(res, 405));
  app.get(path, (req, res) => verifySubscription(req, res, verifyToken));
  app.post(path, receiveEvents({ appSecret, phoneId, save, notify }));
  app.all(path, (req, res) => reply(res, 405));
  app.use((req, res) => reply(res, 404));
  app.use((error, req, res, next) => {
    if (!res.headersSent) reply(res, 400);
  });

  // Preserve the existing Node server lifecycle and connection limits.
  const server = createServer({
    headersTimeout: 10000, requestTimeout: 20000, connectionsCheckingInterval: 5000,
  }, app);
  server.maxConnections = 64;
  return server;
}

export async function saveEvents(url, secret, events, request = fetch) {
  const result = await safeFetch(request, url, {
    method: 'POST', redirect: 'error',
    headers: { apikey: secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ events }),
  }, { timeout: 3000, budget: 8000 });
  if (!result.ok) throw new Error('Inbox HTTP ' + result.status);
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('Missing configuration: ' + name);
  return value;
}

if (import.meta.main) {
  const project = new URL(required('SUPABASE_URL'));
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.origin)) {
    throw new Error('Expected a hosted Supabase project URL');
  }
  const secret = required('SUPABASE_SECRET_KEY');
  const server = callbackServer({
    appSecret: required('META_APP_SECRET'),
    verifyToken: required('WHATSAPP_VERIFY_TOKEN'),
    phoneId: required('WHATSAPP_PHONE_NUMBER_ID'),
    save: events => saveEvents(project.origin + '/rest/v1/rpc/accept_whatsapp_events', secret, events),
  });
  const host = process.env.WEBHOOK_HOST ?? '127.0.0.1';
  server.listen(8787, host, () => console.log('WhatsApp callback listening on ' + host + ':8787'));
}
