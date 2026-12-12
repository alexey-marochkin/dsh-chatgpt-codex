import { resolveCatalogModel } from './catalog.js';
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
