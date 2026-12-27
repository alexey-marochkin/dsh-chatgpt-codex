import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Монтирует регистрацию карточки с управляемым состоянием, не обращаясь к аккаунту пользователя.
function renderCard(status, hasCredential, extra = {}, send = () => {}, language = 'ru') {
  let plugin;
  let registration;
  let component;
  let stateIndex = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: initial => [stateIndex++ === 0 ? { status, modelCount: 1, hasCredential, ...extra } : stateIndex === 4 ? {} : initial, () => {}],
    useRef: () => ({ current: null }),
    useEffect() {},
    useLayoutEffect() {}
  };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load: entry => {
      plugin = entry.factory(name => name === 'react' ? react : { createPortal: child => ({ portal: child }) });
    } } }
  });
  plugin.apply({ effect() {}, inject() {}, slots: {
    inject(name, callback) { if (name === 'settings.models.provider-card') callback(); },
    register(options, panel) { registration = options; component = panel; }
  } });
  const tree = component({ send, language, configured: true });
  return { registration, tree, rendered: JSON.stringify(tree) };
}

test('карточка регистрируется в выборе поставщика, а не в нижнем блоке страницы', () => {
  const { registration } = renderCard('signed-out');
  assert.equal(registration.name, 'settings.models.provider-card');
  assert.equal(registration.key, 'chatgpt-codex');
});

test('карточка показывает нарушенный контракт независимо от авторизации', () => {
  const { rendered } = renderCard('connected', true, { compatibility: { status: 'update', failed: ['imageRequestTarget'] } });
  assert.match(rendered, /Требует обновления/);
  assert.match(rendered, /imageRequestTarget/);
});

test('кнопка авторизации переключается между входом, выходом и отменой', () => {
  for (const [status, credential, expected] of [
    ['signed-out', false, 'Войти через ChatGPT'], ['connected', true, 'Отключить'],
    ['stored', true, 'Отключить'], ['error', true, 'Отключить'], ['error', false, 'Войти через ChatGPT'],
    ['signing-in', false, 'Отменить вход'], ['loading', undefined, 'Войти через ChatGPT']
  ]) {
    const { tree } = renderCard(status, credential);
    const actions = tree.children.find(child => child?.type === 'div').children.filter(child => child?.type === 'button');
    const auth = actions.filter(child => ['Войти через ChatGPT', 'Отключить', 'Отменить вход'].includes(child.children[0]));
    assert.equal(auth.length, 1);
    assert.equal(auth[0].children[0], expected);
    assert.equal(auth[0].props.disabled, status === 'loading');
  }
});

test('нажатие входа открывает браузер после получения адреса, без повторного открытия при опросе', async () => {
  let plugin, panel, stateIndex, refIndex;
  const states = [], refs = [], effects = [], opened = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) { const index = stateIndex++; if (!(index in states)) states[index] = initial; return [states[index], value => { states[index] = value; }]; },
    useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial }; },
    useEffect(effect, deps) { if (deps?.length === 2 && typeof deps[0] === 'string') effects.push(effect); },
    useLayoutEffect() {}
  };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window: { open: (...args) => opened.push(args), __ModuleLoader__: { load: entry => { plugin = entry.factory(name => name === 'react' ? react : { createPortal: child => child }); } } }
  });
  plugin.apply({ effect() {}, inject() {}, slots: { inject: (_, fn) => fn(), register: (_, component) => { panel = component; } } });
  const render = () => {
    stateIndex = 0; refIndex = 0;
    const tree = panel({ language: 'ru', send: async () => ({ status: 'signing-in' }) });
    effects.splice(0).forEach(effect => effect());
    return tree;
  };
  states[0] = { status: 'signed-out', hasCredential: false };
  const initial = render();
  const login = initial.children.find(child => child?.type === 'div').children.find(child => child?.children?.includes('Войти через ChatGPT'));
  await login.props.onClick();
  render();
  assert.equal(opened.length, 0);
  states[0] = { status: 'signing-in', url: 'https://auth.openai.com/test' };
  const waiting = render();
  render();
  assert.deepEqual(opened, [['https://auth.openai.com/test', '_blank', 'noopener,noreferrer']]);
  assert.doesNotMatch(JSON.stringify(waiting), /"href":"https:\/\/auth.openai.com|Открыть страницу входа|Открыть браузер/);
});

