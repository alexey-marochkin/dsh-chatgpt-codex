const IMAGE_LIMITS = { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4718592, jpegQuality: 80 } } };
export const EXTENDED_CONTEXT_WINDOW = 1000000;

// Дополняет встроенный каталог известными тарифами Pi (earendil-works/pi, 03808d77); встроенная запись всегда приоритетна.
export function withExperimentalModels(native) {
  const models = [...native];
  for (const [id, contextWindow, input, output, cacheRead, cacheWrite] of [
    ['gpt-6.3-astra', 272000, 8, 40, 0.4, 10],
    ['gpt-6.2-astra', 272000, 8, 40, 0.4, 10],
    ['gpt-6.2-sol', 500000, 2, 10, 0.1, 2.5],
    ['gpt-6.1-terra', 500000, 1, 5, 0.05, 1.25]
  ]) {
    if (native.some(model => model.id === id)) continue;
    models.push({ id, name: id, experimental: true, type: 'chat', provider: 'openai-codex', api: 'openai-codex-responses',
      baseUrl: 'https://chatgpt.com/backend-api', input: ['text', 'image'], contextWindow, maxTokens: 128000, reasoning: true,
      thinkingLevelMap: { off: id === 'gpt-6.1-terra' ? 'none' : null, minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
      compat: { supportsOpenAIGrammarTools: true, supportsAdditionalTools: true, supportsToolSearch: true, supportsMidConvoSystemMessages: true },
      inputLimits: IMAGE_LIMITS,
      cost: { input, output, cacheRead, cacheWrite, tiers: [{ inputTokensAbove: 272000, input: input * 2, output: output * 1.5, cacheRead: cacheRead * 2, cacheWrite: cacheWrite * 2 }] }
    });
  }
  return models;
}

const LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

// Пересекает явно объявленные сервером усилия с уровнями, которые передаёт установленный pi-ai.
export function reasoningLevels(entry, known) {
  if (!Array.isArray(entry?.supported_reasoning_levels) || !known?.reasoning) return [];
  const advertised = entry.supported_reasoning_levels.map(item => item?.effort);
  return LEVELS.filter(level => advertised.includes(level) && known.thinkingLevelMap?.[level] !== null
    && (!(level === 'xhigh' || level === 'max') || known.thinkingLevelMap?.[level] !== undefined)
    && (known.thinkingLevelMap?.[level] ?? level) === level);
}

// Определяет поддержку расширенного контекста (1M) по потолку сервера или известным моделям с длинным окном.
export function supportsExtendedContext(entry, base, defaultWindow = base?.contextWindow ?? 272000) {
  if (!base || defaultWindow >= EXTENDED_CONTEXT_WINDOW) return false;
  if (Number.isInteger(entry?.max_context_window) && entry.max_context_window > 0) return entry.max_context_window > defaultWindow;
  return /(?:^|-)astra(?:$|-)/i.test(entry?.slug ?? '') || (entry?.slug !== 'gpt-5.5' && Array.isArray(base.cost?.tiers) && base.cost.tiers.length > 0);
}

// Возвращает дескриптор известной модели или синтезирует его по метаданным /codex/models для новых релизов.
// entry — запись модели из ответа сервера OpenAI, known — список моделей, известных установленному pi-ai.
export function resolveCatalogModel(entry, known, extended = false) {
  if (entry?.visibility !== 'list' || typeof entry.slug !== 'string' || !entry.slug) return null;
  const modalities = Array.isArray(entry.input_modalities)
    ? ['text', 'image'].filter(item => entry.input_modalities.includes(item))
    : undefined;
  if (modalities && !modalities.includes('text')) return null;
  const contextWindow = Number.isInteger(entry.context_window) && entry.context_window > 0 ? entry.context_window : undefined;
  const maxContextWindow = Number.isInteger(entry.max_context_window) && entry.max_context_window > 0 ? entry.max_context_window : undefined;
  const existing = known.find(item => item.id === entry.slug);
  const input = modalities ?? ['text', 'image'];
  const windowSize = contextWindow ?? existing?.contextWindow ?? 272000;
  const base = existing ?? {
    id: entry.slug, name: entry.slug, experimental: true, type: 'chat', provider: 'openai-codex', api: 'openai-codex-responses',
    baseUrl: 'https://chatgpt.com/backend-api', input, contextWindow: windowSize, maxTokens: Math.min(128000, windowSize),
    reasoning: Array.isArray(entry.supported_reasoning_levels),
    thinkingLevelMap: { off: null, minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
    compat: {
      supportsOpenAIGrammarTools: true, supportsAdditionalTools: true,
      supportsToolSearch: typeof entry.supports_search_tool === 'boolean' ? entry.supports_search_tool : true,
      supportsMidConvoSystemMessages: true
    },
    ...(input.includes('image') ? { inputLimits: IMAGE_LIMITS } : {}),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  };
  const resolvedWindow = extended && supportsExtendedContext(entry, base, windowSize)
    ? Math.max(EXTENDED_CONTEXT_WINDOW, maxContextWindow ?? 0)
    : contextWindow;
  const efforts = reasoningLevels(entry, base);
  return {
    ...base,
    ...(resolvedWindow ? { contextWindow: resolvedWindow } : {}),
    ...(existing && modalities ? { input: modalities } : {}),
    ...(Array.isArray(entry.supported_reasoning_levels) ? {
      reasoning: efforts.length > 0,
      thinkingLevelMap: Object.fromEntries(['off', ...LEVELS].map(level => [level, efforts.includes(level) ? level : null]))
    } : (!existing ? { reasoning: false, thinkingLevelMap: {} } : {})),
    name: typeof entry.display_name === 'string' && entry.display_name ? entry.display_name : base.name
  };
}

// Показывает только видимые модели и известные режимы, объявленные сервером для каждой модели.
export function catalogRows(catalog, known) {
  const rows = new Map();
  for (const model of catalog?.models ?? []) {
    if (model?.visibility !== 'list' || typeof model.slug !== 'string' || !model.slug) continue;
    const advertised = Array.isArray(model.service_tiers) ? model.service_tiers.map(tier => tier?.id) : [];
    if (!advertised.length && Array.isArray(model.additional_speed_tiers) && model.additional_speed_tiers.includes('fast')) advertised.push('priority');
    const tiers = ['default', ...['priority', 'fast', 'ultrafast'].filter(tier => advertised.includes(tier))];
    const descriptor = resolveCatalogModel(model, known);
    const extendedContext = Boolean(descriptor && supportsExtendedContext(model, descriptor));
    rows.set(model.slug, {
      id: model.slug,
      supported: Boolean(descriptor),
      ...(descriptor?.experimental ? { experimental: true } : {}),
      ...(extendedContext ? { extendedContext: true } : {}),
      tiers,
      efforts: reasoningLevels(model, descriptor)
    });
  }
  return [...rows.values()];
}

// После выгрузки Billion Context оболочка WebSocket остаётся, но без живого прокси шлёт запросы напрямую.
export function billionContextActive() {
  return globalThis[Symbol.for('billion-context.native-ws-intercept')] === true &&
    globalThis[Symbol.for('billion-context.native-intercept-state')] != null;
}

// Готовит бюджет и скорость после преобразований streamSimple, сохраняя штатный транспорт.
export function speedProvider(provider, resolveSpeed) {
  return { ...provider, streamSimple(model, context, options) {
    const tier = resolveSpeed(model.id);
    const main = options?.headers?.['x-bili-plugin-agent'] === 'main';
    // pi-ai кеширует WebSocket по аккаунту и сессии, не учитывая назначение запроса.
    // Вспомогательный вызов не должен занимать или наследовать сокет основного хода.
    const isolated = !main && billionContextActive();
    return provider.streamSimple(model, context, { ...options, ...(isolated ? { cacheRetention: 'none' } : {}), onPayload: async (body, requestModel) => {
      // pi-ai урезает ответ по несжатой истории. Прокси резервирует исходный бюджет,
      // а затем ограничивает его по сжатому входу, в том числе при инструментах в additional_tools.
      if (main && billionContextActive() && Number.isSafeInteger(body.max_output_tokens) && body.max_output_tokens > 0) {
        const budget = Math.min(options.maxTokens ?? model.maxTokens, model.maxTokens, model.contextWindow);
        if (Number.isSafeInteger(budget) && budget > body.max_output_tokens) body = { ...body, max_output_tokens: budget };
      }
      const payload = await options?.onPayload?.(body, requestModel) ?? body;
      return { ...payload, service_tier: tier };
    } });
  } };
}
