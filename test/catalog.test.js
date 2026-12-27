import { selectModels } from '../core.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withExperimentalModels, catalogRows, speedProvider, formatUtcTimestamp, persistentInstructions, resolvePersistentBudget, billionContextRoute } from '../catalog.js';

test('каталог автоматически поддерживает новые чат-модели, отсекая не-текстовые и лишние скорости', () => {
  const rows = catalogRows({ models: [
    {slug:'known',visibility:'list',service_tiers:[{id:'default'},{id:'priority'},{id:'ultrafast'},{id:'unknown'}]},
    {slug:'gpt-6.4-astra',visibility:'list',supported_reasoning_levels:[{effort:'low'},{effort:'xhigh'},{effort:'ultra'}],service_tiers:[{id:'priority'}]},
    {slug:'audio-only',visibility:'list',input_modalities:['audio']},
    {slug:'hidden',visibility:'hide'}
  ] }, [{id:'known'}]);
  assert.deepEqual(rows, [
    {id:'known',supported:true,tiers:['default','priority','ultrafast'],efforts:[]},
    {id:'gpt-6.4-astra',supported:true,experimental:true,tiers:['default','priority'],efforts:['low','xhigh']},
    {id:'audio-only',supported:false,tiers:['default'],efforts:[]}
  ]);
});