test('индикатор монтируется только для моделей нашего коннектора, включая переключение поставщика', () => {
  let plugin, dock;
  let current = { provider: 'chatgpt-codex', model: 'gpt-6-astra' };
  const react = { createElement: (type, props) => ({ type, props }), useSyncExternalStore: (_, snapshot) => snapshot() };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load: entry => { plugin = entry.factory(name => name === 'react' ? react : {}); } } }
  });
  const scope = { modelDirectories: {}, slots: { inject: (_, fn) => fn(), register: (options, component) => { if (options.name === 'conversation.composer.dock') dock = component; } } };
  plugin.apply({ effect() {}, slots: { inject() {} }, inject: (deps, fn) => deps.includes('modelDirectories') && fn(scope) });
  const props = { directory: { getSnapshot: () => ({ current }) }, send() {}, language: 'ru' };
  assert(dock(props));
  for (const provider of ['deepseek', 'openai-codex', 'openai']) {
    current = { provider, model: 'gpt-6-astra' };
    assert.equal(dock(props), null);
  }
  current = null;
  assert.equal(dock(props), null);
  current = { provider: 'chatgpt-codex', model: 'gpt-6.1-sol' };
  assert(dock(props));
});

test('подтверждённый вход показывает зелёную точку и подпись в строке поставщика', () => {
  const { rendered } = renderCard('connected');
  assert.match(rendered, /Вошёл в систему/);
  assert.match(rendered, /portal/);
  assert.match(rendered, /--dsw-alias-state-success-primary/);
});

test('сохранённый токен и отсутствие входа не показывают подтверждённый зелёный статус', () => {
  for (const status of ['signed-out', 'stored', 'error']) {
    const { rendered } = renderCard(status);
    assert.doesNotMatch(rendered, /Вошёл в систему|--dsw-alias-state-success-primary/);
  }
});

test('Применить доступна после входа и при восстановлении сохранённой авторизации', () => {
  for (const status of ['signed-out', 'stored', 'connected']) {
    const { tree } = renderCard(status);
    const apply = tree.children.find(child => child?.type === 'button' && child.children.includes('Применить'));
    assert(apply);
    assert.equal(apply.props.disabled, status === 'signed-out');
  }
});

// Рендерит лимиты с фиксированным состоянием, не запуская опрос и авторизацию.
function renderQuota(state, settings) {
  let plugin, dock, index = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useSyncExternalStore: (_, snapshot) => snapshot(),
    useState: initial => [index++ === 0 ? state : index === 2 ? true : initial, () => {}],
    useRef: () => ({ current: null }), useEffect() {}, useLayoutEffect() {}
  };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    document: { body: {} },
    window: { __ModuleLoader__: { load: entry => { plugin = entry.factory(name => name === 'react' ? react : name === 'react-dom' ? { createPortal: child => child } : { Tooltip: 'tooltip' }); } } }
  });
  const scope = { slots: { inject: (_, fn) => fn(), register: (_, component) => { dock = component; } } };
  plugin.apply({ effect() {}, slots: { inject() {} }, inject: (deps, fn) => deps.includes('modelDirectories') && fn(scope) });
  const props = { directory: { getSnapshot: () => ({ current: { provider: 'chatgpt-codex' } }) }, send() {}, language: 'ru', settings };
  return JSON.stringify(dock(props).type(props));
}

test('панель индикатора не содержит управление входом даже во время авторизации', () => {
  for (const status of ['signed-out', 'signing-in', 'error', 'connected']) {
    const rendered = renderQuota({ status, url: 'https://auth.openai.com/test' }, false);
    assert.doesNotMatch(rendered, /Подключить лимиты|Отключить лимиты|Открыть страницу входа|auth.openai.com|quota-actions|password/);
    assert.match(rendered, /Настройки → Модели/);
  }
});

test('настройки используют общий вход без второй авторизации лимитов', () => {
  const rendered = renderQuota({ status: 'signed-out' }, true);
  assert.match(rendered, /Войдите в ChatGPT/);
  assert.match(rendered, /"type":"svg"/);
  assert.doesNotMatch(rendered, /общий вход|один вход|share one/);
  assert.match(rendered, /Обновить лимиты/);
  assert.doesNotMatch(rendered, /Подключить лимиты|Отключить лимиты|Войти в лимиты|второй шаг/);
});

test('компактная подпись недельного лимита сохраняет процент и кольцо', () => {
  const tree = renderQuota({ status: 'connected', data: { weekly: { remainingPercent: 86 }, windows: [] } }, false);
  assert.match(tree, /Неделя: 86%/);
  assert.match(tree, /Н: 86%/);
  assert.match(tree, /"className":"dsh-quota-remaining"/);
});

