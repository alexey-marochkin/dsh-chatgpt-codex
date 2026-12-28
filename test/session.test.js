import assert from 'node:assert/strict';
import test from 'node:test';
import { accountKey } from '../catalog-cache.js';
import { replayMessages, sessionConnections } from '../core.js';
import { billionContextRoute, catalogRows, resolveCatalogModel, speedProvider, withExperimentalModels } from '../catalog.js';

const model = 'gpt-6.3-astra';
const account = accountKey('original');
const other = accountKey('other');
const state = Symbol.for('billion-context.native-intercept-state');

// Структура, которую DSH хранит в source.replayState после обработки сообщения pi-ai.
function assistant() {
  return { role: 'assistant', id: 'm', content: [{ type: 'reasoning', text: 'demo' }, { type: 'text', text: 'result' }],
    source: { kind: 'model', provider: 'chatgpt-codex', model, replayState: {
      response: { kind: 'pi-ai', version: 2, provider: 'openai-codex', api: 'openai-codex-responses', model, responseId: 'resp_test', stopReason: 'stop' },
      blocks: [{ type: 'reasoning', thinkingSignature: JSON.stringify({ type: 'reasoning', id: 'rs_test', encrypted_content: 'test' }) },
        { type: 'text', textSignature: JSON.stringify({ v: 1, id: 'msg_a', phase: 'final_answer' }) }]
    } } };
}

test('только доверенная копия собственного ответа получает внутреннее имя, журнал не меняется', () => {
  for (const tagged of [true, false]) {
    const a = assistant();
    if (tagged) a.source.replayState.response.codexAccount = account;
    const saved = structuredClone(a);
    Object.freeze(a.source);
    const u = { role: 'user' };
    const [before, replay] = replayMessages(Object.freeze([u, Object.freeze(a)]), model, account, account, assert.fail);
    assert.equal(before, u);
    assert.equal(replay.source.provider, 'openai-codex');
    assert.equal(replay.source.replayState, a.source.replayState);
    assert.deepEqual(a, saved);
  }
});

test('цитаты из контрольной точки DSH не становятся якорями нового запроса Codex', () => {
  const anchor = '\x3cbili-anchor rid="2544"\x3e\x3c/bili-anchor\x3e';
  const quoted = { type: 'text', text: `начало${anchor} ответ${anchor}\nхвост` };
  const checkpoint = { role: 'user', id: 'cp', source: { kind: 'compact-checkpoint', compactionId: 'generation' },
    content: [{ type: 'text', text: 'резюме' }, quoted, { type: 'image', attachment: { attachmentId: 'file' } }] };
  const saved = structuredClone(checkpoint);
  const prompt = { ...checkpoint, source: { kind: 'user' } };
  const reply = assistant();
  reply.content[1].text += anchor;
  const tool = { role: 'tool', content: [quoted] };
  const [clean, input, output, receipt] = replayMessages([checkpoint, prompt, reply, tool], model, account, account, assert.fail);
  assert.equal(clean.content[1].text, 'начало ответ\nхвост');
  assert.equal(clean.id, checkpoint.id);
  assert.equal(clean.source, checkpoint.source);
  assert.equal(clean.content[0], checkpoint.content[0]);
  assert.equal(clean.content[2], checkpoint.content[2]);
  assert.deepEqual(checkpoint, saved);
  assert.equal(input, prompt);
  assert.equal(output.content, reply.content);
  assert.equal(receipt, tool);
  assert.equal(replayMessages([clean], model, account, account, assert.fail)[0], clean);
});

test('чужая модель, API, версия, подпись, аккаунт и несовпадающий формат не попадают в родной replay', () => {
  for (const change of [
    a => { a.source.provider = 'openai-codex'; }, a => { a.source.provider = 'other'; },
    a => { a.source.kind = 'other'; }, a => { a.source.model = 'other'; },
    (_, r) => { r.api = 'openai-responses'; }, (_, r) => { r.provider = 'other'; },
    (_, r) => { r.version = 3; }, (_, r) => { r.kind = 'other'; }, (_, r) => { r.model = 'other'; },
    (a, r) => { r.model = a.source.model = 'other'; }, (_, r) => { r.codexAccount = other; },
    (_, r) => { r.stopReason = 'aborted'; }, a => { a.source.replayState.blocks.pop(); },
    a => { a.source.replayState.blocks[0].thinkingSignature = 'broken'; },
    a => { a.source.replayState.blocks[0].thinkingSignature = '{"type":"function_call"}'; }
  ]) {
    const a = assistant();
    change(a, a.source.replayState.response);
    let count = 0;
    const [plain] = replayMessages([a], model, account, account, () => count++);
    assert.equal(count, 1);
    assert.equal(plain.source.replayState, undefined);
    assert.equal(plain.content, a.content);
    assert.ok(a.source.replayState);
  }
  assert.equal(replayMessages([assistant()], model, other, account, () => {})[0].source.replayState, undefined);
  const switched = assistant();
  switched.source.replayState.response.codexAccount = other;
  const mixed = replayMessages([assistant(), switched], model, account, account, () => {});
  assert.ok(mixed.every(m => !m.source.replayState));
});

