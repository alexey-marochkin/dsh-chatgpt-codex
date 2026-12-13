import { checkContracts } from './compat.js';

// Оба поколения адаптера получают свои поля из одних и тех же лимитов.
const perImage = 1024 * 1024;
export const imageProfile = Object.freeze({
  maxRequestImageBytes: 20 * perImage, maxRequestImages: 50, imageOffloadCountQuantum: 10,
  requestImagePixelBudget: 4194304, requestImageMaxBytes: perImage,
  requestImageBudgetCount: 20, maxImageBytes: perImage
});

// Проверяет контракт нормализатора DSH до чтения вложений.
function validTarget(target) {
  return [target?.width, target?.height, target?.maxImageBytes, target?.imageTargetBytes]
    .every(value => Number.isSafeInteger(value) && value > 0) && target.imageTargetBytes <= target.maxImageBytes;
}

// Проверяет модели на реальном адаптере без вызова потока, авторизации и доступа к чатам.
export function inspectAdapter(adapter, models) {
  const invalid = new Set();
  const report = checkContracts([
    ...['listModels', 'resolveModel', 'prepareCall', 'stream'].map(id => ({ id, probe: () => typeof adapter[id] === 'function' })),
    { id: 'imageRequestTarget', probe() {
      if (typeof adapter.imageRequestTarget !== 'function') return false;
      if (!models.length) return undefined;
      for (const { id } of models) {
        try {
          const target = adapter.imageRequestTarget('openai-codex', id, { width: 800, height: 600, bytes: 102400 });
          if (!validTarget(target)) invalid.add(id);
        } catch { invalid.add(id); }
      }
      return !invalid.size;
    } },
    { id: 'imageRequestPricing', optional: true, probe: () => typeof adapter.imageRequestPricing === 'function' }
  ]);
  // Не блокируем текст и исправные модели из-за сбоя обработки изображений.
  function guard(model, options) {
    if (typeof adapter.imageRequestTarget === 'function' && !invalid.has(model)) return;
    if (!options || options.messages?.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image'))) {
      throw new Error('ChatGPT — Codex: требуется обновление плагина для обработки изображений. История сохранена.');
    }
  }
  return { report, guard };
}
