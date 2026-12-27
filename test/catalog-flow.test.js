import { AsyncLocalStorage } from 'node:async_hooks';
import { imageProfile, inspectAdapter } from '../adapter-contract.js';
import { withExperimentalModels, catalogRows, speedProvider, billionContextRoute, resolvePersistentBudget } from '../catalog.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { credentialStore, selectModels, beginLogin, replayMessages, sessionConnections } from '../core.js';
import { createCatalogCache, accountKey } from '../catalog-cache.js';
import { createResetWarnings } from '../reset-warnings.js';

const catalog = { models: [{ slug: 'model', visibility: 'list', display_name: 'Model' }] };

// Запускает реальный коннектор с временным диском и подменёнными сетью, DSH и авторизацией.
async function start(directory, fetch, accountId = 'account', modelVisibility = {}) {
  let grant = accountId ? { accountId, access: 'test-token' } : undefined;
  let adapter;
  const configuration = { 'chatgpt-codex': { speeds: {}, reasoningDefaults: {}, extendedContext: {}, modelVisibility } };
  const routes = new Map();
  const provider = { getModels: () => [{ id: 'model', reasoning: true }], auth: { oauth: {} } };
  const context = {
    imageProfile, inspectAdapter, AsyncLocalStorage, llmApi: {},
    withExperimentalModels, catalogRows, speedProvider, billionContextRoute, resolvePersistentBudget, credentialStore, selectModels, beginLogin, createCatalogCache, createResetWarnings, randomUUID,
    accountKey, replayMessages, sessionConnections,
    AbortController, AbortSignal, setTimeout, clearTimeout, URL, Response, fetch,
    credentialKey: (provider, key) => `${provider}/${key}`,
    openaiCodexProvider: () => provider,
    createQuota: async () => ({ logout: async () => { grant = undefined; }, dispose() {} }),
    createResets: () => ({ cancel: async () => {} }),
    createModels: () => ({ setProvider() {}, getAuth: async () => ({ auth: { apiKey: 'test-token' } }) }),
    LlmAdapter: class {},
    PiAiAdapter: class {
      constructor(options) { this.options = options; }
      async *stream(options) { yield options; }
      async resolveModel(_route, model) { return { id: model ?? 'model', reasoning:{ efforts:[{id:'low'},{id:'high'}] } }; }
      async prepareCall(_route, model) { return { model: await this.resolveModel(_route, model), stream: options => this.stream(options) }; }
      async listModels() { return this.options.profiles().get('openai-codex').piProvider.getModels(); }
    },
    createJournal: () => ({ write() {}, flush() {} }), settingsDiagnostic: () => 'error'
  };
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export const Config =[\s\S]*?;\r?\n/m, '').replace(/export /g, '');
  vm.runInNewContext(source + '\nthis.run = apply;', context);
  await context.run({
    get: name => name === 'dshHomePath' ? (...parts) => join(directory, ...parts) : undefined,
    on() {}, emit() {}, effect() {}, inject() {},
    settings: { mutate: async (_ns, changes) => { for (const change of changes) configuration['chatgpt-codex'][change.path[2]][change.path[3]] = change.value; } },
    credentials: { readRecord: async () => grant ? { payload: grant } : undefined, deleteRecord: async () => {} },
    llm: { registerConfigurableProviders() {}, registerAdapter: (_, value) => { adapter = value; } },
    connection: { fetch: { register: route => routes.set(route.path, route) } }
  }, { providers: { get: () => configuration } });
  return { adapter, call: (action, body) => routes.get(`/api/chatgpt-codex/${action}`).fetch(new Request(`http://localhost/${action}`, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) })) };
}

// Освобождает временный профиль после проверки, не затрагивая установленный DSH.
async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'codex-catalog-flow-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('после перезапуска кэш доступен до завершения сети и сохраняется при сбое', async t => {
  const dir = await directory(t);
  const first = await start(dir, async () => Response.json(catalog));
  assert.equal((await first.adapter.listModels())[0].id, 'model');
  let reject;
  const pending = new Promise((_, fail) => { reject = fail; });
  const restarted = await start(dir, () => pending);
  assert.equal((await restarted.adapter.listModels())[0].id, 'model');
  reject(new Error('offline'));
  await restarted.call('refresh');
  assert.equal((await restarted.adapter.listModels())[0].id, 'model');
  await restarted.call('logout');
  assert.equal((await restarted.adapter.listModels()).length, 0);
  assert.equal(await createCatalogCache(join(dir, 'cache/chatgpt-codex/catalog.json')).read('account'), null);
});

