import { policyPrompt, policySelections } from './policies.mjs';

// Qwen chooses an item. Only database values determine the price and stock.
const labels = {
  en: { available: 'In stock', soldOut: 'Out of stock', unknown: 'I can’t find that item in our catalog. Could you check the name or product code?' },
  fr: { available: 'En stock', soldOut: 'En rupture de stock', unknown: 'Je ne trouve pas cet article. Peux-tu vérifier son nom ou sa référence ?' },
  ar: { available: 'متوفر', soldOut: 'غير متوفر', unknown: 'لم أجد هذا المنتج في الكتالوج. هل يمكنك تأكيد اسمه أو رمزه؟' },
};

export function catalogPrompt(products) {
  const items = products.map(({ sku, name }) => [sku, name]);
  return [
    policyPrompt,
    'For price, stock or product search, set selection to the matching SKU.',
    'Use ALL for a catalog request or several possible products. Use UNKNOWN for unlisted products or colors.',
    'Example: "What do you sell?" selects ALL. Never give price or stock in CHAT.',
    'For other conversations use CHAT. If asked for their name, answer directly using chat history without greeting.',
    'Choose language from the latest message. For non-CHAT selections leave reply empty.',
    'Catalog data (SKU, name): ' + JSON.stringify(items),
  ].join(' ');
}

export function replyFormat(products) {
  return {
    type: 'object',
    properties: {
      language: { type: 'string', enum: Object.keys(labels) },
      selection: { type: 'string', enum: ['CHAT', 'ALL', 'UNKNOWN', ...policySelections, ...products.map(p => p.sku)] },
      reply: { type: 'string' },
    },
    required: ['language', 'selection', 'reply'], additionalProperties: false,
  };
}

export function renderReply({ language, selection, reply }, products) {
  if (!Object.hasOwn(labels, language)) return '';
  if (selection === 'CHAT') return typeof reply === 'string' ? reply.trim() : '';
  const text = labels[language];
  if (selection === 'UNKNOWN') return text.unknown;
  const items = selection === 'ALL' ? products : products.filter(p => p.sku === selection);
  if (!items.length) return text.unknown;
  return items.map(({ name, quantity, price_mad }) =>
    name + ' · ' + price_mad + ' MAD · ' + (quantity > 0 ? text.available : text.soldOut)
  ).join('\n');
}