test('тарифы gpt-6.3-astra заданы явно, 1M контекст включается по настройке, а будущие модели получают синтезированный дескриптор', () => {
  const known = withExperimentalModels([{ id: 'gpt-5.5', contextWindow: 272000, cost: { tiers: [{ inputTokensAbove: 272000 }] } }]);
  const serverCatalog = { models: [
    { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', context_window: 272000, max_context_window: 872000, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'max' }, { effort: 'persistent' }] },
    { slug: 'gpt-5.5', display_name: 'GPT-5.5', visibility: 'list', context_window: 272000, max_context_window: 272000 },
    { slug: 'gpt-7-sol', display_name: 'GPT-7-Sol', visibility: 'list', context_window: 600000, input_modalities: ['text'], supports_search_tool: false, supported_reasoning_levels: [{ effort: 'medium' }, { effort: 'xhigh' }] }
  ] };
  const rows = catalogRows(serverCatalog, known);
  const astraRow = rows.find(row => row.id === 'gpt-6.3-astra');
  assert.equal(astraRow.extendedContext, true);
  assert.equal(astraRow.experimental, undefined);
  assert.equal(astraRow.persistent, true);
  assert.deepEqual(astraRow.efforts, ['low', 'high', 'max', 'persistent']);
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

test('служебный вызов изолирован; дельта только напрямую, в том числе при отключении прокси для чата', t => {
  let main = false;
  const provider = speedProvider({ streamSimple: (_m, _c, options) => options }, () => 'default', () => ({ main, route: billionContextRoute('s') }));
  const call = () => provider.streamSimple({ id: 'm' }, {}, { sessionId: 's', cacheRetention: 'short' });
  assert.equal(call().cacheRetention, 'none');
  enableProxy(t);
  assert.equal(call().cacheRetention, 'none');
  main = true;
  assert.equal(call().cacheRetention, 'short');
  assert.equal(call().transport, 'websocket');
  globalThis[state].dshRoute = () => undefined;
  assert.equal(call().transport, 'auto');
  assert.equal(call().cacheRetention, 'short');
});

test('основной запрос возвращает прокси бюджет до сжатия, не превышая лимиты запроса и модели', async t => {
  enableProxy(t);
  const provider = speedProvider({ streamSimple: (_m, _c, options) => options }, () => 'priority', () => ({ main: true, route: billionContextRoute('s') }));
  const model = { id: 'm', contextWindow: 1000000, maxTokens: 64000 };
  const body = { max_output_tokens: 16, input: [{ type: 'additional_tools', tools: [{ name: 'tool' }] }] };
  const send = (payload, options = {}) => provider.streamSimple(model, {}, { sessionId: 's', ...options }).onPayload(payload, model);
  assert.deepEqual(await send(body), { ...body, max_output_tokens: 64000, service_tier: 'priority' });
  assert.equal(body.max_output_tokens, 16);
  assert.equal((await send({ max_output_tokens: 2048 }, { maxTokens: 8192 })).max_output_tokens, 8192);
  assert.equal((await send(body, { maxTokens: 99000 })).max_output_tokens, 64000);
  assert.equal((await send(body, { maxTokens: 16 })).max_output_tokens, 16);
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

const minute = 60_000;
const start = Date.UTC(2026, 11, 17, 8);

test('Persistent сохраняет прежние 24/12 часов, обновляя срок только на границе интервала', () => {
  const windows = new Map();
  const at = minutes => resolvePersistentBudget(windows, 'lead', {}, start + minutes * minute);
  assert.equal(at(0).deadlineUtc, '2026-12-18 08:00:00 UTC');
  assert.deepEqual(at(719), at(0));
  assert.equal(at(720).deadlineUtc, '2026-12-18 20:00:00 UTC');
  assert.match(persistentInstructions(at(721)), /24-hour working budget .*every 12 hours/);
});

test('Persistent разделяет окна сессий; нулевой интервал не продлевает даже истёкший бюджет', () => {
  const windows = new Map();
  const fixed = { budgetMinutes: 120, refreshMinutes: 0 };
  const rolling = { budgetMinutes: 45, refreshMinutes: 15 };
  const child = resolvePersistentBudget(windows, 'child', fixed, start);
  const other = resolvePersistentBudget(windows, 'other', rolling, start + minute);
  assert.equal(child.deadlineUtc, '2026-12-17 10:00:00 UTC');
  assert.equal(other.deadlineUtc, '2026-12-17 08:46:00 UTC');
  assert.equal(resolvePersistentBudget(windows, 'other', rolling, start + 16 * minute).deadlineUtc, '2026-12-17 09:01:00 UTC');
  assert.match(persistentInstructions(other), /45-minute working budget .*every 15 minutes/);
  assert.deepEqual(resolvePersistentBudget(windows, 'child', { ...fixed }, start + 180 * minute), child);
  assert.equal(resolvePersistentBudget(windows, 'a', { budgetMinutes: 120 }, start).refreshMinutes, 0);
  assert.equal(resolvePersistentBudget(windows, 'child', { budgetMinutes: 30 }, start + minute).deadlineUtc, '2026-12-17 08:30:00 UTC');
  resolvePersistentBudget(windows, undefined, rolling, start);
  assert.equal(windows.has(undefined), false);
});

test('внешний дедлайн ограничивает обновления, в том числе после восстановления сессии', () => {
  const windows = new Map();
  const settings = { budgetMinutes: 60, refreshMinutes: 30, deadlineAt: start + 75 * minute };
  const at = minutes => resolvePersistentBudget(windows, 'child', settings, start + minutes * minute);
  assert.equal(at(0).deadlineUtc, '2026-12-17 09:00:00 UTC');
  assert.equal(at(30).deadlineUtc, '2026-12-17 09:15:00 UTC');
  windows.clear();
  assert.equal(at(80).deadlineUtc, '2026-12-17 09:15:00 UTC');
});

test('неверные настройки Persistent отклоняются до изменения дедлайна', () => {
  const windows = new Map();
  for (const settings of [false, [], Promise.resolve({}), { budgetMs: 120 }, { budgetMinutes: 0 }, { budgetMinutes: '2' },
    { budgetMinutes: Infinity }, { budgetMinutes: 1.5 }, { budgetMinutes: Number.MAX_SAFE_INTEGER },
    { refreshMinutes: -1 }, { budgetMinutes: 30, refreshMinutes: 31 }, { deadlineAt: '2026-01-01' }]) {
    assert.throws(() => resolvePersistentBudget(windows, 'child', settings, start), /INVALID_PERSISTENT_BUDGET/);
  }
  assert.equal(windows.size, 0);
});

test('persistent режим в speedProvider отключает fixed-effort, вставляет инструкции с дедлайном и сохраняет префикс', async () => {
  const deadlineUtc = formatUtcTimestamp(Date.UTC(2026, 11, 17, 12, 0, 0));
  let activePersistent = { deadlineUtc, budgetMinutes: 120, refreshMinutes: 0 };
  let options;
  const provider = speedProvider(
    { streamSimple: (_m, _c, o) => { options = o; return 'stream'; } },
    () => 'default',
    () => ({ main: true, persistent: activePersistent })
  );
  provider.streamSimple({ id: 'gpt-6.3-astra' }, {}, {});
  const payload = await options.onPayload({
    model: 'gpt-6.3-astra',
    reasoning: { effort: 'high', summary: 'auto' },
    input: [
      { type: 'additional_tools', role: 'developer', tools: [{ name: 't1' }] },
      { role: 'developer', content: 'Base system' },
      { type: 'configuration_update', reasoning: { effort: 'medium' } },
      { role: 'user', content: [{ type: 'input_text', text: 'Go' }] }
    ]
  });
  assert.deepEqual(payload.reasoning, { effort: 'disabled', summary: 'auto' });
  assert.equal(payload.input[0].type, 'additional_tools');
  assert.equal(payload.input[1].content, 'Base system');
  assert.equal(payload.input[2].role, 'developer');
  assert.equal(payload.input[2].content, persistentInstructions(activePersistent));
  assert.match(payload.input[2].content, /2-hour working budget .*no automatic refresh/);
  assert.match(payload.input[2].content, /The task deadline is 2026-12-17 12:00:00 UTC\./);
  assert.equal(payload.input[3].reasoning.effort, 'medium');
  assert.equal(payload.input.at(-1).reasoning.effort, 'disabled');
  assert.equal(payload.input[4].role, 'user');

  activePersistent = null;
  provider.streamSimple({ id: 'gpt-6.3-astra' }, {}, {});
  const ordinary = await options.onPayload({ model: 'gpt-6.3-astra', reasoning: { effort: 'high' }, input: [{ role: 'user', content: 'Hi' }] });
  assert.deepEqual(ordinary.reasoning, { effort: 'high' });
  assert.equal(ordinary.input.length, 1);
});