test('чужой, просроченный и неавторизованный каталог не попадает в модели', async t => {
  const dir = await directory(t);
  const file = join(dir, 'cache/chatgpt-codex/catalog.json');
  await createCatalogCache(file).save('account', catalog);
  const offline = async () => { throw new Error('offline'); };
  for (const account of ['other', null]) {
    const app = await start(dir, offline, account);
    assert.equal((await app.adapter.listModels()).length, 0);
  }
  const data = JSON.parse(await readFile(file, 'utf8'));
  data.fetchedAt = Date.now() - 86400000;
  await writeFile(file, JSON.stringify(data));
  const app = await start(dir, offline);
  assert.equal((await app.adapter.listModels()).length, 0);
});

test('успешный пустой каталог заменяет старый кэш, а не возвращает удалённую модель', async t => {
  const dir = await directory(t);
  const file = join(dir, 'cache/chatgpt-codex/catalog.json');
  await createCatalogCache(file).save('account', catalog);
  const app = await start(dir, async () => Response.json({ models: [] }));
  await app.call('refresh');
  assert.equal((await app.adapter.listModels()).length, 0);
  assert.deepEqual((await createCatalogCache(file).read('account')).models, []);
});

test('выход во время обновления не позволяет позднему ответу восстановить кэш', async t => {
  const dir = await directory(t);
  const file = join(dir, 'cache/chatgpt-codex/catalog.json');
  await createCatalogCache(file).save('account', catalog);
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const app = await start(dir, () => response);
  await app.adapter.listModels();
  const logout = app.call('logout');
  finish(Response.json(catalog));
  await logout;
  assert.equal((await app.adapter.listModels()).length, 0);
  assert.equal(await createCatalogCache(file).read('account'), null);
});


test('новая чат-модель автоматически доступна в списке и после перезапуска из кэша', async t => {
  const dir = await directory(t);
  const app = await start(dir, async () => Response.json({ models: [...catalog.models, {slug:'new-model',visibility:'list',context_window:400000,service_tiers:[{id:'priority'}],supported_reasoning_levels:[{effort:'high'}]}, {slug:'audio-only',visibility:'list',input_modalities:['audio']}] }));
  let state = await (await app.call('refresh')).json();
  assert.equal(state.catalog.source, 'network');
  assert.equal(state.catalog.rows.find(row => row.id === 'new-model').supported, true);
  assert.equal(state.catalog.rows.find(row => row.id === 'new-model').experimental, true);
  assert.equal(state.catalog.rows.find(row => row.id === 'audio-only').supported, false);
  assert.equal((await app.adapter.listModels()).some(item => item.id === 'new-model'), true);
  assert.equal((await app.call('speed', {model:'new-model',tier:'priority'})).status, 200);
  assert.equal((await app.call('reasoning-default', {model:'new-model',tier:'high'})).status, 200);
  const restarted = await start(dir, async () => new Response('', {status:503}));
  state = await (await restarted.call('refresh')).json();
  assert.equal(state.catalog.source, 'cache');
  assert.equal(state.catalog.error, 'CATALOG_HTTP_503');
  assert.equal(state.catalog.rows.length, 3);
  assert.equal((await restarted.adapter.listModels()).find(item => item.id === 'new-model').contextWindow, 400000);
  state = await (await restarted.call('logout')).json();
  assert.deepEqual(state.catalog.rows, []);
});

test('видимость переживает обновление и перезапуск, не удаляя строки каталога и режимы', async t => {
  const dir = await directory(t);
  const models = [{ ...catalog.models[0], service_tiers: [{ id: 'priority' }] }];
  const app = await start(dir, async () => Response.json({ models }));
  await app.call('refresh');
  await app.call('speed', { model: 'model', tier: 'priority' });
  const hidden = await (await app.call('model-visibility', { model: 'model', enabled: false })).json();
  assert.equal(hidden.modelCount, 0);
  assert.equal(hidden.catalog.rows[0].id, 'model');
  assert.equal(hidden.speeds.model, 'priority');
  assert.equal(hidden.modelVisibility.model, false);
  assert.equal((await app.adapter.listModels()).length, 0);
  models.push({ slug: 'new-model', visibility: 'list' });
  await app.call('refresh');
  assert.deepEqual(Array.from(await app.adapter.listModels(), item => item.id), ['new-model']);
  const restarted = await start(dir, async () => new Response('', { status: 503 }), 'account', hidden.modelVisibility);
  assert.deepEqual(Array.from(await restarted.adapter.listModels(), item => item.id), ['new-model']);
  await restarted.call('refresh');
  const shown = await (await restarted.call('model-visibility', { model: 'model', enabled: true })).json();
  assert.equal(shown.catalog.source, 'cache');
  assert.equal(shown.modelCount, 2);
  assert.deepEqual(Array.from(await restarted.adapter.listModels(), item => item.id), ['model', 'new-model']);
});

test('видимость меняется только для поддерживаемой модели и логического значения', async t => {
  const app = await start(await directory(t), async () => Response.json({ models: [
    ...catalog.models, { slug: 'audio', visibility: 'list', input_modalities: ['audio'] }
  ] }));
  await app.call('refresh');
  for (const [model, enabled] of [['unknown', false], ['audio', false], ['model', 'false']]) {
    assert.equal((await app.call('model-visibility', { model, enabled })).status, 400);
  }
  assert.deepEqual((await (await app.call('status')).json()).modelVisibility, {});
});

