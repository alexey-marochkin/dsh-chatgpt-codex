import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Монтирует вкладку меню через публичный слот и управляет ответами сервера без настоящего аккаунта.
function fixture() {
  let plugin, menu, index = 0, refIndex = 0;
  const states = [], refs = [], effects = [], calls = [];
  let current = { provider: 'chatgpt-codex', model: 'model' };
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useSyncExternalStore: (_, snapshot) => snapshot(),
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
  const scope = {slots:{inject: (_,fn) => fn(), register: (opts,component) => { if(opts.name === 'conversation.input.model.options') menu=component; }}};
  plugin.apply({effect(){},slots:{inject(){}},inject: (deps,fn) => deps.includes('modelDirectories') && fn(scope)});
  const selections = [];
  const props = {
    directory:{getSnapshot:()=>({current})},
    selectModel: async selection => { selections.push({ ...selection }); current = { ...selection }; return { ok: true }; },
    send,language:'ru',locked:false,reportFailure:assert.fail
  };
  const control = menu(props);
  const render = (extra={}) => { index=refIndex=0; return control.type({...control.props,...extra}); };
  const renderCurrent = (extra={}) => { index=refIndex=0; const next = menu(props); return next ? next.type({...next.props,...extra}) : null; };
  return {data,calls,selections,effects,render,renderCurrent,menu,props,setCurrent: value => {current=value;}};
}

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
