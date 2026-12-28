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
  const { markAgentLoopRequest, BlockAssembler, createUserMessage, createDeveloperMessage, projectToolUpdates } = await import('@deepseek-ai/dsh-llm');
  const { closeOpenAICodexWebSocketSessions } = await import('@earendil-works/pi-ai/api/openai-codex-responses');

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
      { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', context_window: 272000, max_context_window: 872000, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }, { effort: 'high' }, { effort: 'xhigh' }, { effort: 'max' }, { effort: 'persistent' }] },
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
  const extended = await adapter.resolveModel('chatgpt-codex', 'gpt-6.3-astra');
  assert.equal(extended.defaultMaxTokens, 128000);
  assert.equal(extended.context.contextWindow - extended.defaultMaxTokens, 872000);
  // Перехватываем сам кадр response.create: одной проверки заголовка недостаточно.
  const marker = Symbol.for('billion-context.native-ws-intercept');
  const liveState = Symbol.for('billion-context.native-intercept-state');
  const savedSocket = globalThis.WebSocket;
  const jwt = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'quota-account' } })).toString('base64url');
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
    let session, frame;
    globalThis.WebSocket = class extends EventTarget {
      constructor(_url, init) {
        super();
        const headers = new Headers(init.headers);
        assert.equal(headers.has('x-bili-plugin-agent'), false);
        session = headers.get('session-id');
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
    assert.equal(frame.store, false);
    assert.equal(frame.prompt_cache_key, purpose ? undefined : 'test-session');
    assert.equal(session === 'test-session', !purpose);
    return frame.max_output_tokens;
  }
  try {
    assert.equal(await capture({ bili: false }), 16);
    assert.equal(await capture({ purpose: 'session-title' }), 16);
    assert.equal(await capture({ count: 1400 }), 128000);
    assert.equal(await capture(), 128000);
    assert.equal(await capture({ maxTokens: 4096 }), 4096);
    assert.equal(await capture({ maxTokens: 16 }), 16);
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

    // Время хода отличается от времени жизни чата. Отмена и новый ход сбрасывают локальный бюджет.
    const realClock = Date.now;
    let now = realClock();
    const lane = 'clock-step';
    const tick = (turn, step, signal) => ctx.waterfall(ctx, 'agent/pre-step', { agent: { id: lane }, turn, step, signal,
      modelSelection: { provider: 'chatgpt-codex', model: 'gpt-6.3-astra' } }, async () => ({ kind: 'enter', messages: [] }));
    const deadline = async () => instruction(await capturePersistent(lane)).match(/The task deadline is (.*)\./)[1];
    const at = minutes => new Date(now + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
    try {
      Date.now = () => now;
      const turn = new AbortController();
      await tick(1, 1, turn.signal);
      const initial = await deadline();
      now += 60000;
      await tick(1, 2, turn.signal);
      assert.equal(await deadline(), initial);
      assert.equal(instruction(await capturePersistent(lane, { purpose: 'bili-summary' })), undefined);
      assert.equal(await deadline(), initial);
      providerSettings.persistentBudget = { budgetMinutes: 45, refreshMinutes: 0 };
      assert.equal(await deadline(), at(44));
      ctx.emit('session/event', { id: lane }, { type: 'turn/end', data: { turn: 1 } });
      const second = new AbortController();
      await tick(2, 1, second.signal);
      assert.equal(await deadline(), at(45));
      now += 60000;
      assert.equal(instruction(await capturePersistent(lane, { reasoningEffort: 'high' })), undefined);
      assert.equal(await deadline(), at(45));
      now += 60000;
      second.abort();
      await tick(2, 1, new AbortController().signal);
      assert.equal(await deadline(), at(45));
      now += 60000;
      await tick(3, 1, new AbortController().signal);
      assert.equal(await deadline(), at(45));
      ctx.emit('agent/disposed', { agent: { id: lane } });
    } finally { Date.now = realClock; delete providerSettings.persistentBudget; }
    console.log('PASS: Persistent defaults, provider config, session override, deadline, bypass and removal');
    console.log('PASS: Codex response.create, 3834 messages, 121 additional_tools, output 128000, explicit limits and side calls');

    // Контролируем повтор на реальном pi-ai: новый сокет, утрата предыдущего ответа и смена аккаунта.
    const sid = 'routing-session', astra = 'gpt-6.3-astra';
    const sent = [], history = [];
    const baseline = [{ name: 'test_a', description: 'test', parameters: { type: 'object', properties: {} } }];
    const addition = { ...baseline[0], name: 'test_b' };
    let generation, sockets = 0, rejectNext = false;
    globalThis[marker] = true;
    globalThis[liveState] = { dshRoute: session => session === sid ? generation : undefined };
    globalThis.WebSocket = class extends EventTarget {
      constructor(_url, init) {
        super();
        this.headers = new Headers(init.headers);
        this.socket = ++sockets;
        this.readyState = 1;
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      send(data) {
        const body = JSON.parse(data);
        sent.push({ body, socket: this.socket, session: this.headers.get('session-id'), marker: this.headers.get('x-bili-plugin-agent') });
        const i = sent.length;
        const items = [{ type: 'reasoning', id: 'rs_' + i, encrypted_content: 'synthetic_' + i, summary: [{ type: 'summary_text', text: 'demo' }] },
          { type: 'message', id: 'msg_' + i, role: 'assistant', phase: 'final_answer', status: 'completed', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }];
        const id = 'resp_' + i;
        const events = rejectNext ? [{ type: 'error', status: 400, error: { code: 'previous_response_not_found', message: 'Previous response not found' } }] : [
          { type: 'response.created', response: { id, status: 'in_progress', output: [] } },
          ...items.map((item, output_index) => ({ type: 'response.output_item.done', output_index, item })),
          { type: 'response.completed', response: { id, object: 'response', status: 'completed', output: items,
            usage: { input_tokens: 1025, input_tokens_details: { cached_tokens: 1024 }, output_tokens: 2, total_tokens: 1027 } } }
        ];
        rejectNext = false;
        setImmediate(() => { for (const event of events) this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) })); });
      }
      close() { this.readyState = 3; }
    };
    // Как в DSH: фиксируем исходные инструменты до projectToolUpdates, затем итерируем в области llm/stream.
    async function run({ purpose, model = astra, level = 'high', toolChange = false, beforeRead } = {}) {
      const prompt = createUserMessage({ content: [{ type: 'text', text: 'step ' + sent.length }], source: { kind: 'user' } });
      const messages = purpose ? [prompt] : [...history, prompt];
      const currentTools = [...baseline], toolHistory = { tools: baseline, updates: [] };
      if (toolChange) {
        const update = createDeveloperMessage({ source: { kind: 'tool-registry' }, content: [{ type: 'tool-addition', toolName: addition.name }] });
        currentTools.push(addition);
        messages.push(update);
        toolHistory.updates.push({ messageId: update.id, additions: [addition] });
      }
      const options = Object.freeze({ provider: 'chatgpt-codex', model, sessionId: sid, messages: Object.freeze(messages),
        signal: AbortSignal.timeout(6000), tools: currentTools, toolHistory, purpose, reasoningEffort: level });
      if (!purpose) markAgentLoopRequest(options);
      const prepared = await adapter.prepareCall(options.provider, options.model, options.signal);
      const stream = ctx.waterfall(ctx, 'llm/stream', options, () => prepared.stream(Object.freeze({ ...options,
        ...projectToolUpdates(options.messages, options.tools, prepared.model.toolUpdate, options.toolHistory) })));
      beforeRead?.();
      const assembled = new BlockAssembler();
      for await (const chunk of stream) assembled.push(chunk);
      assert.equal(assembled.finish.kind, 'stop');
      assert.equal(assembled.usage.cacheReadTokens, 1024);
      assert.match(assembled.replayState.response.codexAccount, /^[a-f0-9]{64}$/);
      if (!purpose) history.push(prompt, assembled.message({ provider: options.provider, model, replayState: assembled.replayState }));
      const last = sent.at(-1);
      assert.equal(last.marker, null);
      assert.equal(last.body.store, false);
      assert.equal(last.body.prompt_cache_key, purpose ? undefined : sid);
      assert.equal(last.session === sid, !purpose);
      return last;
    }
    try {
      const first = await run();
      const service = await run({ purpose: 'session-title', level: 'persistent' });
      assert.notEqual(service.socket, first.socket);
      assert.equal(instruction(service.body), undefined);
      const second = await run();
      assert.equal(second.socket, first.socket);
      assert.equal(second.body.previous_response_id, 'resp_1');
      assert.equal(second.body.input.length, 1);
      rejectNext = true;
      const retry = await run();
      assert.equal(sent.at(-2).body.previous_response_id, 'resp_3');
      assert.equal(retry.body.previous_response_id, undefined);
      assert.notEqual(retry.socket, first.socket);
      assert.ok(retry.body.input.some(item => item.encrypted_content === 'synthetic_1'));
      assert.ok(retry.body.input.some(item => item.id === 'msg_1' && item.phase === 'final_answer'));
      const anchor = '\x3cbili-anchor rid="2544"\x3e\x3c/bili-anchor\x3e';
      const checkpoint = createUserMessage({ source: { kind: 'compact-checkpoint', compactionId: 'old' },
        content: [{ type: 'text', text: 'Резюме' }, { type: 'text', text: `Цитата${anchor} и продолжение` }] });
      history.push(checkpoint);
      const proxy = await run({ beforeRead() { generation = 'v1'; } });
      assert.ok(JSON.stringify(proxy.body.input).includes('Цитата и продолжение'));
      assert.ok(!JSON.stringify(proxy.body.input).includes('bili-anchor'));
      assert.ok(checkpoint.content[1].text.includes(anchor));
      assert.notEqual(proxy.socket, retry.socket);
      assert.equal(proxy.body.previous_response_id, undefined);
      const again = await run();
      assert.equal(again.socket, proxy.socket);
      assert.equal(again.body.previous_response_id, undefined);
      const changed = await run({ toolChange: true });
      assert.deepEqual(changed.body.input.find(x => x.type === 'additional_tools').tools.map(t => t.name), ['test_a', 'test_b']);
      assert.ok(!changed.body.input.some(x => /^tool_search_/.test(x.type)));
      generation = 'v2';
      const fresh = await run();
      assert.notEqual(fresh.socket, changed.socket);
      const other = await run({ model: 'gpt-6.9-future' });
      assert.notEqual(other.socket, fresh.socket);
      assert.ok(!other.body.input.some(item => item.encrypted_content));
      generation = undefined;
      const direct = await run({ level: 'persistent' });
      assert.notEqual(direct.socket, other.socket);
      assert.ok(instruction(direct.body));
      assert.ok(direct.body.input.some(item => item.encrypted_content === 'synthetic_1'));
      grant.accountId = 'new-account';
      const nextJwt = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: grant.accountId } })).toString('base64url');
      grant.access = `test.${nextJwt}.test`;
      const newer = await run();
      assert.notEqual(newer.socket, direct.socket);
      assert.ok(!newer.body.input.some(item => item.encrypted_content));
      assert.equal(newer.body.previous_response_id, undefined);
      const status = await routes.get('/api/chatgpt-codex/status').fetch(new Request('http://localhost/api/chatgpt-codex/status'));
      assert.ok((await status.json()).rejectedReplays > 0);
      console.log('PASS: собственный replay, прямые дельты и повтор, смена маршрута, инструментов, модели и аккаунта');
    } finally {
      grant.accountId = 'quota-account';
      closeOpenAICodexWebSocketSessions(sid);
    }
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
