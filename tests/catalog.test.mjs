import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogPrompt, renderReply, replyFormat } from '../apps/webhook/catalog.mjs';

const mug = { sku: 'MUG-BLUE', name: 'Blue ceramic mug', price_mad: 95, quantity: 12 };
const sand = { ...mug, sku: 'MUG-SAND', name: 'Sand ceramic mug', quantity: 0 };
const products = [mug, sand];

test('catalog exposes only names and codes to the model', () => {
  assert.doesNotMatch(catalogPrompt(products), /95|12/);
  assert.deepEqual(replyFormat(products).properties.selection.enum,
    ['CHAT', 'ALL', 'UNKNOWN', 'DELIVERY', 'RETURNS', 'FAQ', 'REVIEW', mug.sku, sand.sku]);
});

test('database controls price and stock, even when generated text conflicts', () => {
  const choice = { language: 'en', selection: mug.sku, reply: 'Free today!' };
  assert.equal(renderReply(choice, products), 'Blue ceramic mug · 95 MAD · In stock');
  assert.equal(renderReply(choice, [{ ...mug, price_mad: 105, quantity: 0 }]),
    'Blue ceramic mug · 105 MAD · Out of stock');
  assert.match(renderReply({ language: 'fr', selection: sand.sku }, products), /En rupture de stock/);
  assert.match(renderReply({ language: 'ar', selection: mug.sku }, products), /متوفر/);
});

test('list and unknown selections never use invented facts', () => {
  assert.equal(renderReply({ language: 'en', selection: 'ALL' }, products).split('\n').length, 2);
  for (const selection of ['UNKNOWN', 'MUG-RED']) {
    assert.match(renderReply({ language: 'en', selection, reply: '999 MAD' }, products), /can’t find/);
  }
});