test('индикатор красный строго ниже 20%, но не для неизвестных или устаревших данных', () => {
  for (const [percent, status, fetchedAt, expected] of [
    [19.9, 'connected', Date.now(), true], [0, 'connected', Date.now(), true],
    [20, 'connected', Date.now(), false], [21, 'connected', Date.now(), false],
    [null, 'connected', Date.now(), false], [10, 'error', Date.now(), false],
    [10, 'connected', Date.now() - 180000, false]
  ]) {
    const tree = renderQuota({ status, fetchedAt, data: { weekly: { remainingPercent: percent }, windows: [], resetsAvailable: null } }, false);
    assert.equal(tree.includes('dsh-quota-low'), expected);
  }
});

test('индикатор жёлтый от 20% до 30%, красный имеет приоритет', () => {
  for (const [percent, expected] of [[19.9, false], [20, true], [29.9, true], [30, false], [null, false]]) {
    const tree = renderQuota({ status: 'connected', fetchedAt: Date.now(), data: { weekly: { remainingPercent: percent }, windows: [], resetsAvailable: null } }, false);
    assert.equal(tree.includes('dsh-quota-warning'), expected);
    assert.match(tree, /"className":"dsh-quota-pill"/);
    if (expected) assert.match(tree, /"type":"circle","props":\{"className":"dsh-quota-remaining dsh-quota-warning"/);
  }
});

test('полоски подробной панели используют пороги каждого окна и не окрашивают устаревшие данные', () => {
  for (const [value, status, expired, expected] of [[10, 'connected', false, 'dsh-quota-low'], [20, 'connected', false, 'dsh-quota-warning'], [27, 'connected', false, 'dsh-quota-warning'], [30, 'connected', false, ''], [null, 'connected', false, ''], [10, 'error', false, ''], [10, 'connected', true, '']]) {
    const tree = JSON.parse(renderQuota({ status, fetchedAt: Date.now(), data: { windows: [{ id: 'short', name: 'Short', seconds: 18000, remainingPercent: value, resetsAt: (Date.now() + (expired ? -1000 : 3600000)) / 1000 }], resetsAvailable: null } }, false));
    const find = node => !node || typeof node !== 'object' ? undefined : node.type === 'progress' ? node : (Array.isArray(node) ? node : node.children ?? []).map(find).find(Boolean);
    assert.equal(find(tree).props.className, expected);
  }
});


test('флажки списка чата скрывают и возвращают модель, не предлагая неподдерживаемые', async () => {
  const calls = [];
  const send = async (action, { model, enabled }) => calls.push([action, model, enabled]);
  const catalog = { rows: [{ id: 'model', supported: true, tiers: [] }, { id: 'audio', supported: false }] };
  for (const visible of [true, false]) {
    const { tree } = renderCard('connected', true, { catalog, configured: true, modelVisibility: visible ? {} : { model: false } }, send);
    const inputs = [];
    JSON.stringify(tree, (_, node) => {
      if (node?.type === 'input' && node.props.type === 'checkbox') inputs.push(node.props);
      return node;
    });
    assert.equal(inputs.length, 1);
    assert.match(inputs[0]['aria-label'], /Показывать в чате.*model/);
    assert.equal(inputs[0].checked, visible);
    assert.equal(inputs[0].disabled, false);
    await inputs[0].onChange({ target: { checked: !visible } });
  }
  assert.deepEqual(calls, [['model-visibility', 'model', false], ['model-visibility', 'model', true]]);
  const { rendered } = renderCard('connected', true, { catalog, configured: false }, send, 'en');
  assert.match(rendered, /Show in chat.*model/);
  assert.match(rendered, /"type":"checkbox"[^}]*"disabled":true/);
});

test('панель показывает ошибку каталога, неизвестные модели, доступные скорости и переключатель 1M', () => {
  const { rendered } = renderCard('connected', true, { configured:true, speeds:{model:'ultrafast'}, extendedContext:{'gpt-6.3-astra':true}, catalog:{source:'cache',fetchedAt:1000,error:'CATALOG_HTTP_503',rows:[{id:'model',supported:true,tiers:['default','priority']},{id:'gpt-6.3-astra',supported:true,extendedContext:true,tiers:['default','priority']},{id:'new-model',supported:false,tiers:['default']}]}});
  assert.match(rendered, /CATALOG_HTTP_503/);
  assert.match(rendered, /Нужна поддержка в адаптере DSH/);
  assert.match(rendered, /"enabled":false/);
  assert.match(rendered, /"model":"gpt-6\.3-astra"/);
  assert.match(rendered, /"enabled":true/);
  assert.doesNotMatch(rendered, /"value":"ultrafast"/);
  assert.match(rendered, /Рассуждение по умолчанию model/);
});