test('настройка скорости принимает только режим доступной поддерживаемой модели', async t => {
  const app = await start(await directory(t), async () => Response.json({models:[{slug:'model', visibility:'list', service_tiers:[{id:'priority'}]}]}));
  await app.call('refresh');
  assert.equal((await app.call('speed', {model:'model',tier:'ultrafast'})).status, 400);
  assert.equal((await app.call('speed', {model:'other',tier:'priority'})).status, 400);
  const result = await (await app.call('speed', {model:'model',tier:'priority'})).json();
  assert.equal(result.speeds.model, 'priority');
});

test('переключатель 1M контекста обновляет окно Astra на лету и отклоняет неподдерживаемые модели', async t => {
  const app = await start(await directory(t), async () => Response.json({ models: [
    { slug: 'gpt-6.3-astra', visibility: 'list', context_window: 272000, max_context_window: 872000 },
    { slug: 'model', visibility: 'list', context_window: 272000, max_context_window: 272000 }
  ] }));
  await app.call('refresh');
  assert.equal((await app.adapter.listModels()).find(item => item.id === 'gpt-6.3-astra').contextWindow, 272000);
  assert.equal((await app.call('extended-context', { model: 'model', enabled: true })).status, 400);
  assert.equal((await app.call('extended-context', { model: 'gpt-6.3-astra', enabled: 'yes' })).status, 400);
  const enabled = await (await app.call('extended-context', { model: 'gpt-6.3-astra', enabled: true })).json();
  assert.equal(enabled.extendedContext['gpt-6.3-astra'], true);
  assert.equal((await app.adapter.listModels()).find(item => item.id === 'gpt-6.3-astra').contextWindow, 1000000);
  const disabled = await (await app.call('extended-context', { model: 'gpt-6.3-astra', enabled: false })).json();
  assert.equal(disabled.extendedContext['gpt-6.3-astra'], false);
  assert.equal((await app.adapter.listModels()).find(item => item.id === 'gpt-6.3-astra').contextWindow, 272000);
});


// Получает параметры ленивого стрима подменённого адаптера после реального выбора маршрута.
async function routedEffort(adapter, options) {
  const chunks = await Array.fromAsync(adapter.stream({ messages: [], ...options }));
  assert.equal(chunks.length, 1);
  return chunks[0].reasoningEffort;
}

test('уровень по умолчанию действует в обоих путях запроса, явный выбор чата важнее', async t => {
  const app = await start(await directory(t), async () => Response.json({models:[{slug:'model',visibility:'list',supported_reasoning_levels:[{effort:'low'},{effort:'high'}]}]}));
  await app.call('refresh');
  assert.equal((await app.call('reasoning-default', {model:'model',tier:'max'})).status, 400);
  assert.equal((await app.call('reasoning-default', {model:'model',tier:'high'})).status, 200);
  assert.equal(await routedEffort(app.adapter, { model: 'model' }), 'high');
  const prepared = await app.adapter.prepareCall('chatgpt-codex','model');
  assert.equal((await app.adapter.resolveModel('chatgpt-codex','model')).reasoning.defaultEffort, 'high');
  assert.equal(prepared.model.reasoning.defaultEffort, 'high');
  assert.equal(await routedEffort(prepared, {}), 'high');
  assert.equal(await routedEffort(prepared, { reasoningEffort: 'low' }), 'low');
  await app.call('reasoning-default', {model:'model',tier:'default'});
  assert.equal(await routedEffort(app.adapter, { model: 'model' }), undefined);
});

test('gpt-6.3-astra предлагает persistent режим в resolveModel и не передаёт его сырым в pi-ai', async t => {
  const app = await start(await directory(t), async () => Response.json({ models: [
    { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'max' }, { effort: 'persistent' }] }
  ] }));
  await app.call('refresh');
  const info = await app.adapter.resolveModel('chatgpt-codex', 'gpt-6.3-astra');
  assert.equal(info.reasoning.efforts.some(item => item.id === 'persistent' && item.name === 'Persistent ∞'), true);
  const saved = await (await app.call('reasoning-default', { model: 'gpt-6.3-astra', tier: 'persistent' })).json();
  assert.equal(saved.reasoningDefaults['gpt-6.3-astra'], 'persistent');
  assert.equal((await app.adapter.resolveModel('chatgpt-codex', 'gpt-6.3-astra')).reasoning.defaultEffort, 'persistent');
  assert.equal(await routedEffort(app.adapter, { model: 'gpt-6.3-astra' }), undefined);
  assert.equal(await routedEffort(app.adapter, { model: 'gpt-6.3-astra', reasoningEffort: 'persistent', purpose: 'session-title' }), undefined);
});
