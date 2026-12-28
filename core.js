import { resolveCatalogModel } from './catalog.js';

// В pi-ai подпись рассуждения превращается в самостоятельный элемент запроса.
// Повреждённую запись или другой тип элемента не восстанавливаем даже при совпадении модели.
function validReplayBlocks(message, blocks) {
  return Array.isArray(blocks) && Array.isArray(message.content) && blocks.length === message.content.length && blocks.every((block, i) => {
    if (!block || block.type !== message.content[i]?.type) return false;
    if (block.thinkingSignature === undefined) return true;
    if (block.type !== 'reasoning' || typeof block.thinkingSignature !== 'string') return false;
    try { return JSON.parse(block.thinkingSignature)?.type === 'reasoning'; } catch { return false; }
  });
}

// В журнале остаётся внешний chatgpt-codex. Только копия для PiAiAdapter получает его внутреннее имя.
// Старые ответы без метки аккаунта допустимы только для начальной подписки этого экземпляра.
export function replayMessages(messages, model, account, legacyAccount, onRejected) {
  const allowLegacy = account === legacyAccount && !messages.some(m => {
    const tag = m.source?.replayState?.response?.codexAccount;
    return m.role === 'assistant' && m.source?.provider === 'chatgpt-codex' && tag !== undefined && tag !== account;
  });
  return messages.map(message => {
    const source = message.source;
    // В контрольной точке DSH старые ответы процитированы от роли user. Их якоря
    // не задают границу нового поколения Billion Context. Меняем только копию для отправки.
    if (message.role === 'user' && source?.kind === 'compact-checkpoint') {
      let changed = false;
      const content = message.content.map(block => {
        if (block.type !== 'text' || !block.text.includes('\x3cbili-anchor ')) return block;
        const text = block.text.replace(/\x3cbili-anchor rid="[1-9]\d{0,14}"\x3e\x3c\/bili-anchor\x3e/g, '');
        if (text === block.text) return block;
        changed = true;
        return { ...block, text };
      });
      return changed ? { ...message, content } : message;
    }
    if (message.role !== 'assistant' || source?.replayState === undefined) return message;
    const state = source.replayState;
    const r = state?.response;
    if (source.kind === 'model' && source.provider === 'chatgpt-codex' && source.model === model &&
        r?.kind === 'pi-ai' && r.version === 2 && r.api === 'openai-codex-responses' &&
        r.provider === 'openai-codex' && r.model === model && ['stop', 'length', 'toolUse'].includes(r.stopReason) && account &&
        (r.codexAccount === undefined ? allowLegacy : account === r.codexAccount) &&
        validReplayBlocks(message, state.blocks)) {
      return { ...message, source: { ...source, provider: r.provider } };
    }
    onRejected();
    const { replayState, ...plain } = source;
    return { ...message, source: plain };
  });
}

// Сокет pi-ai привязан к sessionId и аккаунту. Менять ключ sessionId нельзя — им же определяется кэш.
// Сериализуем только основные потоки одного чата; прочие чаты и служебные операции независимы.
export function sessionConnections(reset) {
  const slots = new Map();
  // При выгрузке с активным запросом откладываем закрытие до выхода из итератора.
  function retire(sessionId) {
    const slot = slots.get(sessionId);
    if (!slot) return;
    if (slot.busy) { slot.retired = true; return; }
    slots.delete(sessionId);
    reset(sessionId);
  }
  // Отмена ожидающего запроса не затрагивает владельца активного сокета.
  async function acquire(sessionId, signal) {
    let slot;
    while ((slot = slots.get(sessionId))?.busy) {
      signal?.throwIfAborted();
      const { promise, reject } = Promise.withResolvers();
      const abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      try { await Promise.race([slot.busy, promise]); }
      finally { signal?.removeEventListener('abort', abort); }
    }
    signal?.throwIfAborted();
    const { promise, resolve } = Promise.withResolvers();
    if (!slot) { slot = {}; slots.set(sessionId, slot); }
    slot.busy = promise;
    return {
      select(route, model, account, contextWindow) {
        if (slot.retired) throw new Error('CODEX_SESSION_CLOSED');
        if (slot.model !== undefined && (slot.route !== route || slot.model !== model || slot.account !== account || slot.contextWindow !== contextWindow)) {
          reset(sessionId);
        }
        Object.assign(slot, { route, model, account, contextWindow });
      },
      release() {
        slot.busy = undefined;
        resolve();
        if (slot.retired) retire(sessionId);
      }
    };
  }
  return { acquire, retire, clear() { for (const id of slots.keys()) retire(id); } };
}

// Адаптирует отдельную запись DSH к хранилищу pi-ai; обновление проходит под блокировкой DSH.
export function credentialStore(db, key) {
  return {
    async read() { return (await db.readRecord(key))?.payload; },
    async list() { return await db.readRecord(key) ? [{ providerId: 'openai-codex', type: 'oauth' }] : []; },
    async modify(_provider, mutate) {
      const record = await db.modifyRecord(key, async current => {
        const next = await mutate(current?.payload);
        return next === undefined ? undefined : { kind: 'grant', payload: JSON.parse(JSON.stringify(next)) };
      });
      return record?.payload;
    },
    async delete() { await db.deleteRecord(key); }
  };
}

// Собирает доступные аккаунту чат-модели, автоматически синтезируя дескрипторы для новых релизов сервера.
export function selectModels(catalog, known, extendedContext) {
  if (!Array.isArray(catalog?.models)) throw new Error('INVALID_MODEL_CATALOG');
  const result = [];
  for (const entry of catalog.models) {
    const model = resolveCatalogModel(entry, known, Boolean(extendedContext?.[entry?.slug]));
    if (model && !result.some(item => item.id === model.id)) result.push(model);
  }
  return result;
}

// Выполняет библиотечный OAuth и запрещает позднюю запись после отмены пользователем.
export async function beginLogin({ login, credentials, interaction }) {
  const grant = await login(interaction, { agentName: 'ChatGPT - Codex (DSH)' });
  interaction.signal.throwIfAborted();
  if (grant?.type !== 'oauth' || !grant.access || !grant.refresh || typeof grant.accountId !== 'string' || !grant.accountId || !Number.isFinite(grant.expires)) throw new Error('INVALID_OAUTH_RESULT');
  await credentials.modify('openai-codex', () => {
    interaction.signal.throwIfAborted();
    return grant;
  });
}