test('индикатор лимитов регистрируется в подвале чата и в окне новой сессии, раскрываясь вниз или вверх по месту', () => {
  let plugin;
  const registrations = [];
  const positions = [];
  let rect = { top: 260, bottom: 288, right: 1100 };
  let stateIndex = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useSyncExternalStore: (_, snapshot) => snapshot(),
    useState: initial => [stateIndex++ === 0 ? { status: 'connected', fetchedAt: Date.now(), data: { weekly: { remainingPercent: 80 }, windows: [], resetsAvailable: null } } : stateIndex === 2 ? true : initial, value => { if (value && (value.top !== undefined || value.bottom !== undefined)) positions.push(value); }],
    useRef: () => ({ current: { getBoundingClientRect: () => rect, querySelector: () => null } }),
    useEffect() {},
    useLayoutEffect(fn) { fn(); }
  };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    document: { body: {}, hidden: false, addEventListener() {}, removeEventListener() {} },
    window: { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {}, __ModuleLoader__: { load: entry => { plugin = entry.factory(name => name === 'react' ? react : name === 'react-dom' ? { createPortal: child => child } : { Tooltip: 'tooltip' }); } } }
  });
  const scope = {
    modelDirectories: { directoryFor: () => ({ store: { subscribe: () => () => {}, getSnapshot: () => ({ current: { provider: 'chatgpt-codex' } }) }, select: async () => ({ ok: true }) }) },
    slots: { inject: (_, fn) => fn(), register: (opts, component) => registrations.push({ opts, component }) }
  };
  plugin.apply({ effect() {}, slots: { inject() {} }, inject: (deps, fn) => deps.includes('modelDirectories') && fn(scope) });
  assert.equal(registrations.some(item => item.opts.name === 'conversation.composer.dock' && item.opts.id === 'chatgpt-codex-quota'), true);
  const heroReg = registrations.find(item => item.opts.name === 'conversation.hero.options' && item.opts.id === 'chatgpt-codex-quota');
  assert.ok(heroReg);
  const props = { directory: { subscribe: () => () => {}, getSnapshot: () => ({ current: { provider: 'chatgpt-codex' } }) }, send() {}, language: 'ru', settings: false };
  heroReg.component(props).type(props);
  assert.equal(positions[0].top, 296);
  assert.equal(positions[0].bottom, undefined);
  stateIndex = 0;
  rect = { top: 740, bottom: 768, right: 1100 };
  heroReg.component(props).type(props);
  assert.equal(positions[1].bottom, 68);
  assert.equal(positions[1].top, undefined);
});

test('таблица настроек показывает Persistent ∞ и кнопку переключения режима для Astra', () => {
  const { tree, rendered } = renderCard('connected', true, {
    configured: true,
    reasoningDefaults: { 'gpt-6.3-astra': 'persistent' },
    catalog: { source: 'network', fetchedAt: 1000, rows: [{ id: 'gpt-6.3-astra', supported: true, persistent: true, extendedContext: true, tiers: ['default', 'priority'], efforts: ['low', 'high', 'max', 'persistent'] }] }
  });
  assert.match(rendered, /Persistent ∞/);
  // Разворачиваем компоненты кнопок в строке таблицы, чтобы проверить aria-checked и aria-label кнопки Persistent.
  const findButton = node => !node || typeof node !== 'object' ? []
    : Array.isArray(node) ? node.flatMap(findButton)
    : typeof node.type === 'function' ? findButton(node.type({ ...(node.props ?? {}), children: node.children }))
    : [
      ...(node.type === 'button' && String(node.props?.className ?? '').includes('dsh-codex-persistent') ? [node] : []),
      ...(Array.isArray(node.children) ? node.children.flatMap(findButton) : [])
    ];
  const persistentButtons = findButton(tree);
  assert.equal(persistentButtons.length, 1);
  assert.equal(persistentButtons[0].props['aria-label'], 'Persistent режим gpt-6.3-astra');
  assert.equal(persistentButtons[0].props['aria-checked'], true);
});
