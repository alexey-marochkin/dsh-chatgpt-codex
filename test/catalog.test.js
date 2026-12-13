import { selectModels } from '../core.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withExperimentalModels, catalogRows, speedProvider } from '../catalog.js';

test('каталог автоматически поддерживает новые чат-модели, отсекая не-текстовые и лишние скорости', () => {
  const rows = catalogRows({ models: [
    {slug:'known',visibility:'list',service_tiers:[{id:'default'},{id:'priority'},{id:'ultrafast'},{id:'unknown'}]},
    {slug:'gpt-6.4-astra',visibility:'list',supported_reasoning_levels:[{effort:'low'},{effort:'xhigh'},{effort:'ultra'}],service_tiers:[{id:'priority'}]},
    {slug:'audio-only',visibility:'list',input_modalities:['audio']},
    {slug:'hidden',visibility:'hide'}
  ] }, [{id:'known'}]);
  assert.deepEqual(rows, [
    {id:'known',supported:true,tiers:['default','priority','ultrafast'],efforts:[]},
    {id:'gpt-6.4-astra',supported:true,experimental:true,extendedContext:true,tiers:['default','priority'],efforts:['low','xhigh']},
    {id:'audio-only',supported:false,tiers:['default'],efforts:[]}
  ]);
});

test('тарифы gpt-6.3-astra заданы явно, 1M контекст включается по настройке, а будущие модели получают синтезированный дескриптор', () => {
  const known = withExperimentalModels([{ id: 'gpt-5.5', contextWindow: 272000, cost: { tiers: [{ inputTokensAbove: 272000 }] } }]);
  const serverCatalog = { models: [
    { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', context_window: 272000, max_context_window: 872000, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'max' }] },
    { slug: 'gpt-5.5', display_name: 'GPT-5.5', visibility: 'list', context_window: 272000, max_context_window: 272000 },
    { slug: 'gpt-7-sol', display_name: 'GPT-7-Sol', visibility: 'list', context_window: 600000, input_modalities: ['text'], supports_search_tool: false, supported_reasoning_levels: [{ effort: 'medium' }, { effort: 'xhigh' }] }
  ] };
  const rows = catalogRows(serverCatalog, known);
  assert.equal(rows.find(row => row.id === 'gpt-6.3-astra').extendedContext, true);
  assert.equal(rows.find(row => row.id === 'gpt-5.5').extendedContext, undefined);
  assert.equal(rows.find(row => row.id === 'gpt-7-sol').extendedContext, undefined);
  const [astra, legacy, future] = selectModels(serverCatalog, known);
  assert.equal(astra.name, 'GPT-6.3-Astra');
  assert.equal(astra.contextWindow, 272000);
  assert.equal(legacy.contextWindow, 272000);
  const [astra1m, legacyIgnored] = selectModels(serverCatalog, known, { 'gpt-6.3-astra': true, 'gpt-5.5': true });
  assert.equal(astra1m.contextWindow, 1000000);
  assert.equal(legacyIgnored.contextWindow, 272000);
  assert.equal(astra.cost.input, 8);
  assert.equal(astra.cost.output, 40);
  assert.equal(astra.thinkingLevelMap.off, null);
  assert.equal(astra.thinkingLevelMap.minimal, null);
  assert.equal(astra.thinkingLevelMap.max, 'max');
  assert.equal(future.name, 'GPT-7-Sol');
  assert.equal(future.experimental, true);
  assert.equal(future.contextWindow, 600000);
  assert.deepEqual(future.input, ['text']);
  assert.equal(future.inputLimits, undefined);
  assert.equal(future.compat.supportsToolSearch, false);
  assert.deepEqual(future.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  assert.equal(future.thinkingLevelMap.xhigh, 'xhigh');
});

test('скорость доходит до payload, сохраняет обработчик, reasoning и инструменты', async () => {
  let options;
  const provider = speedProvider({streamSimple: (_m,_c,o) => {options=o; return 'stream';}}, () => 'priority');
  assert.equal(provider.streamSimple({id:'m'}, {}, {reasoning:'high',onPayload: body => ({...body,tools:['tool']})}), 'stream');
  assert.equal(options.reasoning, 'high');
  assert.deepEqual(await options.onPayload({model:'m'}), {model:'m',tools:['tool'],service_tier:'priority'});
});

const flag = Symbol.for('billion-context.native-ws-intercept');
const state = Symbol.for('billion-context.native-intercept-state');

// Имитирует установку перехватчика и живое состояние прокси в изолированном процессе тестов.
function enableProxy(t) {
  globalThis[flag] = true;
  globalThis[state] = {};
  t.after(() => { delete globalThis[flag]; delete globalThis[state]; });
}

test('при активном billion-context служебные вызовы не используют WebSocket чата', t => {
  const provider = speedProvider({ streamSimple: (_m, _c, options) => options }, () => 'default');
  const call = headers => provider.streamSimple({ id: 'm' }, {}, { sessionId: 's', headers, cacheRetention: 'short' });
  assert.equal(call({}).cacheRetention, 'short');
  enableProxy(t);
  assert.equal(call({}).cacheRetention, 'none');
  assert.equal(call({ 'x-bili-plugin-agent': 'main' }).cacheRetention, 'short');
});

test('основной запрос возвращает прокси бюджет до сжатия, не превышая лимиты запроса и модели', async t => {
  enableProxy(t);
  const provider = speedProvider({ streamSimple: (_m, _c, options) => options }, () => 'priority');
  const model = { id: 'm', contextWindow: 1000000, maxTokens: 64000 };
  const headers = { 'x-bili-plugin-agent': 'main' };
  const body = { max_output_tokens: 16, input: [{ type: 'additional_tools', tools: [{ name: 'tool' }] }] };
  const send = (payload, options = {}) => provider.streamSimple(model, {}, { headers, ...options }).onPayload(payload, model);
  assert.deepEqual(await send(body), { ...body, max_output_tokens: 64000, service_tier: 'priority' });
  assert.equal(body.max_output_tokens, 16);
  assert.equal((await send({ max_output_tokens: 2048 }, { maxTokens: 8192 })).max_output_tokens, 8192);
  assert.equal((await send(body, { maxTokens: 99000 })).max_output_tokens, 64000);
  assert.equal((await send(body, { maxTokens: 16 })).max_output_tokens, 16);
  assert.equal((await send(body, { headers: {} })).max_output_tokens, 16);
  assert.equal((await send({})).max_output_tokens, undefined);
  const onPayload = async request => { request.max_output_tokens = 500; };
  assert.equal((await send(body, { onPayload })).max_output_tokens, 500);
  delete globalThis[state]; // При выгрузке Billion Context флаг WebSocket остаётся в процессе.
  assert.equal((await send(body)).max_output_tokens, 16);
});

test('выбор скорости фиксируется при начале запроса', async () => {
  let speed = 'ultrafast';
  let options;
  const provider = speedProvider({streamSimple: (_m,_c,o) => {options=o;}}, () => speed);
  provider.streamSimple({id:'m'}, {}, {});
  speed = 'default';
  assert.equal((await options.onPayload({})).service_tier, 'ultrafast');
});


test('уровни рассуждения пересекаются с каталогом без подмены minimal на low', () => {
  const known = [{ id:'m',reasoning:true,thinkingLevelMap:{minimal:'low',xhigh:'xhigh',max:'max'} }];
  const catalog = {models:[{slug:'m',visibility:'list',supported_reasoning_levels:[{effort:'low'},{effort:'high'},{effort:'minimal'},{effort:'ultra'}]}]};
  assert.deepEqual(catalogRows(catalog, known)[0].efforts, ['low','high']);
  const model = selectModels(catalog, known)[0];
  assert.equal(model.thinkingLevelMap.low, 'low');
  assert.equal(model.thinkingLevelMap.medium, null);
  assert.equal(model.thinkingLevelMap.minimal, null);
  assert.equal(model.thinkingLevelMap.off, null);
});
