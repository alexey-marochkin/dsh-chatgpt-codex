const IMAGE_LIMITS = { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4718592, jpegQuality: 80 } } };
export const EXTENDED_CONTEXT_WINDOW = 1000000;
export const MAX_PERSISTENT_MINUTES = 365 * 24 * 60;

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
    models.push({ id, name: id, ...(id === 'gpt-6.3-astra' ? {} : { experimental: true }), type: 'chat', provider: 'openai-codex', api: 'openai-codex-responses',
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

// Определяет поддержку Persistent режима по каталогу сервера или известной модели GPT-6.3 Astra.
// entry — запись модели из ответа сервера, known — дескриптор модели с поддержкой рассуждений.
export function supportsPersistent(entry, known) {
  if (!known?.reasoning) return false;
  if (Array.isArray(entry?.supported_reasoning_levels) && entry.supported_reasoning_levels.some(item => item?.effort === 'persistent')) return true;
  return entry?.slug === 'gpt-6.3-astra' && (!Array.isArray(entry?.supported_reasoning_levels) || entry.supported_reasoning_levels.length > 0);
}

// Пересекает явно объявленные сервером усилия с уровнями, которые передаёт установленный pi-ai.
export function reasoningLevels(entry, known) {
  if (!Array.isArray(entry?.supported_reasoning_levels) || !known?.reasoning) return [];
  const advertised = entry.supported_reasoning_levels.map(item => item?.effort);
  const efforts = LEVELS.filter(level => advertised.includes(level) && known.thinkingLevelMap?.[level] !== null
    && (!(level === 'xhigh' || level === 'max') || known.thinkingLevelMap?.[level] !== undefined)
    && (known.thinkingLevelMap?.[level] ?? level) === level);
  if (supportsPersistent(entry, known)) efforts.push('persistent');
  return efforts;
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
    const efforts = reasoningLevels(model, descriptor);
    rows.set(model.slug, {
      id: model.slug,
      supported: Boolean(descriptor),
      ...(descriptor?.experimental ? { experimental: true } : {}),
      ...(extendedContext ? { extendedContext: true } : {}),
      ...(efforts.includes('persistent') ? { persistent: true } : {}),
      tiers,
      efforts
    });
  }
  return [...rows.values()];
}

// После выгрузки Billion Context оболочка WebSocket остаётся, но без живого прокси шлёт запросы напрямую.
export function billionContextActive() {
  return globalThis[Symbol.for('billion-context.native-ws-intercept')] === true &&
    globalThis[Symbol.for('billion-context.native-intercept-state')] != null;
}

// Форматирует метку времени в строку UTC вида YYYY-MM-DD HH:MM:SS UTC для дедлайна persistent режима.
export function formatUtcTimestamp(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}

// Запоминает начало окна, а не новый срок на каждый запрос. Внешний deadlineAt (Unix-мс)
// ограничивает даже продлённое окно. Явный бюджет без интервала не продлевается.
export function resolvePersistentBudget(windows, sessionId, settings, now = Date.now()) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) || typeof settings.then === 'function' ||
      Object.keys(settings).some(key => !['budgetMinutes', 'refreshMinutes', 'deadlineAt'].includes(key))) {
    throw new Error('INVALID_PERSISTENT_BUDGET');
  }
  const { budgetMinutes = 24 * 60, deadlineAt } = settings;
  const defaultRefresh = settings.budgetMinutes === undefined && deadlineAt === undefined ? 12 * 60 : 0;
  const { refreshMinutes = defaultRefresh } = settings;
  if (!Number.isSafeInteger(budgetMinutes) || budgetMinutes < 1 || budgetMinutes > MAX_PERSISTENT_MINUTES ||
      !Number.isSafeInteger(refreshMinutes) || refreshMinutes < 0 || refreshMinutes > budgetMinutes ||
      (deadlineAt !== undefined && (!Number.isSafeInteger(deadlineAt) || deadlineAt < 0 || deadlineAt >= Date.UTC(10000, 0)))) {
    throw new Error('INVALID_PERSISTENT_BUDGET');
  }
  let startedAt = windows.get(sessionId) ?? now;
  if (refreshMinutes > 0 && now - startedAt >= refreshMinutes * 60_000) startedAt = now;
  if (sessionId) windows.set(sessionId, startedAt);
  const end = Math.min(startedAt + budgetMinutes * 60_000, deadlineAt ?? Infinity);
  return { deadlineUtc: formatUtcTimestamp(end), budgetMinutes, refreshMinutes };
}

