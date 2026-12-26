import { readJson, limit } from '../guard';
import { fail, requireAdmin } from '../admin';
import { embed, model } from '../../../../webhook/embeddings.mjs';

const reserved = ['ALL', 'CHAT', 'UNKNOWN', 'DELIVERY', 'RETURNS', 'FAQ', 'REVIEW'];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

export async function POST(request: Request) {
  const access = await requireAdmin(request);
  if (access instanceof Response) return access;
  const db = access.server;
  const input = await readJson(request);
  if (input instanceof Response) return input;
  if (input?.action === 'list') {
    const [products, articles] = await Promise.all([
      db.from('products').select('sku,name,price_mad,quantity,active,revision').order('sku'),
      db.from('policy_chunks').select('source_id,lang,topic,question,facts,active,revision').order('source_id').order('lang'),
    ]);
    if (products.error || articles.error) return fail('Could not load the store.', 503);
    return Response.json({ products: products.data, articles: articles.data });
  }

  const kind = text(input.kind), action = text(input.action);
  const revision = input.revision;
  if (!['product','article'].includes(kind) || !['create','update','archive','restore'].includes(action))
    return fail('Invalid action.');
  if (action !== 'create' && (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1)) return fail('Missing revision.');
  const product = kind === 'product';
  const table = product ? 'products' : 'policy_chunks';
  const sku = text(input.sku).toUpperCase();
  const source_id = text(input.source_id).toUpperCase();
  const lang = text(input.lang);
  if (product && (!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(sku) || reserved.includes(sku)))
    return fail('Choose a different SKU. Use letters, numbers, underscores or hyphens.');
  if (!product && (!/^AH-\d{2}$/.test(source_id) || !['en','fr','ar'].includes(lang)))
    return fail('Use a code like AH-03 and select a language.');

  const key = product ? { sku } : { source_id, lang };
  let values: Record<string, unknown>;
  if (action === 'archive' || action === 'restore') {
    values = { active: action === 'restore' };
  } else if (product) {
    const name = text(input.name);
    const price = text(input.price_mad);
    const stock = text(input.quantity);
    if (!name || name.length > 80 || /[\r\n]/.test(name)) return fail('Enter a product name up to 80 characters.');
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(price)) return fail('Enter a non-negative MAD price with up to two decimals.');
    if (!/^\d{1,9}$/.test(stock)) return fail('Stock must be a non-negative whole number.');
    values = { name, price_mad: Number(price), quantity: Number(stock) };
  } else {
    const question = text(input.question);
    const facts = [text(input.answer),text(input.extra)].filter(Boolean);
    const topic = text(input.topic);
    if (!['DELIVERY','RETURNS','FAQ'].includes(topic) || !question || question.length > 500 ||
        !text(input.answer) || facts.some(f => f.length > 300)) return fail('Check the topic, example question and answers.');
    try {
      const blocked = limit('index:' + access.user.id, 15);
      if (blocked) return blocked;
      const host = process.env.OLLAMA_EMBED_HOST ?? 'http://127.0.0.1:11434';
      const [embedding] = await embed([question], fetch, host);
      values = { topic, question, facts, model, embedding };
    } catch {
      return fail('Indexing failed. Check Ollama and try again. Nothing was saved.', 503);
    }
  }

  // Save text and vector together. A stale editor cannot overwrite another admin's changes.
  const mutation = action === 'create'
    ? db.from(table).insert({ ...key, ...values })
    : db.from(table).update(values).match({ ...key, revision });
  const { data, error } = await mutation.select('revision').maybeSingle();
  if (error?.code === '23505') return fail('This SKU or article translation already exists.', 409);
  if (error?.code === 'P0025') return fail('Archive a product before publishing another. Limit 25.', 409);
  if (error) return fail('Could not confirm the update. Refresh before retrying.', 503);
  if (!data) return fail('This entry changed. Refresh and reopen it.', 409);
  return Response.json({ revision: data.revision });
}
