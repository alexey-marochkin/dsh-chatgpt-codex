import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectAdapter } from '../adapter-contract.js';

const target = { width: 800, height: 600, maxImageBytes: 1024, imageTargetBytes: 512 };
const adapter = {
  listModels() {}, resolveModel() {}, prepareCall() {}, stream() {}, imageRequestPricing() {},
  imageRequestTarget: () => target
};
const models = [{ id: 'one' }, { id: 'two' }];

test('ожидание каталога, рабочий API, отсутствие дополнительного или основного метода', () => {
  assert.equal(inspectAdapter(adapter, []).report.status, 'pending');
  assert.equal(inspectAdapter(adapter, models).report.status, 'compatible');
  assert.equal(inspectAdapter({ ...adapter, imageRequestPricing: null }, models).report.status, 'limited');
  assert.equal(inspectAdapter({ ...adapter, stream: null }, models).report.status, 'update');
});

test('неисправная модель не блокирует текст и изображения других моделей', () => {
  for (const value of [NaN, 0, -1, 0.5, Infinity, undefined, 256]) {
    const { report, guard } = inspectAdapter({ ...adapter, imageRequestTarget: (_, id) =>
      id === 'two' ? { ...target, maxImageBytes: value } : target }, models);
    assert.equal(report.status, 'update');
    const history = { messages: [{ role: 'tool', content: [{ type: 'image' }] }, { role: 'user', content: 'текст' }] };
    assert.throws(() => guard('two', history), /обновление/);
    guard('one', history);
    guard('two', { messages: history.messages.slice(1) });
    assert.equal(history.messages[0].content[0].type, 'image');
  }
});

test('отсутствие API и исключения не раскрывают данные в отчёте', () => {
  for (const imageRequestTarget of [undefined, () => { throw new Error('secret'); }]) {
    const { report } = inspectAdapter({ ...adapter, imageRequestTarget }, models);
    assert.deepEqual(report, { status: 'update', failed: ['imageRequestTarget'], limited: [], pending: [] });
  }
});