// Формирует developer-инструкцию из того же снимка, по которому вычислен UTC-дедлайн.
export function persistentInstructions({ deadlineUtc, budgetMinutes, refreshMinutes }) {
  const duration = budgetMinutes % 60 === 0 ? `${budgetMinutes / 60}-hour` : `${budgetMinutes}-minute`;
  const interval = refreshMinutes % 60 === 0 ? refreshMinutes / 60 : refreshMinutes;
  const unit = refreshMinutes % 60 === 0 ? 'hour' : 'minute';
  const renewal = refreshMinutes === 0 ? 'no automatic refresh'
    : `automatically refreshed every ${interval} ${unit}${interval === 1 ? '' : 's'} on subsequent requests`;
  return [
    '## Persistent Mode',
    '',
    'You are now in persistent mode for this session until explicitly disabled.',
    `You have up to a ${duration} working budget (${renewal}). The deadline below takes precedence.`,
    'Do not rush, compromise on quality, or stop prematurely. Finish earlier if the task is complete.',
    '',
    'Be extremely persistent, thorough, and ambitious in fulfilling the user’s request:',
    '- If the user specifies a concrete deliverable or stopping condition, keep working until you have achieved and verified that outcome.',
    '- Treat your first satisfactory result as a starting point; check your work, test assumptions, investigate failures, and try alternative approaches when a check fails.',
    '- Before ending your turn, ask yourself what you would do next if the user simply replied “keep going.” If that would meaningfully improve, complete, or verify the requested result within scope, do it now and reassess.',
    '- When the deadline is reached, stop work and report progress, checks and unfinished items. Otherwise, verify the goal and stopping conditions before finishing.',
    '',
    `The task deadline is ${deadlineUtc}.`
  ].join('\n');
}

// Встраивает инструкции persistent режима в стабильный префикс и отключает fixed-усилия внутри истории.
function applyPersistentPayload(payload, persistent) {
  const nextReasoning = {
    ...(payload.reasoning && typeof payload.reasoning === 'object' ? payload.reasoning : {}),
    effort: 'disabled',
    summary: payload.reasoning?.summary ?? 'auto'
  };
  if (!Array.isArray(payload.input)) return { ...payload, reasoning: nextReasoning };
  const input = payload.input.map(item => (item?.type === 'configuration_update' && item.reasoning && typeof item.reasoning === 'object'
    ? { ...item, reasoning: { ...item.reasoning, effort: 'disabled' } }
    : item));
  // Вставляем сразу после ведущего developer-сообщения (или начальных объявлений инструментов), сохраняя стабильность префикса.
  let insertAt = 0;
  while (insertAt < input.length && ['additional_tools', 'tool_search_call', 'tool_search_output'].includes(input[insertAt]?.type)) {
    insertAt++;
  }
  if (insertAt < input.length && input[insertAt]?.role === 'developer' && (!input[insertAt]?.type || input[insertAt].type === 'message')) {
    insertAt++;
  }
  input.splice(insertAt, 0, { role: 'developer', content: persistentInstructions(persistent) });
  return { ...payload, input, reasoning: nextReasoning };
}

// Готовит бюджет, скорость и persistent режим после преобразований streamSimple, сохраняя штатный транспорт.
// resolveSpeed возвращает tier модели, resolvePersistent — снимок бюджета текущего вызова или null.
export function speedProvider(provider, resolveSpeed, resolvePersistent) {
  return { ...provider, streamSimple(model, context, options) {
    const tier = resolveSpeed(model.id);
    const persistent = resolvePersistent?.(model.id, options) ?? null;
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
      const prepared = persistent ? applyPersistentPayload(payload, persistent) : payload;
      return { ...prepared, service_tier: tier };
    } });
  } };
}
