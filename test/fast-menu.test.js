import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Монтирует вкладку меню через публичный слот и управляет ответами сервера без настоящего аккаунта.
function fixture() {
  let plugin, menu, index = 0, refIndex = 0, injectUI, registrations = 0, subscribeUI;
  const states = [], refs = [], effects = [], calls = [];
  let current = { provider: 'chatgpt-codex', model: 'model' };
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useSyncExternalStore: (subscribe, snapshot) => { subscribeUI ??= subscribe; return snapshot(); },
    useState(initial) { const i = index++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = value; }]; },
    useRef(initial) { return refs[refIndex++] ??= {current:initial}; },
    useEffect(fn) { effects.push(fn); }
  };
  const data = {hasCredential:true,configured:true,catalog:{rows:[{id:'model',supported:true,tiers:['default','priority']}]},speeds:{},extendedContext:{}};
  const send = async (action, body) => {
    calls.push({action,body});
    if (action === 'speed') data.speeds[body.model] = body.tier;
    if (action === 'extended-context') data.extendedContext[body.model] = body.enabled;
    return structuredClone(data);
  };
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    setTimeout: () => 1, clearTimeout() {},
    window:{__ModuleLoader__:{load: entry => { plugin = entry.factory(name => name === 'react' ? react : {Tooltip:'tooltip'}); }}}
  });
  const scope = {slots:{inject: (_,fn) => fn(), register: (opts,component) => {
    if(opts.name === 'conversation.input.model.options') { menu=component; registrations++; }
  }}};
  plugin.apply({effect(){},slots:{inject(){}},inject(deps,fn) {
    if (deps.includes('modelDirectories')) fn(scope);
    if (deps.includes('devosUI')) injectUI = fn;
  }});
  // Имитирует подключение и снятие клиентского сервиса Cordis.
  function mountUI(devosUI) {
    let dispose;
    injectUI({devosUI, effect(fn) { dispose = fn(); }});
    return dispose;
  }
  const selections = [];
  const props = {
    directory:{getSnapshot:()=>({current})},
    selectModel: async selection => { selections.push({ ...selection }); current = { ...selection }; return { ok: true }; },
    send,language:'ru',locked:false,reportFailure:assert.fail
  };
  const control = menu(props);
  const render = (extra={}) => { index=refIndex=0; return control.type({...control.props,...extra}); };
  const renderCurrent = (extra={}) => { index=refIndex=0; const next = menu(props); return next ? next.type({...next.props,...extra}) : null; };
  return {data,calls,selections,effects,render,renderCurrent,menu,props,mountUI,subscribeUI,registrations:()=>registrations,setCurrent: value => {current=value;}};
}

test('DevOS UI: единое меню параметров, сохранение настроек и живая выгрузка без повторного слота', async () => {
  const f = fixture();
  const model = 'gpt-6.3-astra';
  f.data.catalog.rows = [{id:model,supported:true,extendedContext:true,persistent:true,tiers:['default','priority'],efforts:['high','persistent']}];
  f.setCurrent({provider:'chatgpt-codex',model,reasoningEffort:'high'});
  f.renderCurrent(); f.effects[0](); await new Promise(resolve=>setImmediate(resolve));
  const Menu = () => null;
  let refreshes = 0;
  const unsubscribe = f.subscribeUI(() => refreshes++);
  f.mountUI({version:2,Menu});
  f.mountUI({version:1});
  assert.equal(refreshes, 0);
  assert.equal(f.renderCurrent().children.length,3);
  const dispose = f.mountUI({version:1,Menu});
  assert.equal(refreshes, 1);
  const view = f.renderCurrent();
  assert.equal(view.type, Menu);
  assert.equal(view.props.reportFailure, f.props.reportFailure);
  assert.equal(view.props.label, 'Codex');
  assert.equal(view.props.items.length,3);
  assert(view.props.items.every(item=>item.kind==='switch' && item.hint && !item.checked));
  const items = (props) => f.renderCurrent(props).props.items;
  await items({locked:true})[0].onChange(true);
  assert.equal(f.calls.length,1);
  await items()[0].onChange(true);
  await items()[1].onChange(true);
  await items()[2].onChange(true);
  assert.equal(f.data.speeds[model],'priority');
  assert.equal(f.data.extendedContext[model],true);
  assert.equal(f.selections[0].reasoningEffort,'persistent');
  assert(items().every(item=>item.checked));
  await items()[2].onChange(false);
  assert.equal(f.selections[1].reasoningEffort,'high');
  const unload = f.mountUI({version:1,Menu});
  dispose();
  assert.equal(f.renderCurrent().type, Menu);
  unload();
  assert.equal(refreshes, 3);
  assert.equal(f.renderCurrent().children.length,3);
  unsubscribe();
  f.mountUI({version:1,Menu})();
  assert.equal(refreshes, 3);
  assert.equal(f.registrations(),1);
});

