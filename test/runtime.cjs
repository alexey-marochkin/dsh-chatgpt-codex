const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { registerHooks } = require('node:module');
const { AsyncLocalStorage } = require('node:async_hooks');
const assert = require('node:assert/strict');
const runtime = path.join(path.dirname(process.execPath), 'resources', 'app.asar', 'dsh');

registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('@deepseek-ai/') || specifier.startsWith('@earendil-works/')) {
    return next(specifier, { ...context, parentURL: pathToFileURL(path.join(runtime, 'package.json')).href });
  }
  return next(specifier, context);
} });

// Проверяет настоящий адаптер DSH на синтетическом OAuth и подменённом HTTP без чтения личных токенов.
async function main() {
  const { Context } = await import('@deepseek-ai/cordis');
  const { markAgentLoopRequest } = await import('@deepseek-ai/dsh-llm');

  const { credentialKey } = await import('@deepseek-ai/dsh-credentials');
  const ctx = new Context();
  const records = new Map([[credentialKey('chatgpt-codex', 'account'), { kind: 'grant', payload: { type: 'oauth', access: 'unused-legacy-token', expires: Date.now() + 3600000 } }]]);
  records.set(credentialKey('chatgpt-codex', 'limits'), { kind: 'grant', payload: { type: 'oauth', access: 'quota-only-token', refresh: 'quota-refresh', accountId: 'quota-account', expires: Date.now() + 3600000 } });
  const routes = new Map();
  ctx.provide('credentials', {
    async readRecord(key) { return records.get(key); },
    async modifyRecord(key, mutate) { const next = await mutate(records.get(key)); if (next !== undefined) records.set(key, next); return records.get(key); },
    async deleteRecord(key) { records.delete(key); }
  });
  ctx.provide('connection', { fetch: { register(route) { routes.set(route.path, route); } } });
  let adapter;
  let directory;
  let configured = {};
  let refuseSave = true;
  ctx.provide('llm', {
    registerAdapter(providers, value) { assert.deepEqual(providers, ['chatgpt-codex']); adapter = value; },
    registerConfigurableProviders(entries) { directory = entries; }
  });
  ctx.provide('settings', {
    configure() { return () => {}; },
    async mutate(namespace, operations) {
      assert.equal(namespace, 'chatgpt-codex');
      if (refuseSave) {
        assert.deepEqual(operations, [{ op: 'set', path: ['providers', 'chatgpt-codex'], value: { speeds: {} } }]);
        throw new Error('TEST_SAVE_REFUSED');
      }
      for (const op of operations) {
        if (op.path.length === 2) configured = { 'chatgpt-codex': op.value };
        if (op.path.length === 4) {
          configured['chatgpt-codex'][op.path[2]] ??= {};
          configured['chatgpt-codex'][op.path[2]][op.path[3]] = op.value;
        }
      }
    }
  });
  global.fetch = async (url, options) => {
    if (url === 'https://chatgpt.com/backend-api/wham/usage') {
      assert.equal(options.headers.Authorization, 'Bearer quota-only-token');
      assert.equal(options.headers['ChatGPT-Account-Id'], 'quota-account');
      return Response.json({ plan_type: 'pro', rate_limit: { primary_window: { used_percent: 58, limit_window_seconds: 604800, reset_at: 1900000000 } } });
    }
    assert.equal(String(url), 'https://chatgpt.com/backend-api/codex/models?client_version=1.3.0');
    assert.equal(options.headers.Authorization, 'Bearer quota-only-token');
    return Response.json({ models: [
      { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1 Sol', visibility: 'list' },
      { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }, { effort: 'xhigh' }, { effort: 'max' }] },
      { slug: 'gpt-6.9-future', display_name: 'GPT-6.9 Future', visibility: 'list', context_window: 400000, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'max' }] }
    ] });
  };
  const plugin = await import(pathToFileURL(path.resolve(__dirname, '../index.js')));
  assert.deepEqual(plugin.Config({}).providers.get(), {});
  // Пропускаем настройки через реальную схему DSH, а не только через тестовый объект.
  const providerConfig = persistentBudget => plugin.Config({ providers: { 'chatgpt-codex': { persistentBudget } } }).providers.get()['chatgpt-codex'];
  assert.equal(providerConfig(undefined).persistentBudget, undefined);
  assert.throws(() => providerConfig({ budgetMinutes: 0 }));
  assert.throws(() => providerConfig({ budgetMinutes: 120, refreshMinutes: -1 }));
  await plugin.apply(ctx, { providers: { get: () => configured } });
  assert.deepEqual(directory[0].settingsPath, ['providers', 'chatgpt-codex']);
  assert.equal(directory[0].displayName, 'ChatGPT - Codex');
  assert.deepEqual(await adapter.listModels(), []);
  const refreshed = await routes.get('/api/chatgpt-codex/refresh').fetch(new Request('http://localhost/api/chatgpt-codex/refresh', { method: 'POST' }));
  assert.equal(refreshed.status, 200);
  const check = await routes.get('/api/chatgpt-codex/compatibility').fetch(new Request('http://localhost/api/chatgpt-codex/compatibility'));
  assert.deepEqual(await check.json(), { status: 'compatible', failed: [], limited: [], pending: [] });
  assert.deepEqual(configured, {});
  const requestApply = () => routes.get('/api/chatgpt-codex/apply').fetch(new Request('http://localhost/api/chatgpt-codex/apply', { method: 'POST' }));
  const refused = await requestApply();
  assert.equal(refused.status, 400);
  const refusal = await refused.json();
  assert.equal(refusal.error, 'SAVE_FAILED');
  assert.equal(refusal.status, 'connected');
  assert.equal(refusal.modelCount, 3);
  refuseSave = false;
  assert.equal((await requestApply()).status, 200);
  const models = await adapter.listModels();
  assert(models.some(model => model.provider === 'chatgpt-codex' && model.id === 'gpt-6.1-sol'));
  assert(models.some(model => model.provider === 'chatgpt-codex' && model.id === 'gpt-6.3-astra'));
  assert(models.some(model => model.provider === 'chatgpt-codex' && model.id === 'gpt-6.9-future'));
  assert(!models.some(model => model.id === 'gpt-5.3-codex-spark'));
  // Скрытие меняет только список выбора, а не разрешение явного идентификатора адаптером.
  const visibility = routes.get('/api/chatgpt-codex/model-visibility');
  assert.deepEqual(visibility.methods, ['POST']);
  const showSol = enabled => visibility.fetch(new Request('http://localhost/api/chatgpt-codex/model-visibility', {
    method: 'POST', body: JSON.stringify({ model: 'gpt-6.1-sol', enabled })
  }));
  const updates = [];
  ctx.on('llm/models-updated', provider => updates.push(provider));
  assert.equal((await showSol(false)).status, 200);
  assert.deepEqual(updates, ['chatgpt-codex']);
  assert.equal(plugin.Config({ providers: configured }).providers.get()['chatgpt-codex'].modelVisibility['gpt-6.1-sol'], false);
  assert.deepEqual(await adapter.listModels(), models.filter(model => model.id !== 'gpt-6.1-sol'));
  assert.equal((await adapter.resolveModel('chatgpt-codex', 'gpt-6.1-sol')).id, 'gpt-6.1-sol');
  assert.equal((await showSol(true)).status, 200);
  assert.deepEqual(await adapter.listModels(), models);
  for (const { id } of models) {
    const target = adapter.imageRequestTarget('chatgpt-codex', id, { width: 800, height: 600, bytes: 102400 });
    assert.equal(target.maxImageBytes, 786432);
    assert.equal(target.imageTargetBytes, 786432);
  }
  const info = await adapter.resolveModel('chatgpt-codex', 'gpt-6.1-sol');
  assert.equal(info.provider, 'chatgpt-codex');
  const astraInfo = await adapter.resolveModel('chatgpt-codex', 'gpt-6.3-astra');
  assert.equal(astraInfo.context.contextWindow, 272000);
  assert.deepEqual(astraInfo.reasoning.efforts.map(item => item.id), ['low', 'medium', 'high', 'xhigh', 'max', 'persistent']);
  const toggleOn = await routes.get('/api/chatgpt-codex/extended-context').fetch(new Request('http://localhost/api/chatgpt-codex/extended-context', { method: 'POST', body: JSON.stringify({ model: 'gpt-6.3-astra', enabled: true }) }));
  assert.equal(toggleOn.status, 200);
  assert.equal((await adapter.resolveModel('chatgpt-codex', 'gpt-6.3-astra')).context.contextWindow, 1000000);
  // Перехватываем сам кадр response.create: одной проверки заголовка недостаточно.
  const marker = Symbol.for('billion-context.native-ws-intercept');
  const liveState = Symbol.for('billion-context.native-intercept-state');
  const savedSocket = globalThis.WebSocket;
  const jwt = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'test' } })).toString('base64url');
  const grant = records.get(credentialKey('chatgpt-codex', 'limits')).payload;
  const saved = grant.access;
  grant.access = `test.${jwt}.test`;
  const tools = Array.from({ length: 121 }, (_, i) => ({ name: `tool_${i}`, description: 'Тест', parameters: { type: 'object', properties: {} } }));
  // Длинная история после смены провайдера: 24 хода с вызовами и результатами инструментов.
  const source = { provider: 'previous', model: 'previous-model' };
  const messages = Array.from({ length: 3834 }, (_, i) => {
    const id = String(i);
    if (i % 160 === 0 || i === 3833) return { id, role: 'user', content: [{ type: 'text', text: `Продолжить ${i}` }] };
    if (i % 160 === 159) return { id, role: 'assistant', source, content: [{ type: 'text', text: 'Готово' }] };
    if (i % 2) return { id, role: 'assistant', source, content: [{ type: 'tool-call', id: `call_${i}`, name: 'tool_0', arguments: '{}' }] };
    return { id, role: 'tool', toolCallId: `call_${i - 1}`, content: [{ type: 'text', text: 'пример '.repeat(480) }] };
  });
  // Снимает лимит на границе с прокси без обращения в OpenAI и без записи токена авторизации.
  async function capture({ bili = true, count = messages.length, purpose, maxTokens } = {}) {
    globalThis[marker] = bili;
    globalThis[liveState] = bili ? {} : undefined;
    const controller = new AbortController();
    let lane, frame;
    globalThis.WebSocket = class extends EventTarget {
      constructor(_url, init) {
        super();
        lane = new Headers(init.headers).get('x-bili-plugin-agent');
        this.readyState = 1;
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      send(data) {
        frame = JSON.parse(data);
        controller.abort();
      }
      close() { this.readyState = 3; }
    };
    const options = { provider: 'chatgpt-codex', model: 'gpt-6.3-astra', sessionId: 'test-session', messages: messages.slice(0, count), signal: controller.signal, purpose, maxTokens, tools, toolHistory: {} };
    if (!purpose) markAgentLoopRequest(options);
    const prepared = await adapter.prepareCall(options.provider, options.model, options.signal);
    const stream = ctx.waterfall(ctx, 'llm/stream', options, () => prepared.stream({ ...options, messages: options.messages.slice() }));
    for await (const chunk of stream) if (!frame && chunk.reason?.failure) assert.fail(chunk.reason.failure.code);
    assert.equal(frame?.type, 'response.create');
    assert.equal(frame.tools?.length ?? 0, 0);
    assert.equal(frame.input.find(item => item.type === 'additional_tools')?.tools.length, tools.length);
    return [lane, frame.max_output_tokens];
  }
  try {
    assert.deepEqual(await capture({ bili: false }), [null, 16]);
    assert.deepEqual(await capture({ purpose: 'session-title' }), [null, 16]);
    assert.deepEqual(await capture({ count: 1400 }), ['main', 128000]);
    assert.deepEqual(await capture(), ['main', 128000]);
    assert.deepEqual(await capture({ maxTokens: 4096 }), ['main', 4096]);
    assert.deepEqual(await capture({ maxTokens: 16 }), ['main', 16]);
    // У каждого параллельного вызова свой перехватчик кадра и контроллер отмены.
    const captures = new AsyncLocalStorage();
    globalThis[marker] = false;
    globalThis[liveState] = undefined;
    globalThis.WebSocket = class extends EventTarget {
      constructor() { super(); this.readyState = 1; queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
      send(data) {
        const capture = captures.getStore();
        capture.frame = JSON.parse(data);
        capture.controller.abort();
      }
      close() { this.readyState = 3; }
    };
    // Снимает исходящий кадр реального PiAiAdapter для заданной сессии без обращения к серверу.
    async function capturePersistent(sessionId, { direct = false, purpose, reasoningEffort = 'persistent' } = {}) {
      const controller = new AbortController();
      const capture = { controller };
      const options = { provider: 'chatgpt-codex', model: 'gpt-6.3-astra', sessionId, reasoningEffort, purpose, messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'Проверь задачу' }] }], signal: controller.signal, tools, toolHistory: {} };
      if (!purpose) markAgentLoopRequest(options);
      const source = direct ? adapter : await adapter.prepareCall(options.provider, options.model, options.signal);
      await captures.run(capture, async () => {
        for await (const chunk of source.stream(options)) if (!capture.frame && chunk.reason?.failure) assert.fail(chunk.reason.failure.code);
      });
      assert.equal(capture.frame?.type, 'response.create');
      return capture.frame;
    }
    const persistentFrame = await capturePersistent('persistent-session');
    assert.equal(persistentFrame.reasoning?.effort, 'disabled');
    const instruction = frame => frame.input.find(item => item.role === 'developer' && typeof item.content === 'string' && item.content.includes('## Persistent Mode'))?.content;
    assert.match(instruction(persistentFrame), /24-hour working budget .*every 12 hours/);
    assert.match(instruction(persistentFrame), /The task deadline is /);
    const providerSettings = configured['chatgpt-codex'];
    providerSettings.persistentBudget = providerConfig({ budgetMinutes: 90, refreshMinutes: 30 }).persistentBudget;
    const sessions = [];
    const deadlineAt = Date.now() + 40 * 60000;
    const remove = ctx.on('chatgpt-codex/persistent-budget', ({ sessionId, model }) => {
      assert.equal(model, 'gpt-6.3-astra');
      sessions.push(sessionId);
      if (sessionId === 'child') return { budgetMinutes: 120, refreshMinutes: 0, deadlineAt };
    });
    const [child, lead] = await Promise.all([
      capturePersistent('child').then(instruction), capturePersistent('lead', { direct: true }).then(instruction)
    ]);
    assert.match(child, /2-hour working budget/);
    assert.match(child, /no automatic refresh/i);
    assert.doesNotMatch(child, /24-hour|every 12 hours/);
    assert(child.includes(new Date(deadlineAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'));
    assert.match(lead, /90-minute working budget .*every 30 minutes/);
    assert.equal(instruction(await capturePersistent('child', { direct: true })), child);
    assert.equal(instruction(await capturePersistent('child', { purpose: 'session-title' })), undefined);
    assert.equal(instruction(await capturePersistent('child', { reasoningEffort: 'high' })), undefined);
    assert.deepEqual(sessions.sort(), ['child', 'child', 'lead']);
    remove();
    assert.match(instruction(await capturePersistent('child')), /90-minute working budget .*every 30 minutes/);
    delete providerSettings.persistentBudget;
    console.log('PASS: Persistent defaults, provider config, session override, deadline, bypass and removal');
    console.log('PASS: Codex response.create, 3834 messages, 121 additional_tools, output 128000, explicit limits and side calls');
  } finally {
    delete globalThis[marker];
    delete globalThis[liveState];
    globalThis.WebSocket = savedSocket;
    grant.access = saved;
  }
  const toggleOff = await routes.get('/api/chatgpt-codex/extended-context').fetch(new Request('http://localhost/api/chatgpt-codex/extended-context', { method: 'POST', body: JSON.stringify({ model: 'gpt-6.3-astra', enabled: false }) }));
  assert.equal(toggleOff.status, 200);
  assert.equal((await adapter.resolveModel('chatgpt-codex', 'gpt-6.3-astra')).context.contextWindow, 272000);
  const futureInfo = await adapter.resolveModel('chatgpt-codex', 'gpt-6.9-future');
  assert.equal(futureInfo.context.contextWindow, 400000);
  assert.deepEqual(futureInfo.reasoning.efforts.map(item => item.id), ['low', 'high', 'max']);
  const status = await routes.get('/api/chatgpt-codex/status').fetch(new Request('http://localhost/api/chatgpt-codex/status'));
  const text = await status.text();
  assert(!text.includes('quota-only-token'));
  assert(text.includes('connected'));
  const quota = await (await routes.get('/api/chatgpt-codex/quota').fetch(new Request('http://localhost/api/chatgpt-codex/quota'))).json();
  assert.equal(quota.data.weekly.remainingPercent, 42);
  assert(!JSON.stringify(quota).includes('quota-only-token'));
  await routes.get('/api/chatgpt-codex/logout').fetch(new Request('http://localhost/api/chatgpt-codex/logout', { method: 'POST' }));
  assert(!records.has(credentialKey('chatgpt-codex', 'limits')));
  assert(!records.has(credentialKey('chatgpt-codex', 'account')));
  assert.equal((await (await routes.get('/api/chatgpt-codex/quota').fetch(new Request('http://localhost/api/chatgpt-codex/quota'))).json()).status, 'signed-out');
  configured = {};
  assert.deepEqual(await adapter.listModels(), []);
  console.log('PASS: provider directory, add/remove configuration, account catalog, model metadata, shared model/quota credentials and unified logout and safe status');

}
main().catch(error => { console.error(error); process.exitCode = 1; });
