window.__ModuleLoader__.load({ id: '@devos-dsh/dsh-chatgpt-codex', factory: require => {
  const React = require('react');
  const { createPortal } = require('react-dom');
  const { Tooltip } = require('@deepseek-ai/dsh-client-ui-primitives');
  const h = React.createElement;
  const visibilityNs = 'devos.chatgpt-codex.visibility';
  const visibilityLabels = {
    ru: {
      show: 'Показывать в чате',
      hint: 'Снимите флажок, чтобы убрать модель из списка во всех чатах. Изменения сохраняются сразу. Скрытие не меняет модель по умолчанию и выбор в существующих чатах.',
      setup: 'Сначала нажмите «Применить» в карточке поставщика, затем снова откройте каталог.',
      failed: 'Не удалось сохранить видимость модели. Повторите попытку.'
    },
    en: {
      show: 'Show in chat',
      hint: 'Uncheck a model to hide it from the list in all chats. Changes are saved immediately. Hiding a model does not change the default model or the selection in existing chats.',
      setup: 'Click Apply on the provider card first, then reopen the catalog.',
      failed: 'Could not save model visibility. Try again.'
    }
  };
  // Выбирает цвет остатка для дуги и полосок; неизвестное значение не окрашивается.
  function quotaColor(percent) { return Number.isFinite(percent) && percent < 20 ? 'dsh-quota-low' : Number.isFinite(percent) && percent < 30 ? 'dsh-quota-warning' : ''; }
  const labels = {
    ru: { intro: 'Подключите подписку ChatGPT и выберите модель в чате.', login: 'Войти через ChatGPT', logout: 'Отключить', cancel: 'Отменить вход', refresh: 'Обновить модели', waiting: 'Завершите вход в браузере.', manual: 'Если браузер не вернулся в приложение, вставьте итоговый адрес перенаправления.', send: 'Продолжить', connected: 'Подключено. Доступных моделей: ', stored: 'Вход сохранён. Обновите список моделей.', signedOut: 'Подписка не подключена', failed: 'Не удалось завершить операцию. Повторите вход или обновление моделей.', port: 'Порт входа занят. Завершите другую попытку входа и повторите.', loading: 'Подключение…' },
    en: { intro: 'Connect your ChatGPT subscription, then choose a model in chat.', login: 'Sign in with ChatGPT', logout: 'Disconnect', cancel: 'Cancel sign-in', refresh: 'Refresh models', waiting: 'Complete sign-in in your browser.', manual: 'If the browser did not return to the app, paste the final redirect URL.', send: 'Continue', connected: 'Connected. Available models: ', stored: 'Signed in. Refresh the model list.', signedOut: 'Subscription not connected', failed: 'The operation failed. Try signing in or refreshing models again.', port: 'The sign-in port is busy. Finish the other sign-in attempt and retry.', loading: 'Connecting…' }
  };

  // Показывает лимиты только для выбранного поставщика, без опроса OpenAI у остальных моделей.
  function QuotaDock({ directory, send, language }) {
    const selection = React.useSyncExternalStore(callback => directory.subscribe(callback), () => directory.getSnapshot());
    return selection.current?.provider === 'chatgpt-codex' ? h(QuotaPanel, { send, language }) : null;
  }

  // Одни и те же предупреждения об оплате для меню и кнопок настроек.
  const hints = {
    fast: language => language === 'ru' ? 'Fast: ускоренная обработка с повышенным расходом квоты. Не меняет уровень рассуждения. Настройка этой модели общая для чатов.' : 'Fast: accelerated processing with increased quota usage. Does not change reasoning effort. Shared across chats for this model.',
    context: language => language === 'ru' ? '1M: расширенное контекстное окно до 1 млн токенов. Длинные диалоги быстрее расходуют лимит подписки. Настройка этой модели общая для чатов.' : '1M: extended context window up to 1M tokens. Long conversations use plan limits faster. Shared across chats for this model.',
    persistent: language => language === 'ru' ? 'Persistent (∞): длительная автономная работа с самопроверкой и продолжением до достижения цели. Быстрее расходует лимит подписки.' : 'Persistent (∞): extended autonomous reasoning with self-verification until the goal is complete. Uses plan limits faster.'
  };

  // Использует готовую иконку Lucide Zap (ISC); заливка молнии показывает состояние ускорения.
  function FastButton({ enabled, disabled, onClick, model, language }) {
    const hint = hints.fast(language);
    return h(Tooltip, { label: hint, side: 'top', delayMs: 200 }, h('button', { type: 'button', className: 'dsh-codex-fast', role: 'switch', 'aria-checked': enabled, 'aria-label': (language === 'ru' ? 'Ускорение ' : 'Acceleration ') + model, disabled, onClick, title: hint },
      h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: enabled ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z' }))));
  }

  // Переключает расширенное окно контекста (1M токенов) для поддерживающих его моделей подписки.
  function ContextButton({ enabled, disabled, onClick, model, language }) {
    const hint = hints.context(language);
    return h(Tooltip, { label: hint, side: 'top', delayMs: 200 }, h('button', { type: 'button', className: 'dsh-codex-1m' + (enabled ? ' dsh-codex-1m-on' : ''), role: 'switch', 'aria-checked': enabled, 'aria-label': (language === 'ru' ? 'Контекст 1M ' : '1M context ') + model, disabled, onClick, title: hint }, '1M'));
  }

  // Переключает автономный режим Persistent (∞); бюджет времени определяет адаптер.
  function PersistentButton({ enabled, disabled, onClick, model, language }) {
    const hint = hints.persistent(language);
    return h(Tooltip, { label: hint, side: 'top', delayMs: 200 }, h('button', { type: 'button', className: 'dsh-codex-persistent' + (enabled ? ' dsh-codex-persistent-on' : ''), role: 'switch', 'aria-checked': enabled, 'aria-label': (language === 'ru' ? 'Persistent режим ' : 'Persistent mode ') + model, disabled, onClick, title: hint }, '∞'));
  }

  // Порядок фиксированных уровней совпадает с каталогом провайдера; Persistent — отдельный режим.
  const effortLabels = {
    ru: { minimal: 'Минимальный', low: 'Низкий', medium: 'Средний', high: 'Высокий', xhigh: 'Очень высокий', max: 'Максимальный' },
    en: { minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' }
  };

  // Переключает представление в одном слоте, не теряя состояние при перезагрузке DevOS UI.
  function createFastMenu(ctx) {
    let active;
    const listeners = new Set();
    const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
    const snapshot = () => active?.Menu;
    const publish = entry => { active = entry; for (const fn of listeners) fn(); };
    ctx.inject(['devosUI'], scope => {
      const ui = scope.devosUI;
      if (ui?.version !== 1 || typeof ui.Menu !== 'function') return;
      scope.effect(() => {
        const entry = { Menu: ui.Menu };
        publish(entry);
        return () => { if (entry === active) publish(undefined); };
      });
    });
    return function FastMenu({ directory, ...props }) {
      const Menu = React.useSyncExternalStore(subscribe, snapshot);
      const state = React.useSyncExternalStore(callback => directory.subscribe(callback), () => directory.getSnapshot());
      return state.current?.provider === 'chatgpt-codex' ? h(FastMenuControl, { ...props, Menu, key: state.current.model, model: state.current.model, currentEffort: state.current.reasoningEffort }) : null;
    };
  }

  // Читает и сохраняет те же режимы, что в настройках; устаревшие ответы после смены модели игнорируются.
  function FastMenuControl({ Menu, model, currentEffort, selectModel, send, language, locked, reportFailure }) {
    const [state, setState] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const alive = React.useRef(false);
    const changing = React.useRef(false);
    const revision = React.useRef(0);
    // Запоминает предыдущий фиксированный уровень рассуждения для возврата при выключении Persistent.
    const prevEffortRef = React.useRef(undefined);
    if (currentEffort && currentEffort !== 'persistent') prevEffortRef.current = currentEffort;
    React.useEffect(() => {
      alive.current = true;
      let timer;
      const poll = async () => {
        const started = revision.current;
        try { const next = await send('status'); if (alive.current && !changing.current && started === revision.current) setState(next); }
        catch { if (alive.current && !changing.current && started === revision.current) setState(null); }
        if (alive.current) timer = setTimeout(poll, 1500);
      };
      poll();
      return () => { alive.current = false; clearTimeout(timer); };
    }, [send]);
    const row = state?.catalog?.rows.find(item => item.id === model && item.supported);
    const tier = row?.tiers.includes('priority') ? 'priority' : row?.tiers.includes('fast') ? 'fast' : null;
    const canExtend = Boolean(row?.extendedContext);
    const canPersistent = Boolean(row?.persistent || row?.efforts?.includes('persistent'));
    if (!row || !state?.hasCredential || !state.configured) return null;
    const enabled = ['priority', 'fast'].includes(state.speeds?.[model]);
    const contextEnabled = Boolean(state.extendedContext?.[model]);
    const defaultEffort = row?.efforts?.includes(state.reasoningDefaults?.[model]) ? state.reasoningDefaults[model] : undefined;
    const effort = currentEffort ?? defaultEffort;
    const persistentEnabled = canPersistent && effort === 'persistent';
    // Меняет только явно выбранную модель, не отправляя запрос генерации и не меняя рассуждение.
    async function change(action, payload, messageRu, messageEn) {
      if (locked || changing.current) return;
      changing.current = true;
      revision.current++;
      setBusy(true);
      try { const next = await send(action, payload); if (alive.current) setState(next); }
      catch { if (alive.current) reportFailure(language === 'ru' ? messageRu : messageEn); }
      finally { changing.current = false; if (alive.current) setBusy(false); }
    }
    // Уровень меняется через тот же каталог текущей сессии, что и в штатном меню DSH.
    async function selectEffort(nextEffort, failure) {
      if (locked || changing.current) return;
      changing.current = true;
      setBusy(true);
      try {
        const result = await selectModel({ provider: 'chatgpt-codex', model, ...(nextEffort ? { reasoningEffort: nextEffort } : {}) });
        if (result?.ok === false && alive.current) reportFailure(failure);
      } catch {
        if (alive.current) reportFailure(failure);
      } finally {
        changing.current = false;
        if (alive.current) setBusy(false);
      }
    }
    // При выключении Persistent восстанавливаем предыдущее значение рассуждения.
    function togglePersistent() {
      if (typeof selectModel !== 'function') {
        return change('reasoning-default', { model, tier: persistentEnabled ? 'default' : 'persistent' }, 'Не удалось изменить Persistent режим.', 'Could not change Persistent mode.');
      }
      const fallback = row.efforts?.includes('high') ? 'high' : row.efforts?.find(item => item !== 'persistent');
      const previous = defaultEffort === 'persistent' ? (prevEffortRef.current ?? fallback) : prevEffortRef.current;
      return selectEffort(persistentEnabled ? previous : 'persistent', language === 'ru' ? 'Не удалось изменить Persistent режим.' : 'Could not change Persistent mode.');
    }
    const items = [];
    if (Menu && typeof selectModel === 'function' && !persistentEnabled && Array.isArray(row.efforts)) {
      const options = Object.entries(effortLabels[language] ?? effortLabels.en)
        .filter(([value]) => row.efforts.includes(value)).map(([value, label]) => ({ value, label }));
      if (options.length > 1 && options.some(item => item.value === effort)) {
        items.push({ id: 'effort', kind: 'slider', label: language === 'ru' ? 'Уровень рассуждений' : 'Reasoning effort',
          value: effort, options, disabled: locked || busy, onChange: next => {
            if (next === effort || !options.some(item => item.value === next)) return;
            return selectEffort(next, language === 'ru' ? 'Не удалось изменить уровень рассуждений.' : 'Could not change reasoning effort.');
          } });
      }
    }
    // Провайдер определяет доступные действия и их область, библиотека отвечает только за отображение.
    function add(id, ru, en, checked, onChange) {
      items.push({ id, label: language === 'ru' ? ru : en, hint: hints[id](language), kind: 'switch', checked,
        disabled: locked || busy, onChange: next => { if (next !== checked) return onChange(next); } });
    }
    if (tier) add('fast', 'Ускорение Codex', 'Codex acceleration', enabled, next =>
      change('speed', { model, tier: next ? tier : 'default' }, 'Не удалось изменить ускорение Codex.', 'Could not change Codex acceleration.'));
    if (canExtend) add('context', 'Контекст 1M', '1M context', contextEnabled, next =>
      change('extended-context', { model, enabled: next }, 'Не удалось изменить размер контекста.', 'Could not change context window.'));
    if (canPersistent) add('persistent', 'Режим Persistent', 'Persistent mode', persistentEnabled, togglePersistent);
    if (!items.length) return null;
    if (Menu) return h(Menu, { label: 'Codex', items, locked: locked || busy, reportFailure });
    const buttons = { fast: FastButton, context: ContextButton, persistent: PersistentButton };
    const rows = items.map(item => h('div', { key: item.id, className: 'dsh-codex-fast-menu' }, h('span', null, item.label),
      h(buttons[item.id], { enabled: item.checked, disabled: item.disabled, onClick: () => item.onChange(!item.checked), model, language })));
    return rows.length > 1 ? h('div', { className: 'dsh-codex-options-group' }, ...rows) : (rows[0] ?? null);
  }

  // Нативная подсказка открывается над таблицей и закрывается по Escape или клику снаружи.
  function ExperimentalHint({ model, language }) {
    const id = 'dsh-codex-hint-' + React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const label = language === 'ru' ? 'Экспериментальная поддержка модели' : 'Experimental model support';
    return h('span', null,
      h('button', { type: 'button', className: 'dsh-experimental-mark', style: { anchorName: '--' + id }, 'aria-label': label + ' ' + model, 'aria-describedby': id, popovertarget: id }, '⚠︎'),
      h('span', { id, popover: 'auto', role: 'tooltip', className: 'dsh-experimental-popup', style: { positionAnchor: '--' + id } }, label));
  }

  // Открывает модальное окно поверх настроек; браузер удерживает фокус и возвращает его при закрытии.
  function SettingsDialog({ open, title, language, onClose, children }) {
    const dialog = React.useRef(null);
    React.useEffect(() => {
      const element = dialog.current;
      if (open && !element?.open) element?.showModal();
      if (!open && element?.open) element.close();
      return () => { if (element?.open) element.close(); };
    }, [open]);
    return h('dialog', { ref: dialog, className: 'dsh-reset-dialog dsh-codex-settings-dialog', 'aria-label': title, onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation(); }, onCancel: event => { event.preventDefault(); event.stopPropagation(); onClose(); } },
      h('header', null, h('h2', null, title), h('button', { type: 'button', className: 'dsh-reset-close', 'aria-label': language === 'ru' ? 'Закрыть' : 'Close', onClick: onClose }, '×')),
      children);
  }

  // Показывает отдельный список сбросов; первое нажатие лишь запрашивает подтверждение в выбранной строке.
  function ResetDialog({ send, language, onClose, onChanged }) {
    const ru = language === 'ru';
    const text = (r, e) => ru ? r : e;
    const [details, setDetails] = React.useState(null);
    const [tab, setTab] = React.useState('available');
    const [confirmId, setConfirmId] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState(null);
    const [history, setHistory] = React.useState(null);
    const [historyError, setHistoryError] = React.useState(false);
    const dialog = React.useRef(null);
    const alive = React.useRef(true);
    const inFlight = React.useRef(false);
    const date = value => new Date(value).toLocaleString(ru ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });

    // Обновляет список только чтением; открытие окна и переключение вкладок ничего не расходуют.
    async function load() {
      try {
        const result = await send('quota-resets');
        if (alive.current) setDetails(result);
      } catch {
        if (alive.current) setNotice({ error: true, message: text('Не удалось загрузить список сбросов.', 'Could not load limit resets.') });
      }
    }
    // История запрашивается отдельно: недоступность журнала не превращается в пустой список событий.
    async function loadHistory() {
      setHistoryError(false);
      try {
        const result = await send('quota-reset-history');
        if (alive.current) setHistory(result);
      } catch { if (alive.current) setHistoryError(true); }
    }
    // Переключает вкладку и загружает журнал при первом открытии или после использования сброса.
    async function selectTab(value) {
      setTab(value);
      setConfirmId(null);
      if (value === 'history' && !history) await loadHistory();
    }
    React.useEffect(() => {
      alive.current = true;
      dialog.current?.showModal();
      load();
      return () => { alive.current = false; dialog.current?.close(); };
    }, [send]);

    // Отправляет расходование только после второго нажатия; блокирует двойной клик и обновляет данные.
    async function consume(creditId) {
      if (inFlight.current || confirmId !== creditId) return;
      inFlight.current = true;
      setBusy(true);
      setNotice(null);
      try {
        const result = await send('quota-reset-use', { creditId, confirmed: true });
        const messages = {
          reset: text('Лимиты сброшены.', 'Limits reset.'),
          nothing_to_reset: text('Нет лимитов, которые нужно сбросить.', 'There are no limits to reset.'),
          no_credit: text('Этот сброс больше недоступен.', 'This reset is no longer available.'),
          already_redeemed: text('Этот сброс уже использован.', 'This reset has already been used.')
        };
        if (alive.current) setNotice({ message: messages[result.code] ?? text('Обновите список, чтобы проверить результат.', 'Refresh the list to check the result.') });
      } catch {
        if (alive.current) setNotice({ error: true, message: text('Не удалось подтвердить результат. Проверьте обновлённый список перед повторной попыткой.', 'Could not confirm the result. Check the refreshed list before retrying.') });
      } finally {
        await load();
        await onChanged();
        inFlight.current = false;
        if (alive.current) { setBusy(false); setConfirmId(null); setHistory(null); }
      }
    }
    const rows = tab === 'history' ? history?.events ?? [] : details?.credits.filter(item => item.status === 'available') ?? [];
    const loaded = tab === 'history' ? history : details;
    return h('dialog', { ref: dialog, className: 'dsh-reset-dialog', 'aria-labelledby': 'dsh-reset-title', onCancel: event => { event.preventDefault(); if (!inFlight.current) onClose(); } },
      h('header', null, h('h2', { id: 'dsh-reset-title' }, text('Сброс лимита использования', 'Usage limit reset')),
        h('button', { type: 'button', className: 'dsh-reset-close', 'aria-label': text('Закрыть', 'Close'), autoFocus: true, disabled: busy, onClick: onClose }, '×')),
      h('p', { className: 'dsh-reset-description' }, text('Воспользуйтесь сбросом, чтобы восстановить 5-часовой лимит, недельный лимит или оба сразу.', 'Use a reset to restore your 5-hour limit, weekly limit, or both.')),
      h('div', { className: 'dsh-reset-card' },
        h('div', { role: 'tablist', 'aria-label': text('Сбросы лимита использования', 'Usage limit resets'), className: 'dsh-reset-tabs' },
          ...['available', 'history'].map(value => h('button', { key: value, id: `dsh-reset-tab-${value}`, type: 'button', role: 'tab', 'aria-selected': tab === value, 'aria-controls': 'dsh-reset-list', tabIndex: tab === value ? 0 : -1, disabled: busy,
            onClick: () => selectTab(value),
            onKeyDown: event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const next = event.key === 'Home' ? 'available' : event.key === 'End' ? 'history' : tab === 'available' ? 'history' : 'available'; selectTab(next); dialog.current?.querySelector(`#dsh-reset-tab-${next}`)?.focus(); } }
          }, value === 'available' ? text('Доступно ', 'Available ') + (details?.available ?? '—') : text('История', 'History'))),
          tab === 'history' && history && h('span', { className: 'dsh-reset-period' }, text('Последние ', 'Last ') + Math.round((history.asOf - history.windowStart) / 86400000) + text(' дней', ' days'))),
        h('div', { role: 'tabpanel', id: 'dsh-reset-list', 'aria-labelledby': `dsh-reset-tab-${tab}`, tabIndex: 0 },
          tab === 'history' && historyError ? h('div', null, h('p', { role: 'alert' }, text('Не удалось загрузить историю сбросов.', 'Could not load reset history.')), h('button', { type: 'button', onClick: loadHistory }, text('Повторить', 'Retry'))) :
          !loaded ? h('p', { role: 'status' }, notice?.error ? text('Список недоступен.', 'List unavailable.') : text('Загрузка…', 'Loading…')) : !rows.length ? h('p', null, tab === 'available' ? text('Доступных сбросов нет.', 'No resets available.') : text('За этот период событий нет.', 'No events in this period.')) :
            h('table', { className: 'dsh-reset-table', 'aria-label': tab === 'available' ? text('Доступные сбросы', 'Available resets') : text('История сбросов', 'Reset history') }, h('tbody', null,
              ...rows.map(item => h('tr', { key: item.id },
                tab === 'history' ? h('td', null, h('strong', null, item.kind === 'granted' ? text('Получен сброс лимита', 'Limit reset received') : item.kind === 'used' ? text('Сброс использован', 'Reset used') : item.kind === 'expired' ? text('Срок действия сброса истёк', 'Reset expired') : text('Изменение сброса лимита', 'Limit reset updated'))) :
                h('td', null, h('strong', null, item.type === 'codex_rate_limits' ? text('Полный сброс', 'Full reset') : item.title ?? text('Сброс лимита', 'Limit reset')),
                  h('small', null, item.expiresAt === null ? text('Без срока действия', 'No expiration') : text('Срок действия истекает ', 'Expires ') + date(item.expiresAt)),
                  confirmId === item.id && h('small', { className: 'dsh-reset-confirm-note', role: 'status' }, text('Будет использован один сброс.', 'One reset will be used.'))),
                h('td', { className: 'dsh-reset-action' }, tab === 'available' ? h('div', null,
                  confirmId === item.id && h('button', { type: 'button', disabled: busy, onClick: () => setConfirmId(null) }, text('Отмена', 'Cancel')),
                  h('button', { type: 'button', className: confirmId === item.id ? 'dsh-reset-confirm' : '', disabled: busy || item.type !== 'codex_rate_limits' || (item.expiresAt !== null && item.expiresAt <= Date.now()),
                    onClick: () => confirmId === item.id ? consume(item.id) : setConfirmId(item.id)
                  }, busy && confirmId === item.id ? text('Применение…', 'Applying…') : confirmId === item.id ? text('Подтвердить', 'Confirm') : text('Использовать сброс', 'Use reset')))
                  : h('div', { className: 'dsh-reset-event-date' }, h('span', null, new Date(item.occurredAt).toLocaleDateString(ru ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short' })), h('small', null, new Date(item.occurredAt).toLocaleTimeString(ru ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })))))))))),
      notice && h('p', { role: notice.error ? 'alert' : 'status', className: 'dsh-reset-notice' }, notice.message),
      notice?.error && h('button', { type: 'button', disabled: busy, onClick: () => { setNotice(null); load(); } }, text('Обновить список', 'Refresh list')));
  }

  // Показывает недельный остаток и подробности серверных окон; отсутствие данных не означает полный лимит.
  function QuotaPanel({ send, language, settings = false, modelPending = false }) {
    const ru = language === 'ru';
    const text = (r, e) => ru ? r : e;
    const [state, setState] = React.useState({ status: 'loading' });
    const [open, setOpen] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [position, setPosition] = React.useState({ bottom: 45, right: 16 });
    const [resetsOpen, setResetsOpen] = React.useState(false);
    const [warnings, setWarnings] = React.useState([]);
    const root = React.useRef(null);
    const panel = React.useRef(null);
    const alive = React.useRef(true);
    const generation = React.useRef(0);
    React.useEffect(() => { if (modelPending || state.status === 'signed-out') setResetsOpen(false); }, [modelPending, state.status]);

    // Применяет только ответ последней операции, исключая перезапись состояния запоздалым опросом.
    async function update(action, body) {
      const revision = ++generation.current;
      try {
        const result = await send(action, body);
        if (alive.current && revision === generation.current) {
          setState(result);
          if (result.status !== 'connected') setWarnings([]);
          if (!settings && !modelPending && result.status === 'connected') {
            try {
              const notice = await send('quota-reset-warnings');
              if (alive.current && revision === generation.current && notice.warnings?.length) {
                setWarnings(previous => [...previous.filter(item => item.expiresAt > Date.now()), ...notice.warnings]);
              }
            } catch { /* Ошибка проверки сбросов не изменяет успешно полученные лимиты. */ }
          }
        }
      } catch {
        if (alive.current && revision === generation.current) setState(previous => ({ ...previous, status: 'error', error: 'QUOTA_FAILED' }));
      }
    }

    React.useEffect(() => {
      alive.current = true;
      let timer;
      const poll = async () => {
        if (!document.hidden && !busy) await update('quota');
        if (alive.current) timer = setTimeout(poll, settings ? 1500 : 60000);
      };
      poll();
      const visible = () => { if (!document.hidden && !busy) update('quota'); };
      document.addEventListener('visibilitychange', visible);
      return () => { alive.current = false; generation.current++; clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
    }, [send, busy, settings, modelPending]);

    React.useLayoutEffect(() => {
      if (!open) return;
      const place = () => {
        const rect = root.current?.getBoundingClientRect();
        if (!rect) return;
        const right = Math.max(12, Math.min(window.innerWidth - 352, window.innerWidth - rect.right));
        const spaceAbove = rect.top - 20;
        const spaceBelow = window.innerHeight - rect.bottom - 20;
        if (spaceBelow > spaceAbove) {
          setPosition({ top: Math.max(12, rect.bottom + 8), right, maxHeight: Math.max(180, Math.min(Math.round(window.innerHeight * 0.7), spaceBelow)) });
        } else {
          setPosition({ bottom: Math.max(12, window.innerHeight - rect.top + 8), right, maxHeight: Math.max(180, Math.min(Math.round(window.innerHeight * 0.7), spaceAbove)) });
        }
      };
      place();
      panel.current?.querySelector('button')?.focus();
      const dismiss = event => {
        if (event.type === 'keydown' && event.key === 'Escape') { setOpen(false); root.current?.querySelector('button')?.focus(); }
        if (event.type === 'pointerdown' && !panel.current?.contains(event.target) && !root.current?.contains(event.target)) setOpen(false);
      };
      window.addEventListener('resize', place);
      document.addEventListener('keydown', dismiss);
      document.addEventListener('pointerdown', dismiss);
      return () => { window.removeEventListener('resize', place); document.removeEventListener('keydown', dismiss); document.removeEventListener('pointerdown', dismiss); };
    }, [open]);

    // Обновляет лимиты по явному действию в настройках.
    async function act(action) {
      setBusy(true);
      await update(action);
      if (alive.current) setBusy(false);
    }
    const data = state.data;
    const weekly = data?.weekly;
    const stale = state.status === 'error' || (state.fetchedAt && Date.now() - state.fetchedAt > 120000) || (weekly?.resetsAt && weekly.resetsAt * 1000 <= Date.now());
    const percent = weekly && !stale ? weekly.remainingPercent : null;
    const formatPercent = number => new Intl.NumberFormat(ru ? 'ru' : 'en', { maximumFractionDigits: 1 }).format(number) + '%';
    const date = seconds => seconds ? new Date(seconds * 1000).toLocaleString(ru ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }) : text('не указано', 'not provided');
    const period = seconds => seconds === 604800 ? text('Неделя', 'Weekly') : seconds % 86400 === 0 ? `${seconds / 86400} ${text('дн.', 'days')}` : seconds % 3600 === 0 ? `${seconds / 3600} ${text('ч', 'hours')}` : `${Math.round(seconds / 60)} ${text('мин', 'min')}`;
    const remaining = percent === null ? '—' : formatPercent(percent);
    const caption = text('Неделя: ', 'Weekly: ') + remaining;
    if (settings) return h('section', { className: 'dsh-quota-settings', 'aria-label': text('Лимиты подписки', 'Plan limits') },
      h('div', { className: 'dsh-quota-heading' },
        h('strong', null, text('Лимиты подписки', 'Plan limits'))),
      h('div', { className: 'dsh-quota-status' },
        h('span', { role: 'status' }, modelPending ? text('Завершите вход в браузере.', 'Complete sign-in in your browser.') : state.status === 'connected' ? caption : state.status === 'loading' || state.status === 'stored' ? text('Загрузка…', 'Loading…') : state.status === 'signed-out' ? text('Войдите в ChatGPT.', 'Sign in to ChatGPT.') : text('Не удалось обновить лимиты. Повторите попытку.', 'Could not refresh limits. Try again.')),
        h(Tooltip, { label: text('Обновить лимиты', 'Refresh limits'), side: 'top', delayMs: 200, portal: true },
          h('button', { type: 'button', className: 'dsh-quota-refresh', 'aria-label': text('Обновить лимиты', 'Refresh limits'), 'aria-busy': busy, disabled: busy || modelPending || state.status === 'signed-out', onClick: () => act('quota-refresh') },
            // Готовая иконка Lucide RefreshCw; лицензия включена в LICENSE-LUCIDE.
            h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
              h('path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }),
              h('path', { d: 'M21 3v5h-5' }),
              h('path', { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }),
              h('path', { d: 'M8 16H3v5' }))))),
      h('div', { className: 'dsh-reset-summary' },
        h('span', null, text('Доступно сбросов: ', 'Available resets: ') + (stale ? '—' : data?.resetsAvailable ?? '—')),
        h('button', { type: 'button', disabled: modelPending || state.status === 'signed-out' || state.status === 'loading', 'aria-haspopup': 'dialog', onClick: () => setResetsOpen(true) }, text('Посмотреть', 'View'))),
      h('a', { href: 'https://chatgpt.com/settings/usage', target: '_blank', rel: 'noopener noreferrer' }, text('Управление подпиской и лимитами', 'Manage plan and limits')),
      resetsOpen && h(ResetDialog, { send, language, onClose: () => setResetsOpen(false), onChanged: () => update('quota-refresh') }));
    return h('span', { ref: root, className: 'dsh-quota-anchor' },
      h(Tooltip, { label: text('Остаток недельного лимита ChatGPT', 'ChatGPT weekly limit remaining'), side: 'top', delayMs: 200, disabled: open, portal: true },
      h('button', { type: 'button', className: 'dsh-quota-pill', 'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-label': text('Остаток недельного лимита ChatGPT', 'ChatGPT weekly limit remaining'), onClick: () => { setOpen(!open); if (!open) update('quota'); } },
        h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true },
          h('circle', { cx: 8, cy: 8, r: 6, fill: 'none', stroke: 'currentColor', strokeWidth: 2, opacity: 0.25 }),
          percent !== null && h('circle', { className: 'dsh-quota-remaining' + (quotaColor(percent) ? ' ' + quotaColor(percent) : ''), cx: 8, cy: 8, r: 6, fill: 'none', stroke: 'currentColor', strokeWidth: 2, pathLength: 100, strokeDasharray: `${percent} 100`, transform: 'rotate(-90 8 8)' })),
        h('span', { className: 'dsh-quota-full' }, caption),
        h('span', { className: 'dsh-quota-short' }, text('Н: ', 'W: ') + remaining))),
      warnings.some(item => item.expiresAt > Date.now()) && h('span', { className: 'dsh-reset-warning', role: 'status' },
        ...warnings.filter(item => item.expiresAt > Date.now()).map(item => h('span', { key: item.id }, text('Срок действия сброса истекает ', 'A reset expires ') + date(item.expiresAt / 1000))),
        h('button', { type: 'button', onClick: () => setResetsOpen(true) }, text('Посмотреть сбросы', 'View resets')),
        h('button', { type: 'button', 'aria-label': text('Закрыть предупреждение', 'Dismiss warning'), onClick: () => setWarnings([]) }, '×')),
      resetsOpen && createPortal(h(ResetDialog, { send, language, onClose: () => setResetsOpen(false), onChanged: () => { setWarnings([]); return update('quota-refresh'); } }), document.body),
      open && createPortal(h('section', { ref: panel, className: 'dsh-quota-panel', role: 'dialog', 'aria-label': text('Лимиты ChatGPT', 'ChatGPT limits'), style: position },
        h('header', null, h('strong', null, 'ChatGPT', data?.plan ? ` · ${data.plan}` : ''), h('button', { type: 'button', 'aria-label': text('Закрыть', 'Close'), onClick: () => { setOpen(false); root.current?.querySelector('button')?.focus(); } }, '×')),
        h('p', { className: 'dsh-quota-note' }, text('Остаток лимитов Codex в подписке ChatGPT.', 'Remaining Codex limits in your ChatGPT plan.')),
        state.status === 'loading' && h('p', { role: 'status' }, text('Загрузка…', 'Loading…')),
        state.error && h('p', { role: 'alert' }, text('Не удалось обновить данные. Проверьте подключение в настройках ChatGPT - Codex.', 'Could not update limits. Check the ChatGPT - Codex connection in settings.')),
        stale && data && h('p', { role: 'status' }, text('Ниже последние полученные данные; они могли измениться.', 'Last known values below; these may have changed.')),
        data && h('div', null,
          ...data.windows.map(item => h('div', { key: item.id, className: 'dsh-quota-window' },
            h('div', null, h('span', null, `${item.name} · ${period(item.seconds)}`), h('strong', null, text('Осталось ', 'Remaining ') + formatPercent(item.remainingPercent))),
            h('progress', { className: quotaColor(stale || (item.resetsAt && item.resetsAt * 1000 <= Date.now()) ? null : item.remainingPercent), value: item.remainingPercent, max: 100, 'aria-label': `${item.name} ${period(item.seconds)}` }),
            h('small', null, text('Обновление: ', 'Resets: ') + date(item.resetsAt)))),
          !weekly && h('p', null, text('Недельный лимит сервер не передал.', 'The server did not provide a weekly limit.')),
          data.individual && h('p', null, text('Личный лимит: осталось ', 'Individual limit: remaining ') + formatPercent(data.individual.remainingPercent) + ' · ' + date(data.individual.resetsAt)),
          (data.allowed === false || data.spendControlReached) && h('p', { role: 'status' }, text('Достигнуто ограничение использования.', 'A usage limit has been reached.')),
          data.credits && h('p', null, text('Кредиты: ', 'Credits: ') + (data.credits.unlimited ? text('без ограничений', 'unlimited') : data.credits.balance ?? text('не указано', 'not provided'))),
          data.resetsAvailable !== null && h('p', null, text('Доступно сбросов лимита: ', 'Available limit resets: ') + data.resetsAvailable)),
        !data && h('p', null, text('Подключение лимитов: Настройки → Модели → ChatGPT - Codex → Редактировать.', 'Connect limits in Settings → Models → ChatGPT - Codex → Edit.')),
        data && h('footer', { className: 'dsh-quota-fetched' }, text('Получено: ', 'Fetched: ') + date(state.fetchedAt / 1000) + (state.account ? text(' · Аккаунт …', ' · Account …') + state.account : ''))
      ), document.body)
    );
  }

  // Показывает состояние подписки и действия; секреты никогда не запрашиваются у Host.
  function Panel({ send, language, t: text = key => (visibilityLabels[language] ?? visibilityLabels.en)[key] }) {
    const t = labels[language] ?? labels.en;
    const [state, setState] = React.useState({ status: 'loading' });
    const [busy, setBusy] = React.useState(false);
    const [value, setValue] = React.useState('');
    const root = React.useRef(null);
    const [badgeTarget, setBadgeTarget] = React.useState(null);
    const [footerTarget, setFooterTarget] = React.useState(null);
    const [actionError, setActionError] = React.useState(null);
    const browserRequested = React.useRef(false);
    const [catalogOpen, setCatalogOpen] = React.useState(false);
    const [manualOpen, setManualOpen] = React.useState(false);
    React.useLayoutEffect(() => {
      setBadgeTarget(root.current?.closest('li.jrmgQW_rowCard')?.querySelector('.jrmgQW_rowIdentity') ?? null);
      setFooterTarget(root.current?.closest('.jrmgQW_addPanel, .jrmgQW_rowCard')?.querySelector(':scope > .jrmgQW_editor .jrmgQW_editorActions') ?? null);
    });
    // Поздний ответ опроса не должен возвращать флажки к состоянию до сохранения.
    React.useEffect(() => {
      if (busy) return;
      const controller = new AbortController();
      const { signal } = controller;
      let timer;
      const poll = async () => {
        try { const next = await send('status', undefined, signal); if (!signal.aborted) setState(next); }
        catch { if (!signal.aborted) setState({ status: 'error' }); }
        if (!signal.aborted) timer = setTimeout(poll, 1500);
      };
      poll();
      return () => { controller.abort(); clearTimeout(timer); };
    }, [send, busy]);

    // Открывает системный браузер один раз после получения OAuth-адреса, только по нажатию входа здесь.
    React.useEffect(() => {
      if (state.status !== 'signing-in' || !state.url || !browserRequested.current) return;
      browserRequested.current = false;
      window.open(state.url, '_blank', 'noopener,noreferrer');
    }, [state.status, state.url]);

    // Отправляет явное действие пользователя и очищает введённый callback после передачи.
    async function act(action, payload) {
      setBusy(true);
      setActionError(null);
      if (action === 'login') browserRequested.current = true;
      if (action === 'cancel') browserRequested.current = false;
      try {
        const next = await send(action, action === 'answer' ? { value } : payload);
        setState(next);
        if (action === 'answer') setValue('');
        if (action === 'apply') footerTarget?.querySelector('.jrmgQW_secondaryButton')?.click();
      } catch (error) {
        browserRequested.current = false;
        setActionError(action === 'model-visibility' ? { visibilityModel: payload.model } : error.result ?? { error: 'REQUEST_FAILED' });
      }
      finally { setBusy(false); }
    }
    const pending = state.status === 'signing-in';
    const hasCredential = state.hasCredential ?? ['connected', 'stored'].includes(state.status);
    const button = (action, text, disabled = false) => h('button', { type: 'button', disabled: busy || disabled, onClick: () => act(action), style: { padding: '7px 12px', border: '1px solid var(--dsw-alias-border-l3, #777)', borderRadius: 6, background: action === 'apply' ? 'var(--dsw-alias-button-primary-fill)' : 'transparent', color: action === 'apply' ? 'var(--dsw-alias-label-primary-foreground)' : 'inherit', cursor: 'pointer' } }, text);
    const applyButton = button('apply', language === 'ru' ? 'Применить' : 'Apply', !['connected', 'stored'].includes(state.status));
    const message = state.status === 'connected' ? t.connected + state.modelCount : state.status === 'stored' ? t.stored : pending ? t.waiting : state.status === 'signed-out' ? t.signedOut : state.status === 'loading' ? t.loading : state.error === 'PORT_BUSY' ? t.port : t.failed;
    const signedIn = state.status === 'connected';
    const badgeText = signedIn ? (language === 'ru' ? 'Вошёл в систему' : 'Signed in') : state.status === 'stored' || state.status === 'loading' ? t.loading : t.signedOut;
    const badge = h('span', { role: 'status', style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: signedIn ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-tertiary)' } },
      h('span', { 'aria-hidden': true, style: { width: 8, height: 8, borderRadius: '50%', background: signedIn ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' } }), badgeText);
    return h('section', { ref: root, className: 'dsh-chatgpt-codex', 'aria-label': 'ChatGPT - Codex' },
      badgeTarget && createPortal(badge, badgeTarget),
      state.compatibility && compatibilityBadge(state.compatibility, language),
      h('p', null, t.intro),
      h('p', { role: 'status', 'aria-live': 'polite' }, message),
      actionError && h('p', { role: 'alert' }, actionError.visibilityModel ? `${actionError.visibilityModel}: ${text('failed')}` : actionError.error === 'SAVE_FAILED' ? (language === 'ru' ? 'Вход сохранён, но не удалось применить настройки: ' : 'Signed in, but settings could not be saved: ') + (actionError.detail ?? 'SAVE_FAILED') : t.failed),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, pending ? button('cancel', t.cancel) : hasCredential ? button('logout', t.logout) : button('login', t.login, state.status === 'loading'), !pending && hasCredential && button('refresh', t.refresh)),
      hasCredential && state.catalog && h('button', { type: 'button', style: { margin: '12px 0' }, 'aria-haspopup': 'dialog', onClick: () => setCatalogOpen(true) }, language === 'ru' ? 'Каталог и режимы моделей' : 'Model catalog and modes'),
      hasCredential && state.catalog && h(SettingsDialog, { open: catalogOpen, title: language === 'ru' ? 'Каталог и режимы моделей' : 'Model catalog and modes', language, onClose: () => setCatalogOpen(false) },
        button('refresh', t.refresh, pending),
        actionError && !actionError.visibilityModel && h('p', { role: 'alert' }, t.failed),
        h('p', null, (language === 'ru' ? 'Источник: ' : 'Source: ') + ({ network: language === 'ru' ? 'сервер' : 'server', cache: language === 'ru' ? 'кэш' : 'cache', expired: language === 'ru' ? 'кэш истёк' : 'expired cache', none: '—' }[state.catalog.source] ?? '—') + (state.catalog.fetchedAt ? ' · ' + new Date(state.catalog.fetchedAt).toLocaleString(language) : '')),
        state.catalog.error && h('p', { role: 'status' }, (language === 'ru' ? 'Ошибка обновления: ' : 'Refresh error: ') + state.catalog.error),
        h('p', null, language === 'ru' ? 'Уровень рассуждения по умолчанию применяется, когда в чате выбран вариант «По умолчанию». Явный выбор в чате важнее. Молния — отдельное ускорение, 1M — расширенное окно контекста до 1 млн токенов, ∞ — автономный Persistent режим (все режимы могут быстрее расходовать квоту).' : 'The default reasoning level applies when the chat uses Default. Explicit chat choices take precedence. Lightning toggles acceleration, 1M enables the 1M-token context window, and ∞ toggles autonomous Persistent mode (all may use quota faster).'),
        h('p', null, text(state.configured ? 'hint' : 'setup')),
        h('table', { style: { width: '100%', textAlign: 'left' }, 'aria-busy': busy },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, text('show')), h('th', { scope: 'col' }, language === 'ru' ? 'Рассуждение по умолчанию / режимы' : 'Default reasoning / modes'))),
          h('tbody', null, state.catalog.rows.map(row => h('tr', { key: row.id },
            h('td', { style: { overflowWrap: 'anywhere' } },
              row.supported ? h('label', { className: 'dsh-codex-visibility' },
                h('input', { type: 'checkbox', 'aria-label': `${text('show')}: ${row.id}`,
                  checked: state.modelVisibility?.[row.id] !== false, disabled: pending || !state.configured,
                  'aria-disabled': busy || pending || !state.configured,
                  onChange: event => !busy && act('model-visibility', { model: row.id, enabled: event.target.checked }) }), row.id) : row.id,
              row.experimental && h(ExperimentalHint, { model: row.id, language }),
              actionError?.visibilityModel === row.id && h('div', { role: 'alert' }, text('failed'))),
            h('td', null, row.supported ? h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 } },
              h('select', { 'aria-label': (language === 'ru' ? 'Рассуждение по умолчанию ' : 'Default reasoning ') + row.id, disabled: busy || pending || !state.configured, value: row.efforts?.includes(state.reasoningDefaults?.[row.id]) ? state.reasoningDefaults[row.id] : 'default', onChange: event => act('reasoning-default', { model: row.id, tier: event.target.value }) },
                h('option', { value: 'default' }, language === 'ru' ? 'По умолчанию' : 'Default'),
                (row.efforts ?? []).map(level => h('option', { key: level, value: level }, language === 'ru' ? ({ minimal: 'Минимальное', low: 'Низкое', medium: 'Среднее', high: 'Высокое', xhigh: 'Очень высокое', max: 'Максимальное', persistent: 'Persistent ∞' }[level] ?? level) : (level === 'persistent' ? 'Persistent ∞' : level)))),
              row.tiers.some(tier => tier === 'priority' || tier === 'fast') && h(FastButton, { enabled: ['priority', 'fast'].includes(state.speeds?.[row.id]), model: row.id, language, disabled: busy || pending || !state.configured, onClick: () => act('speed', { model: row.id, tier: ['priority', 'fast'].includes(state.speeds?.[row.id]) ? 'default' : row.tiers.includes('priority') ? 'priority' : 'fast' }) }),
              row.extendedContext && h(ContextButton, { enabled: Boolean(state.extendedContext?.[row.id]), model: row.id, language, disabled: busy || pending || !state.configured, onClick: () => act('extended-context', { model: row.id, enabled: !state.extendedContext?.[row.id] }) }),
              (row.persistent || row.efforts?.includes('persistent')) && h(PersistentButton, { enabled: state.reasoningDefaults?.[row.id] === 'persistent', model: row.id, language, disabled: busy || pending || !state.configured, onClick: () => act('reasoning-default', { model: row.id, tier: state.reasoningDefaults?.[row.id] === 'persistent' ? 'default' : 'persistent' }) }))

              : (language === 'ru' ? 'Нужна поддержка в адаптере DSH/pi-ai' : 'Requires DSH/pi-ai adapter support'))))))),
      footerTarget ? createPortal(applyButton, footerTarget) : applyButton,
      pending && h('button', { type: 'button', 'aria-haspopup': 'dialog', onClick: () => setManualOpen(true) }, t.manual),
      pending && h(SettingsDialog, { open: manualOpen, title: t.manual, language, onClose: () => setManualOpen(false) }, h('input', { type: 'password', 'aria-label': t.manual, autoComplete: 'off', value, onChange: event => setValue(event.target.value), style: { width: '100%', margin: '8px 0' } }), button('answer', t.send)),
      h(QuotaPanel, { send, language, settings: true, modelPending: pending })
    );
  }

  // Встраивает коннектор в штатную страницу моделей, используя транспорт Electron или Web.
  function apply(ctx) {
    for (const [locale, dict] of Object.entries(visibilityLabels)) {
      ctx.effect(() => ctx.locale.register(visibilityNs, locale, dict));
    }
    // В DSH rc.3 слот дополняет универсальный редактор; убираем его заглушку только у нашей карточки.
    ctx.effect(() => {
      const style = document.createElement('style');
      style.textContent = `
        .jrmgQW_addPanel:has(.dsh-chatgpt-codex) > .jrmgQW_editor { order: 2; }
        :is(.jrmgQW_addPanel, .jrmgQW_rowCard):has(.dsh-chatgpt-codex) > .jrmgQW_editor > :not(.jrmgQW_editorActions),
        :is(.jrmgQW_addPanel, .jrmgQW_rowCard):has(.dsh-chatgpt-codex) > .jrmgQW_editor .jrmgQW_primaryButton { display: none; }
        .jrmgQW_rowCard:has(.dsh-chatgpt-codex):not(:has(> .jrmgQW_editor)) .dsh-chatgpt-codex { display: none; }
        .dsh-chatgpt-codex { color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 22px; }
        .dsh-chatgpt-codex p { margin: 0 0 12px; }
        .dsh-quota-anchor { display: inline-flex; align-items: center; gap: 6px; }
        .dsh-quota-pill { display: inline-flex; align-items: center; gap: 6px; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-tertiary, #aaa); padding: 2px 6px; font-family: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); white-space: nowrap; cursor: pointer; }
        .dsh-quota-pill > svg { display: block; flex: 0 0 16px; width: 16px; min-width: 16px; height: 16px; }
        .dsh-quota-pill .dsh-quota-short { display: none; }
        @media (max-width: 560px) {
          [data-composer-dock]:has(.dsh-quota-anchor), [data-dsh-mobile-center] [data-composer-dock]:has([data-composer-stats]):has(.dsh-quota-anchor) { align-items: center; column-gap: 4px !important; }
          [data-dsh-mobile-center] [data-composer-dock]:has(.dsh-quota-anchor):has([data-composer-stats]) [data-slot="conversation.composer.dock"] > :is(.dsh-quota-anchor,.devos-guardian) { flex: 0 0 auto !important; align-self: center; }
          .dsh-quota-anchor { flex: none; align-items: center; }
          .dsh-quota-pill { gap: 3px; padding: 1px 2px; line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px)); font-variant-numeric: tabular-nums; }
          .dsh-quota-pill .dsh-quota-full { display: none; }
          .dsh-quota-pill .dsh-quota-short { display: inline; }
        }
        .dsh-quota-pill:hover { color: var(--dsw-alias-label-primary, #eee); background: var(--dsw-alias-interactive-bg-hover); }
        .dsh-quota-remaining.dsh-quota-low { color: var(--dsw-alias-state-error-primary, #dc2626); }
        .dsh-quota-remaining.dsh-quota-warning { color: var(--dsw-alias-state-warning-primary, #b58b00); }
        .dsh-reset-warning { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; max-width: 100%; padding: 4px 8px; font-size: 12px; color: var(--dsw-alias-label-primary); border: 1px solid var(--dsw-alias-border-standard, #888); border-radius: 6px; }
        .dsh-reset-warning button { color: inherit; background: transparent; border: 0; text-decoration: underline; cursor: pointer; }
        .dsh-reset-warning button:focus-visible { outline: 2px solid var(--dsw-alias-label-link, #a99aff); outline-offset: 2px; }
        .dsh-quota-panel { position: fixed; z-index: 1000; box-sizing: border-box; width: 340px; max-width: calc(100vw - 24px); max-height: 70vh; overflow: auto; padding: 18px; border: 1px solid var(--dsw-alias-border-l3, #555); border-radius: 14px; background: var(--dsw-specific-menu, #29292c); color: var(--dsw-alias-label-primary, #eee); backdrop-filter: var(--dsw-menu-backdrop-filter); box-shadow: var(--dsw-elevation-prominent); font-size: 13px; line-height: 1.5; }
        .dsh-quota-panel header, .dsh-quota-window > div { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
        .dsh-quota-panel header strong { font-size: 16px; }
        .dsh-quota-panel p { margin: 10px 0; }
        .dsh-quota-panel button { border: 1px solid var(--dsw-alias-border-l3, #555); border-radius: 6px; background: transparent; color: inherit; padding: 5px 9px; font: inherit; cursor: pointer; }
        .dsh-quota-panel button:disabled { opacity: .5; cursor: wait; }
        .dsh-quota-panel a { color: var(--dsw-alias-label-link, #a99aff); }
        .dsh-quota-panel button:focus-visible, .dsh-quota-pill:focus-visible { outline: 2px solid var(--dsw-alias-label-link, #a99aff); outline-offset: 2px; }
        .dsh-quota-window { margin: 14px 0; }
        .dsh-quota-window strong { white-space: nowrap; }
        .dsh-quota-window progress { display: block; width: 100%; height: 6px; margin: 7px 0; accent-color: var(--dsw-alias-state-success-primary, #30b861); }
        .dsh-quota-window progress.dsh-quota-low { accent-color: var(--dsw-alias-state-error-primary, #dc2626); }
        .dsh-quota-window progress.dsh-quota-warning { accent-color: var(--dsw-alias-state-warning-primary, #b58b00); }
        .dsh-quota-note, .dsh-quota-window small { color: var(--dsw-alias-label-tertiary, #aaa); }
        .dsh-quota-fetched { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l3); color: var(--dsw-alias-label-tertiary); font-size: 11px; }
        .dsh-quota-panel input { box-sizing: border-box; width: 100%; margin: 8px 0; }
        .dsh-quota-settings { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--dsw-alias-border-l3); }
        .dsh-quota-heading { margin-bottom: 8px; }
        .dsh-quota-status { display: flex; align-items: center; gap: 4px; margin-bottom: 12px; }
        .dsh-quota-settings .dsh-quota-refresh { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 26px; height: 26px; padding: 0; border: 0; }
        .dsh-quota-refresh:hover { background: var(--dsw-alias-interactive-bg-hover); }
        .dsh-quota-refresh:focus-visible { outline: 2px solid var(--dsw-alias-label-link); outline-offset: 2px; }
        .dsh-quota-settings button { padding: 7px 12px; border: 1px solid var(--dsw-alias-border-l3); border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
        .dsh-quota-settings button:disabled { opacity: .5; cursor: default; }
        .dsh-reset-summary { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
        .dsh-reset-dialog { box-sizing: border-box; width: 660px; max-width: calc(100vw - 32px); max-height: calc(100vh - 48px); overflow: auto; margin: auto; padding: 24px; border: 1px solid var(--dsw-alias-border-l3); border-radius: 20px; background: var(--dsw-alias-bg-module-platform, #29292c); color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-elevation-prominent); font: inherit; }
        .dsh-codex-settings-dialog { width: 760px; font-size: 14px; line-height: 1.5; }

        .dsh-codex-settings-dialog p { margin: 12px 0; }
        .dsh-codex-visibility { display: inline-flex; align-items: center; gap: 8px; min-height: 32px; max-width: 100%; vertical-align: middle; cursor: pointer; }
        .dsh-codex-visibility input { flex: none; width: 16px; height: 16px; margin: 0; accent-color: var(--dsw-alias-brand-primary); }
        .dsh-codex-visibility input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
        .dsh-codex-visibility:has([aria-disabled=true]) { cursor: default; opacity: .6; }
        .dsh-codex-settings-dialog th, .dsh-codex-settings-dialog td { padding: 8px; border-bottom: 1px solid var(--dsw-alias-border-l3, #555); }
        .dsh-codex-settings-dialog select, .dsh-codex-settings-dialog button { font: inherit; color: inherit; background: var(--dsw-alias-bg-module-platform, #29292c); border: 1px solid var(--dsw-alias-border-l3, #555); border-radius: 6px; padding: 5px 9px; }
        .dsh-codex-settings-dialog button.dsh-codex-fast, button.dsh-codex-fast { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 30px; height: 30px; padding: 5px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-primary, #ddd); cursor: pointer; }
        .dsh-codex-settings-dialog button.dsh-codex-fast:hover, button.dsh-codex-fast:hover { border-color: var(--dsw-alias-border-l3, #777); }
        button.dsh-codex-fast:focus-visible { outline: 2px solid var(--dsw-alias-label-link, #a99aff); outline-offset: 2px; }
        button.dsh-codex-fast:disabled { opacity: .5; cursor: default; }
        .dsh-codex-settings-dialog button.dsh-codex-1m, button.dsh-codex-1m { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 34px; height: 30px; padding: 0 7px; border: 1px solid var(--dsw-alias-border-l3, #555); border-radius: 7px; background: transparent; color: var(--dsw-alias-label-tertiary, #aaa); font-size: 11px; font-weight: 700; letter-spacing: .02em; line-height: 1; cursor: pointer; }
        .dsh-codex-settings-dialog button.dsh-codex-1m:hover, button.dsh-codex-1m:hover { border-color: var(--dsw-alias-label-primary, #ddd); color: var(--dsw-alias-label-primary, #ddd); }
        .dsh-codex-settings-dialog button.dsh-codex-1m.dsh-codex-1m-on, button.dsh-codex-1m.dsh-codex-1m-on { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #ddd); color: var(--dsw-alias-label-primary-foreground, #111); }
        button.dsh-codex-1m:focus-visible { outline: 2px solid var(--dsw-alias-label-link, #a99aff); outline-offset: 2px; }
        button.dsh-codex-1m:disabled { opacity: .5; cursor: default; }
        .dsh-codex-settings-dialog button.dsh-codex-persistent, button.dsh-codex-persistent { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 34px; height: 30px; padding: 0 7px; border: 1px solid var(--dsw-alias-border-l3, #555); border-radius: 7px; background: transparent; color: var(--dsw-alias-label-tertiary, #aaa); font-size: 15px; font-weight: 700; line-height: 1; cursor: pointer; }
        .dsh-codex-settings-dialog button.dsh-codex-persistent:hover, button.dsh-codex-persistent:hover { border-color: var(--dsw-alias-label-primary, #ddd); color: var(--dsw-alias-label-primary, #ddd); }
        .dsh-codex-settings-dialog button.dsh-codex-persistent.dsh-codex-persistent-on, button.dsh-codex-persistent.dsh-codex-persistent-on { border-color: transparent; background: var(--dsw-alias-button-primary-fill, #ddd); color: var(--dsw-alias-label-primary-foreground, #111); }
        button.dsh-codex-persistent:focus-visible { outline: 2px solid var(--dsw-alias-label-link, #a99aff); outline-offset: 2px; }
        button.dsh-codex-persistent:disabled { opacity: .5; cursor: default; }
        .dsh-codex-fast-menu { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 12px; font-size: 13px; }
        .dsh-codex-settings-dialog button.dsh-experimental-mark { margin-left: 6px; padding: 2px 5px; color: var(--dsw-alias-state-warning-primary, #eab308); background: transparent; border: 0; cursor: pointer; }
        .dsh-experimental-popup { position: fixed; inset: auto; left: clamp(8px, anchor(left), calc(100vw - min(17rem, 90vw) - 8px)); bottom: calc(anchor(top) + 4px); width: max-content; max-width: min(17rem, 90vw); box-sizing: border-box; margin: 0; padding: 6px 10px; border: 1px solid var(--dsw-alias-border-l3, #555); border-radius: 7px; background: var(--dsw-alias-bg-module-platform, #29292c); color: var(--dsw-alias-label-primary, #eee); font-size: 13px; }
        .dsh-reset-dialog::backdrop { background: #0008; }
        .dsh-reset-dialog header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 8px; }
        .dsh-reset-dialog h2 { margin: 0; font-size: 20px; line-height: 1.3; }
        .dsh-reset-dialog .dsh-reset-close { border: 0; padding: 2px 8px; font-size: 24px; }
        .dsh-reset-dialog .dsh-reset-description { color: var(--dsw-alias-label-tertiary); margin: 0 0 20px; }
        .dsh-reset-card { border: 1px solid var(--dsw-alias-border-l3); border-radius: 16px; padding: 14px 16px; }
        .dsh-reset-tabs { display: flex; gap: 6px; margin-bottom: 14px; }
        .dsh-reset-period { margin-left: auto; align-self: center; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
        .dsh-reset-event-date { flex-direction: column; align-items: flex-end; gap: 0; white-space: nowrap; }
        .dsh-reset-tabs [role=tab] { border: 0; border-radius: 10px; color: var(--dsw-alias-label-tertiary); font-weight: 600; }
        .dsh-reset-tabs [aria-selected=true] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover, #171717); }
        .dsh-reset-table { width: 100%; border-collapse: collapse; }
        .dsh-reset-table td { padding: 16px 0; border-top: 1px solid var(--dsw-alias-border-l3); vertical-align: middle; }
        .dsh-reset-table strong, .dsh-reset-table small { display: block; }
        .dsh-reset-table small { color: var(--dsw-alias-label-tertiary); margin-top: 3px; font-size: 12px; }
        .dsh-reset-table .dsh-reset-confirm-note { color: var(--dsw-alias-label-primary); }
        .dsh-reset-table .dsh-reset-action { width: 1%; padding-left: 16px; }
        .dsh-reset-action > div { display: flex; gap: 6px; justify-content: flex-end; }
        .dsh-reset-action button { white-space: nowrap; border: 0; border-radius: 12px; background: var(--dsw-alias-interactive-bg-hover, #333); }
        .dsh-reset-action .dsh-reset-confirm { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
        .dsh-reset-dialog .dsh-reset-notice { margin: 14px 0 0; }
        .dsh-reset-dialog button:focus-visible, .dsh-reset-summary button:focus-visible { outline: 2px solid var(--dsw-alias-label-link); outline-offset: 2px; }
        @media (max-width: 560px) { .dsh-reset-dialog { padding: 16px; } .dsh-reset-table tr, .dsh-reset-table td { display: block; } .dsh-reset-table .dsh-reset-action { width: auto; border-top: 0; padding: 0 0 14px; } .dsh-reset-action > div { justify-content: flex-start; } }
      `;
      document.head.appendChild(style);
      return () => style.remove();
    });
    const send = async (action, body, signal) => {
      const transport = globalThis.__DSH_TRANSPORT__?.fetch ?? globalThis.fetch.bind(globalThis);
      const response = await transport(`api/chatgpt-codex/${action}`, { signal, method: ['compatibility', 'status', 'quota', 'quota-resets', 'quota-reset-history'].includes(action) ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error('CONNECTOR_REQUEST_FAILED'), { result });
      return result;
    };
    const packageName = '@devos-dsh/dsh-chatgpt-codex';
    const language = () => (document.documentElement.lang || navigator.language).startsWith('ru') ? 'ru' : 'en';
    // В списке нет слота для тегов. Оформляем только строку своего пакета, не изменяя React-дерево DSH.
    ctx.effect(() => {
      const selector = `li[data-plugin-package="${packageName}"]`;
      const style = document.createElement('style');
      document.head.appendChild(style);
      let active = true, timer;
      async function refresh() {
        if (!document.hidden && document.querySelector(selector)) {
          const report = await send('compatibility').catch(() => null);
          if (!active) return;
          const warning = ['limited', 'update'].includes(report?.status);
          style.textContent = warning ? `${selector}::after { content: "${compatibilityLabel(report, language())}"; color: var(--dsw-alias-state-error-primary); font-size: 12px; }` : '';
        }
        timer = setTimeout(refresh, 4000);
      }
      refresh();
      return () => { active = false; clearTimeout(timer); style.remove(); };
    });
    ctx.slots.inject('plugins.detail.badge', () => ctx.slots.register({
      name: 'plugins.detail.badge', id: 'chatgpt-codex-compatibility'
    }, ({ subject }) => subject.kind === 'bundle' && subject.pkg.name === packageName ? h(Compatibility, { send, language: language() }) : null));
    ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
      name: 'settings.models.provider-card', id: 'chatgpt-codex', key: 'chatgpt-codex', locale: visibilityNs,
      inject: () => ({ send, language: (document.documentElement.lang || navigator.language).startsWith('ru') ? 'ru' : 'en' })
    }, Panel));
    const FastMenu = createFastMenu(ctx);
    ctx.inject(['modelDirectories'], scope => {
      // Регистрирует индикатор лимитов в подвале активного чата и в строке новой сессии.
      const registerQuota = name => scope.slots.inject(name, () => scope.slots.register({
        name, id: 'chatgpt-codex-quota', order: 2,
        inject: sessionId => ({ directory: scope.modelDirectories.directoryFor(sessionId).store, send, language: (document.documentElement.lang || navigator.language).startsWith('ru') ? 'ru' : 'en' })
      }, QuotaDock));
      scope.slots.inject('conversation.input.model.options', () => scope.slots.register({
        name: 'conversation.input.model.options', id: 'chatgpt-codex-fast',
        inject: sessionId => {
          const dir = scope.modelDirectories.directoryFor(sessionId);
          return {
            directory: dir.store,
            selectModel: typeof dir.select === 'function' ? selection => dir.select(selection) : undefined,
            send,
            language: (document.documentElement.lang || navigator.language).startsWith('ru') ? 'ru' : 'en'
          };
        }
      }, FastMenu));
      registerQuota('conversation.composer.dock');
      registerQuota('conversation.hero.options');
    });
  }
  // Тексты статусов не зависят от номера сборки DSH.
  function compatibilityLabel(report, language) {
    const ru = language === 'ru';
    switch (report?.status) {
      case 'compatible': return ru ? 'API DSH совместим' : 'DSH API compatible';
      case 'update': return ru ? 'Требует обновления' : 'Update required';
      case 'limited': return ru ? 'Ограниченная функциональность' : 'Limited functionality';
      default: return ru ? 'Ожидает проверки API' : 'API check pending';
    }
  }
  // Выводим только названия нарушенных контрактов, без сведений об аккаунте.
  function compatibilityBadge(report, language) {
    const issues = [...(report?.failed ?? []), ...(report?.limited ?? [])];
    return h('span', { role: 'status', style: { fontSize: 13, color: issues.length ? 'var(--dsw-alias-state-error-primary)' : 'inherit' } },
      compatibilityLabel(report, language), issues.length ? ` · ${issues.join(', ')}` : '');
  }
  // Обновляет отчёт только пока открыты подробности Codex.
  function Compatibility({ send, language }) {
    const [report, setReport] = React.useState(null);
    React.useEffect(() => {
      let active = true, timer;
      async function refresh() {
        const next = await send('compatibility').catch(() => null);
        if (!active) return;
        setReport(next);
        timer = setTimeout(refresh, 5000);
      }
      refresh();
      return () => { active = false; clearTimeout(timer); };
    }, [send]);
    return compatibilityBadge(report, language);
  }
  return { apply, inject: ['slots', 'connection', 'locale'] };
} });