test('DevOS UI: ползунок выбирает только реальные уровни текущей модели и не меняет настройки провайдера', async () => {
  const f = fixture();
  f.data.catalog.rows[0].efforts = ['low', 'medium', 'high', 'persistent', 'high', 'other'];
  f.mountUI({version:1, Menu: () => null});
  f.renderCurrent(); f.effects[0](); await new Promise(resolve=>setImmediate(resolve));
  const slider = extra => f.renderCurrent(extra)?.props.items.find(item => item.kind === 'slider');
  assert.equal(slider(), undefined);
  f.data.reasoningDefaults = {model:'medium'};
  f.effects[0](); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(slider().value, 'medium');
  assert.equal(slider().options.map(option => option.value).join(','), 'low,medium,high');
  assert.equal(slider().options[1].label, 'Средний');
  assert.equal(slider({language:'en'}).options[1].label, 'Medium');
  assert.equal(slider({selectModel:undefined}), undefined);
  assert.equal(slider({currentEffort:'other'}), undefined);
  assert.equal(slider({currentEffort:'persistent'}), undefined);
  await slider({locked:true}).onChange('high');
  await slider().onChange('max');
  await slider().onChange('persistent');
  await slider().onChange('medium');
  assert.equal(f.selections.length, 0);
  await slider().onChange('high');
  assert.deepEqual(f.selections, [{provider:'chatgpt-codex',model:'model',reasoningEffort:'high'}]);
  assert.equal(slider().value, 'high');
  assert.equal(f.data.reasoningDefaults.model, 'medium');
  f.data.catalog.rows[0].efforts = ['high', 'high', 'persistent'];
  f.effects[0](); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(slider(), undefined);
});

test('молния меню скрыта для чужого провайдера и недоступного Fast', async () => {
  const f=fixture();
  f.setCurrent({provider:'deepseek',model:'model'});
  assert.equal(f.menu(f.props),null);
  assert.equal(f.render(),null);
  f.effects[0](); await new Promise(resolve=>setImmediate(resolve));
  assert(f.render());
  f.data.catalog.rows[0].tiers=['default'];
  f.effects[0](); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.render(),null);
});

test('одна кнопка меняет Fast выбранной модели, заливку и доступное состояние', async () => {
  const f=fixture(); f.render(); f.effects[0](); await new Promise(resolve=>setImmediate(resolve));
  const toggle = () => f.render().children[1];
  let button = toggle().type(toggle().props).children[0];
  assert.equal(button.props.role,'switch');
  assert.equal(button.props['aria-checked'],false);
  assert.equal(button.children[0].props.fill,'none');
  await button.props.onClick();
  button=toggle().type(toggle().props).children[0];
  assert.equal(button.props['aria-checked'],true);
  assert.equal(button.children[0].props.fill,'currentColor');
  assert.equal(f.calls.filter(c=>c.action==='speed')[0].body.model,'model');
  assert.equal(f.calls.filter(c=>c.action==='speed')[0].body.tier,'priority');
  const locked=f.render({locked:true}).children[1];
  assert.equal(locked.props.disabled,true);
  await locked.props.onClick();
  assert.equal(f.calls.filter(c=>c.action==='speed').length,1);
  await button.props.onClick();
  assert.equal(f.data.speeds.model,'default');
});

test('меню модели в чате позволяет переключать контекст 1M у Astra рядом с Fast', async () => {
  const f = fixture();
  f.data.catalog.rows = [{ id: 'gpt-6.3-astra', supported: true, extendedContext: true, tiers: ['default', 'priority'] }];
  f.setCurrent({ provider: 'chatgpt-codex', model: 'gpt-6.3-astra' });
  const control = f.menu(f.props);
  const render = () => f.render({ model: 'gpt-6.3-astra' });
  assert.equal(control.props.model, 'gpt-6.3-astra');
  render(); f.effects[0](); await new Promise(resolve => setImmediate(resolve));
  let group = render();
  assert.equal(group.props.className, 'dsh-codex-options-group');
  assert.equal(group.children.length, 2);
  let ctxToggle = group.children[1].children[1];
  let button = ctxToggle.type(ctxToggle.props).children[0];
  assert.equal(button.props.role, 'switch');
  assert.equal(button.props['aria-checked'], false);
  assert.equal(button.props.className, 'dsh-codex-1m');
  await button.props.onClick();
  group = render();
  ctxToggle = group.children[1].children[1];
  button = ctxToggle.type(ctxToggle.props).children[0];
  assert.equal(button.props['aria-checked'], true);
  assert.equal(button.props.className, 'dsh-codex-1m dsh-codex-1m-on');
  const call = f.calls.find(c => c.action === 'extended-context');
  assert.equal(call.body.model, 'gpt-6.3-astra');
  assert.equal(call.body.enabled, true);
});

test('меню модели позволяет включать и выключать Persistent (∞) для GPT-6.3-Astra', async () => {
  const f = fixture();
  f.data.catalog.rows = [{ id: 'gpt-6.3-astra', supported: true, extendedContext: true, persistent: true, tiers: ['default', 'priority'], efforts: ['low', 'high', 'max', 'persistent'] }];
  f.setCurrent({ provider: 'chatgpt-codex', model: 'gpt-6.3-astra', reasoningEffort: 'high' });
  f.renderCurrent(); f.effects[0](); await new Promise(resolve => setImmediate(resolve));
  let group = f.renderCurrent();
  assert.equal(group.children.length, 3);
  let persistentToggle = group.children[2].children[1];
  let button = persistentToggle.type(persistentToggle.props).children[0];
  assert.equal(button.props.role, 'switch');
  assert.equal(button.props['aria-checked'], false);
  assert.equal(button.props.className, 'dsh-codex-persistent');
  await button.props.onClick();
  assert.deepEqual(f.selections[0], { provider: 'chatgpt-codex', model: 'gpt-6.3-astra', reasoningEffort: 'persistent' });
  group = f.renderCurrent();
  persistentToggle = group.children[2].children[1];
  button = persistentToggle.type(persistentToggle.props).children[0];
  assert.equal(button.props['aria-checked'], true);
  assert.equal(button.props.className, 'dsh-codex-persistent dsh-codex-persistent-on');
  await button.props.onClick();
  assert.deepEqual(f.selections[1], { provider: 'chatgpt-codex', model: 'gpt-6.3-astra', reasoningEffort: 'high' });
});
