import test from 'node:test';
import assert from 'node:assert/strict';
import docs from '../apps/webhook/knowledge.json' with { type: 'json' };
import { answerPolicy, needsReview } from '../apps/webhook/policies.mjs';

test('route specific orders and unsupported shipping questions to review', () => {
  for (const text of ['Do you ship to Canada?', 'Livrez-vous en Espagne ?', 'الشحن إلى فرنسا؟',
    'Where is my order AT-1042?', 'Suivi de ma commande', 'أين طلبي؟', 'Express delivery?']) {
    assert.ok(needsReview(text), text);
  }
  for (const text of ['What is the delivery cost?', 'Livraison au Maroc ?', 'الشحن إلى المغرب؟']) {
    assert.ok(!needsReview(text), text);
  }
});

const vector = Array(1024).fill(0.03125);
const embed = () => Response.json({ embeddings: [vector] });
for (const language of ['en', 'fr', 'ar']) {
  for (const doc of docs) {
    test('grounded ' + language + ' ' + doc.id, async () => {
      const facts = doc[language];
      const result = await answerPolicy('Question', { language, selection: doc.topic },
        async (path, method, args) => {
          assert.equal(path, 'rpc/search_policies');
          assert.equal(method, 'POST');
          assert.equal(args.language_code, language);
          assert.deepEqual(args.query_vector, vector);
          return [{ topic: doc.topic, source_id: doc.id, facts, similarity: 0.8 }];
        }, async (url, opts) => {
          if (url.endsWith('/embed')) return embed();
          const prompt = JSON.parse(opts.body);
          assert.ok(prompt.messages[0].content.includes(facts[0]));
          return Response.json({ done_reason: 'stop', message: { content: JSON.stringify({ answer: facts[0] }) } });
        });
      assert.equal(result, facts[0] + ' [Atlas Home · ' + doc.id + ']');
    });
  }
}

test('weak, conflicting, missing or ambiguous evidence cannot generate policy claims', async () => {
  const match = { topic:'DELIVERY', similarity:0.65, facts:['30 MAD'] };
  for (const rows of [[], [{ ...match, similarity:0.3 }], [{ ...match, topic:'RETURNS' }], [match, match]]) {
    let calls = 0;
    const answer = await answerPolicy('How much?', { language:'en', selection:'DELIVERY' },
      async () => rows, async () => { calls++; return embed(); });
    assert.equal(calls,1);
    assert.match(answer,/agent/);
  }
});

test('reject invented facts and invalid embeddings', async () => {
  for (const invalid of [false,true]) {
    const result = answerPolicy('Shipping?', { language:'en', selection:'DELIVERY' },
      async () => [{ topic:'DELIVERY', similarity:0.9, facts:['30 MAD'] }],
      async url => url.endsWith('/embed') && !invalid ? embed() :
        Response.json({ done_reason:'stop', message:{ content:'{"answer":"999 MAD"}' } }));
    if (invalid) await assert.rejects(result,/Policy retrieval or generation unavailable/);
    else assert.match(await result,/agent/);
  }
});

test('custom store FAQ uses the approved answer and source ID', async () => {
  const result = await answerPolicy('Do you offer gift wrapping?', { language:'en',selection:'FAQ' },
    async () => [{topic:'FAQ',source_id:'AH-03',facts:['Gift wrapping costs 5 MAD.'],similarity:0.93}],
    async url => url.endsWith('/embed') ? embed() : Response.json({done_reason:'stop',
      message:{content:JSON.stringify({answer:'Gift wrapping costs 5 MAD.'})}}));
  assert.equal(result,'Gift wrapping costs 5 MAD. [Atlas Home · AH-03]');
});
