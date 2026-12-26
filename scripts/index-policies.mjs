import { embed, model } from '../apps/webhook/embeddings.mjs';
import documents from '../apps/webhook/knowledge.json' with { type: 'json' };

const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL) || !SUPABASE_SECRET_KEY) {
  throw new Error('Missing Supabase server configuration');
}
const rows = documents.flatMap(doc => ['en', 'fr', 'ar'].map(lang => ({
  source_id: doc.id, topic: doc.topic, lang, facts: doc[lang], model, question: doc.search[lang],
})));
const vectors = await embed(rows.map(r => r.question), fetch, 'http://127.0.0.1:11434');
const payload = rows.map((row, i) => ({ ...row, embedding: vectors[i] }));
const result = await fetch(SUPABASE_URL + '/rest/v1/policy_chunks?on_conflict=source_id,lang&select=source_id,lang', {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
  headers: { apikey: SUPABASE_SECRET_KEY, 'Content-Type': 'application/json',
    Prefer: 'resolution=ignore-duplicates,return=representation' },
  body: JSON.stringify(payload),
});
if (!result.ok) throw new Error('Indexing failed: HTTP ' + result.status);
console.log('Added ' + (await result.json()).length + ' missing translations. Existing records kept.');