test('подмена маршрута, модели и поколения не прерывает активный сокет; очередь отменяется отдельно', async () => {
  const closed = [];
  const pool = sessionConnections(id => closed.push(id));
  const first = await pool.acquire('a');
  first.select(undefined, model, account, 272000);
  const waiting = pool.acquire('a');
  const cancel = new AbortController();
  const cancelled = pool.acquire('a', cancel.signal);
  cancel.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  const parallel = await pool.acquire('b');
  parallel.select('generation', model, account, 272000);
  parallel.release();
  assert.deepEqual(closed, []);
  first.release();
  const second = await waiting;
  second.select('generation', model, account, 272000);
  assert.deepEqual(closed, ['a']);
  second.release();
  for (const args of [['generation', model, account, 272000], ['next', model, account, 272000],
    ['next', 'sol', account, 272000], ['next', 'sol', other, 272000], ['next', 'sol', other, 1000000]]) {
    const slot = await pool.acquire('a');
    slot.select(...args);
    slot.release();
  }
  assert.deepEqual(closed, Array(5).fill('a'));
  const live = await pool.acquire('b');
  pool.retire('b');
  assert.equal(closed.length, 5);
  live.release();
  assert.equal(closed.at(-1), 'b');
  pool.clear();
  assert.equal(closed.at(-1), 'a');
});

test('Astra и Sol не завышают каталожный вход и не вычитают резерв дважды', () => {
  const known = withExperimentalModels([]);
  const resolve = (slug, max, output, base = 272000) => resolveCatalogModel({ slug, visibility: 'list',
    context_window: base, max_context_window: max, max_output_tokens: output }, known, true);
  const big = resolve(model, 872000);
  assert.equal(big.contextWindow, 1000000);
  assert.equal(big.contextWindow - big.maxTokens, 872000);
  assert.equal(resolve('gpt-6.2-sol', 872000, 32000).contextWindow, 904000);
  assert.equal(resolve(model, 512000).contextWindow, 512000);
  assert.equal(resolve(model, undefined).contextWindow, 272000);
  assert.equal(resolve('unrelated', 872000).contextWindow, 872000);
  assert.equal(resolve('unrelated-astra', 872000).contextWindow, 872000);
  assert.equal(resolve(model, 16384, 4096, 8192).maxTokens, 4096);
  assert.ok(resolve('small', 4096, undefined, 4096).maxTokens < 4096);
  assert.equal(resolve('invalid', 31, 15, 31), null);
  const provider = speedProvider({ streamSimple: (m, _c, options) => [m.contextWindow, options.maxTokens] }, () => 'default');
  assert.deepEqual(provider.streamSimple(big, {}, { maxTokens: 4096 }), [876096, 4096]);
  assert.deepEqual(provider.streamSimple(big, {}, { maxTokens: 256000 }), [1000000, 128000]);
  assert.throws(() => provider.streamSimple(big, {}, { maxTokens: 5 }), /16/);
  assert.throws(() => provider.streamSimple(big, {}, { maxTokens: NaN }), /16/);
  assert.equal(big.contextWindow, 1000000);
  const [unavailable] = catalogRows({ models: [{ slug: model, visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] }] }, known);
  assert.equal(unavailable.persistent, undefined);
});

test('поздняя смена маршрута не поднимает бюджет прямого запроса по старому решению', async t => {
  let generation = 'v1';
  globalThis[state] = { dshRoute: id => id === 's' ? generation : undefined };
  t.after(() => { delete globalThis[state]; });
  const provider = speedProvider({ streamSimple: (_m, _c, o) => o }, () => 'default', () => ({ main: true, route: billionContextRoute('s') }));
  const options = provider.streamSimple({ id: model, maxTokens: 128000 }, {}, { sessionId: 's', onPayload() { generation = undefined; } });
  await assert.rejects(options.onPayload({ store: false, max_output_tokens: 16 }), /Маршрут/);
});
