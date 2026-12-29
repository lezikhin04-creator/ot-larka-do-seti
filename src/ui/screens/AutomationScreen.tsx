import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { toggleRule } from '@/domain/automation';
import { getBusinessStage, getRuleSlots, STAGE_LABELS } from '@/domain/capabilities';
import { AUTOMATION_LIMITS, PRODUCT_CATALOG } from '@/domain/config';
import type { AutomationEvent, AutomationRule, GameState } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Badge, Button, EmptyState, StatCard } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatNumber, formatRub } from '@/ui/lib/format';
import { describeAutomationEvent, productIcon, productName } from '@/ui/lib/labels';

function digitsOnly(value: string): string {
  return value.replace(/[^\d]/g, '').slice(0, 5);
}

function parseDay(value: string): number | undefined {
  return value === '' ? undefined : Number(value);
}

function storeNameOf(state: GameState, storeId: string): string {
  return state.stores.find((store) => store.id === storeId)?.name ?? storeId;
}

interface RuleCardProps {
  rule: AutomationRule;
  game: GameState;
  lastEvent: AutomationEvent | null;
  highlighted: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/** Карточка правила: условие, оценка заказа, переключатель и последний результат. */
function RuleCard({
  rule,
  game,
  lastEvent,
  highlighted,
  onToggle,
  onEdit,
  onDelete,
}: RuleCardProps) {
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const setHighlightedRuleId = useUiStore((ui) => ui.setHighlightedRuleId);

  useEffect(() => {
    if (!highlighted) return;
    cardRef.current?.scrollIntoView?.({ block: 'center' });
    const timer = window.setTimeout(() => setHighlightedRuleId(null), 4500);
    return () => window.clearTimeout(timer);
  }, [highlighted, setHighlightedRuleId]);

  const product = PRODUCT_CATALOG[rule.productId];
  const store = game.stores.find((candidate) => candidate.id === rule.storeId);
  const storeName = store?.name ?? rule.storeId;
  const stock = store?.stock[rule.productId] ?? 0;
  const cash = game.cash;

  const triggersNow = stock <= rule.threshold;
  // Если правило сработает прямо сейчас — заказ до цели; если остаток ещё выше
  // порога — показываем максимальный заказ в момент достижения порога.
  const qty = triggersNow
    ? Math.max(0, rule.targetStock - stock)
    : Math.max(0, rule.targetStock - rule.threshold);
  const cost = qty * product.cost;
  const shortfall = Math.max(0, cost - cash);

  return (
    <article
      ref={cardRef}
      className={cx(
        'rule-card',
        !rule.enabled && 'rule-card--off',
        highlighted && 'rule-card--highlight',
      )}
      data-testid={`rule-card-${rule.id}`}
      aria-labelledby={titleId}
    >
      <header className="rule-card__head">
        <div className="rule-card__who">
          <span className="rule-card__icon" aria-hidden="true">
            {product.icon}
          </span>
          <div>
            <h3 id={titleId} className="rule-card__title">
              {product.name}
            </h3>
            <p className="rule-card__store">
              {storeName} · <code>{rule.id}</code>
            </p>
          </div>
        </div>
        <div className="rule-card__state">
          {!rule.enabled ? <Badge tone="neutral">выключено</Badge> : null}
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={rule.enabled}
            aria-label={`Правило «${product.name}»: автопополнение ${rule.enabled ? 'включено' : 'выключено'}`}
            onClick={onToggle}
          >
            <span className="switch__track" aria-hidden="true">
              <span className="switch__thumb" />
            </span>
            <span className="switch__text">{rule.enabled ? 'включено' : 'выключено'}</span>
          </button>
        </div>
      </header>

      <p className="rule-card__condition">
        Если остаток ≤ <strong>{rule.threshold}</strong> → заказать до{' '}
        <strong>{rule.targetStock}</strong> шт
      </p>

      <p className="rule-card__estimate">
        {triggersNow ? (
          <>
            Сейчас на полке <strong>{stock} шт</strong> — правило сработает следующим утром: заказ{' '}
            <strong>
              {qty} шт на {formatRub(cost)}
            </strong>
            . В кассе {formatRub(cash)} —{' '}
            <span className={cx(shortfall > 0 ? 'text-danger' : 'text-ok')}>
              {shortfall > 0 ? `не хватит ${formatRub(shortfall)}` : 'хватит'}
            </span>
            .
          </>
        ) : (
          <>
            Сейчас на полке {stock} шт. Когда остаток опустится до {rule.threshold} шт или ниже,
            правило закажет до цели: до <strong>{qty} шт</strong> на{' '}
            <strong>{formatRub(cost)}</strong>.
          </>
        )}
      </p>

      <div
        className={cx(
          'rule-card__last',
          lastEvent?.status === 'executed' && 'rule-card__last--ok',
          lastEvent?.status === 'skipped_insufficient_funds' && 'rule-card__last--warn',
        )}
        data-testid={`rule-last-${rule.id}`}
      >
        <span className="rule-card__last-label">Последний результат:</span>{' '}
        {lastEvent ? (
          <>
            <Badge tone={lastEvent.status === 'executed' ? 'forest' : 'tomato'}>
              {lastEvent.status === 'executed' ? 'Сработало' : 'Пропущено: мало денег'}
            </Badge>{' '}
            <span>{describeAutomationEvent(lastEvent)}</span>
          </>
        ) : (
          <span>ещё не срабатывало — проживите день.</span>
        )}
      </div>

      <footer className="rule-card__actions">
        <Button variant="secondary" size="sm" onClick={onEdit}>
          Изменить
        </Button>
        <Button variant="danger-outline" size="sm" onClick={onDelete}>
          Удалить
        </Button>
      </footer>
    </article>
  );
}

/** Экран «Автоматизация»: правила автозакупок и журнал срабатываний. */
export function AutomationScreen() {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const openModal = useUiStore((ui) => ui.openModal);
  const pushToast = useUiStore((ui) => ui.pushToast);
  const highlightedRuleId = useUiStore((ui) => ui.highlightedRuleId);
  const applyOperationsPreset = useUiStore((ui) => ui.applyOperationsPreset);

  const [logStore, setLogStore] = useState('all');
  const [logStatus, setLogStatus] = useState<'all' | 'executed' | 'skipped'>('all');
  const [logFrom, setLogFrom] = useState('');
  const [logTo, setLogTo] = useState('');

  const lastEventByRule = useMemo(() => {
    const map = new Map<string, AutomationEvent>();
    for (const event of game?.automationEvents ?? []) {
      map.set(event.ruleId, event);
    }
    return map;
  }, [game?.automationEvents]);

  const logFromDay = parseDay(logFrom);
  const logToDay = parseDay(logTo);
  const logDayBroken = logFromDay !== undefined && logToDay !== undefined && logFromDay > logToDay;

  const filteredLog = useMemo(() => {
    if (!game) return [];
    const events = game.automationEvents.filter((event) => {
      if (logStore !== 'all' && event.storeId !== logStore) return false;
      if (logStatus === 'executed' && event.status !== 'executed') return false;
      if (logStatus === 'skipped' && event.status !== 'skipped_insufficient_funds') return false;
      if (logFromDay !== undefined && event.day < logFromDay) return false;
      if (logToDay !== undefined && event.day > logToDay) return false;
      return true;
    });
    // Журнал append-only, поэтому обратный порядок даёт сортировку «день desc, затем id desc».
    return events.reverse();
  }, [game, logStore, logStatus, logFromDay, logToDay]);

  if (!game) return null;

  const slots = getRuleSlots(game);
  const stage = getBusinessStage(game);
  const stageLabel = STAGE_LABELS[stage];
  const rules = game.rules;
  const full = rules.length >= slots;
  const logFiltersActive =
    logStore !== 'all' || logStatus !== 'all' || logFrom !== '' || logTo !== '';
  const LOG_LIMIT = 60;
  const visibleLog = logDayBroken ? [] : filteredLog.slice(0, LOG_LIMIT);

  const executed = filteredLog.filter((event) => event.status === 'executed');
  const skipped = filteredLog.filter((event) => event.status === 'skipped_insufficient_funds');
  const purchasedAmount = executed.reduce((sum, event) => sum + event.cost, 0);

  const handleToggle = (rule: AutomationRule) => {
    const result = toggleRule(game, rule.id);
    if (!result.ok) {
      pushToast(result.error.message, 'error');
      return;
    }
    setGame(result.value.state);
    const name = productName(rule.productId);
    pushToast(
      result.value.rule.enabled
        ? `Правило для «${name}» включено — оно сработает утром следующего дня, если остаток ≤ ${rule.threshold} шт.`
        : `Правило для «${name}» выключено — заказы по нему больше не создаются.`,
      'success',
    );
  };

  const resetLogFilters = () => {
    setLogStore('all');
    setLogStatus('all');
    setLogFrom('');
    setLogTo('');
  };

  return (
    <div className="screen screen--automation" data-testid="screen-automation">
      <header className="screen__head">
        <div>
          <p className="eyebrow">Автоматизация</p>
          <h2 className="screen__title">Автозакупки</h2>
          <p className="screen__lead">
            Правило следит за остатком товара и утром заказывает его до целевого запаса. Для закупки
            нужны деньги в кассе.
          </p>
        </div>
        <div className="screen__aside">
          <span className="counter-pill" data-testid="rules-counter">
            Правил: <strong>{rules.length}</strong> из <strong>{slots}</strong>
          </span>
          <Button
            onClick={() => openModal({ type: 'ruleForm' })}
            disabled={full}
            icon={<span aria-hidden="true">➕</span>}
          >
            Новое правило
          </Button>
        </div>
      </header>

      {full ? (
        <p className="field-hint screen__hint" data-testid="rules-full-hint">
          На этапе «{stageLabel}» занято {rules.length} из {slots} мест. Чтобы добавить правило,
          удалите одно из существующих{stage === 'network' ? '.' : ' или расширьте бизнес.'}
        </p>
      ) : null}

      <section className="explain-card" aria-labelledby="auto-how-title">
        <h3 id="auto-how-title" className="explain-card__title">
          🤖 Как работают правила
        </h3>
        <ul className="explain-card__list">
          <li>
            Правила проверяются <strong>утром каждого дня до продаж</strong> в порядке создания.
            Если остаток товара ≤ порога, заказ равен разнице «цель − остаток».
          </li>
          <li>
            Заказ <strong>«всё или ничего»</strong>: если в кассе не хватает на весь заказ, не
            покупается ничего. В журнал пишется «Пропущено: мало денег» с нехваткой, а касса и
            остатки не меняются.
          </li>
          <li>
            Слотов правил: ларёк — 1, магазин — 3, сеть — 6 (общие для всех магазинов). Для пары
            «магазин × товар» действует одно правило; порог от {AUTOMATION_LIMITS.minThreshold} до{' '}
            {AUTOMATION_LIMITS.maxTargetStock - 1}, цель до {AUTOMATION_LIMITS.maxTargetStock} шт,
            порог всегда меньше цели.
          </li>
          <li>
            Удаление или выключение правила не стирает его прошлые операции и события — история
            остаётся в журналах.
          </li>
        </ul>
      </section>

      <section aria-labelledby="auto-rules-title">
        <div className="section-head">
          <h3 id="auto-rules-title" className="section-title">
            Правила магазинов
          </h3>
        </div>
        {rules.length === 0 ? (
          <EmptyState
            icon="🤖"
            title="Правил пока нет"
            text="Создайте первое, чтобы магазин сам заказывал товар, когда остаток опускается до порога."
          >
            <Button
              onClick={() => openModal({ type: 'ruleForm' })}
              icon={<span aria-hidden="true">➕</span>}
            >
              Создать первое правило
            </Button>
          </EmptyState>
        ) : (
          <div className="rules-grid" data-testid="rules-grid">
            {rules.map((rule) => (
              <RuleCard
                key={rule.id}
                rule={rule}
                game={game}
                lastEvent={lastEventByRule.get(rule.id) ?? null}
                highlighted={highlightedRuleId === rule.id}
                onToggle={() => handleToggle(rule)}
                onEdit={() => openModal({ type: 'ruleForm', ruleId: rule.id })}
                onDelete={() => openModal({ type: 'deleteRule', ruleId: rule.id })}
              />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="auto-log-title" data-testid="automation-log">
        <div className="section-head">
          <div>
            <h3 id="auto-log-title" className="section-title">
              Журнал срабатываний
            </h3>
            <p className="section-lead">
              Каждое срабатывание и каждый пропуск из-за нехватки денег сохраняются здесь навсегда.
            </p>
          </div>
        </div>

        <div className="stat-grid stat-grid--4">
          <StatCard
            label="Сработало"
            value={formatNumber(executed.length)}
            hint="заказов создано"
            icon="✅"
            tone="forest"
            size="sm"
          />
          <StatCard
            label="Пропущено"
            value={formatNumber(skipped.length)}
            hint="всего пропусков"
            icon="⚠️"
            tone={skipped.length > 0 ? 'tomato' : 'plain'}
            size="sm"
          />
          <StatCard
            label="Из-за нехватки денег"
            value={formatNumber(skipped.length)}
            hint="заказ «всё или ничего» отменён"
            icon="💸"
            size="sm"
          />
          <StatCard
            label="Сумма автозакупок"
            value={formatRub(purchasedAmount)}
            hint="по сработавшим правилам"
            icon="🧾"
            tone="mustard"
            size="sm"
          />
        </div>

        <div
          className="filters filters--compact"
          role="search"
          aria-label="Фильтры журнала автоматизации"
        >
          <div className="field">
            <label className="field__label" htmlFor="auto-log-store">
              Магазин
            </label>
            <select
              id="auto-log-store"
              className="input"
              value={logStore}
              onChange={(event) => setLogStore(event.target.value)}
            >
              <option value="all">Все магазины</option>
              {game.stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="auto-log-status">
              Статус
            </label>
            <select
              id="auto-log-status"
              className="input"
              value={logStatus}
              onChange={(event) =>
                setLogStatus(event.target.value as 'all' | 'executed' | 'skipped')
              }
            >
              <option value="all">Все статусы</option>
              <option value="executed">Сработало</option>
              <option value="skipped">Пропущено: мало денег</option>
            </select>
          </div>
          <div className="field field--day">
            <label className="field__label" htmlFor="auto-log-from">
              День с
            </label>
            <input
              id="auto-log-from"
              className="input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="1"
              value={logFrom}
              aria-invalid={logDayBroken}
              onChange={(event) => setLogFrom(digitsOnly(event.target.value))}
            />
          </div>
          <div className="field field--day">
            <label className="field__label" htmlFor="auto-log-to">
              День по
            </label>
            <input
              id="auto-log-to"
              className="input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder={String(game.day)}
              value={logTo}
              aria-invalid={logDayBroken}
              onChange={(event) => setLogTo(digitsOnly(event.target.value))}
            />
          </div>
          {logFiltersActive ? (
            <div className="filters__checks">
              <Button variant="secondary" size="sm" onClick={resetLogFilters}>
                Сбросить фильтры
              </Button>
            </div>
          ) : null}
        </div>

        {logDayBroken ? (
          <p className="form-error" role="alert">
            Период пуст: день начала ({logFromDay}) больше дня окончания ({logToDay}).
          </p>
        ) : null}

        {game.automationEvents.length === 0 ? (
          <EmptyState
            icon="📭"
            title="Правила ещё не срабатывали"
            text="Проживите день — если остаток товара опустится до порога, здесь появится запись о срабатывании или пропуске."
          />
        ) : filteredLog.length === 0 ? (
          <EmptyState
            icon="🔍"
            title="В журнале нет записей по фильтру"
            text="Измените фильтры или сбросьте их, чтобы увидеть все срабатывания."
          >
            <Button onClick={resetLogFilters}>Сбросить фильтры</Button>
          </EmptyState>
        ) : (
          <>
            <p className="table-count" data-testid="automation-log-count">
              Показаны последние {visibleLog.length} из {formatNumber(filteredLog.length)}
              {logFiltersActive ? ' (с учётом фильтров)' : ''}
            </p>
            <div className="table-wrap" tabIndex={0}>
              <table
                className="data-table responsive-table automation-log"
                data-testid="automation-log-table"
              >
                <caption className="sr-only">Журнал срабатываний правил автоматизации</caption>
                <thead>
                  <tr>
                    <th scope="col">День</th>
                    <th scope="col">Правило / товар</th>
                    <th scope="col">Магазин</th>
                    <th scope="col">Статус</th>
                    <th scope="col">Остаток до → после</th>
                    <th scope="col">Касса до → после</th>
                    <th scope="col">Заказ</th>
                    <th scope="col">Сумма</th>
                    <th scope="col">Операция</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleLog.map((event) => {
                    const ok = event.status === 'executed';
                    return (
                      <tr
                        key={event.id}
                        className={cx('log-row', !ok && 'log-row--skipped')}
                        data-testid={`auto-event-${event.id}`}
                      >
                        <td data-label="День">
                          <strong>{event.day}</strong>
                        </td>
                        <td data-label="Правило / товар">
                          <span aria-hidden="true">{productIcon(event.productId)}</span>{' '}
                          {productName(event.productId)}
                          <span className="log-rule">
                            <code>{event.ruleId}</code>
                          </span>
                        </td>
                        <td data-label="Магазин">{storeNameOf(game, event.storeId)}</td>
                        <td data-label="Статус">
                          <Badge tone={ok ? 'forest' : 'tomato'}>
                            {ok ? 'Сработало' : 'Пропущено: мало денег'}
                          </Badge>
                        </td>
                        <td data-label="Остаток до → после">
                          {event.stockBefore} → {event.stockAfter} шт
                        </td>
                        <td data-label="Касса до → после">
                          {formatRub(event.cashBefore)} → {formatRub(event.cashAfter)}
                        </td>
                        <td data-label="Заказ">{event.qty} шт</td>
                        <td data-label="Сумма">
                          <strong>{formatRub(event.cost)}</strong>
                          {ok ? null : (
                            <span className="log-shortfall">
                              доступно {formatRub(event.cashBefore)}, не хватило{' '}
                              {formatRub(event.shortfall)}
                            </span>
                          )}
                        </td>
                        <td data-label="Операция">
                          {ok ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              aria-label={`Открыть операцию ${event.opId} в журнале`}
                              onClick={() =>
                                applyOperationsPreset({
                                  search: event.opId,
                                  expandOperationId: event.opId,
                                })
                              }
                            >
                              {event.opId}
                            </Button>
                          ) : (
                            <span className="muted">не создана</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {filteredLog.length > LOG_LIMIT ? (
              <p className="field-hint">
                Показаны последние {LOG_LIMIT} записей из {formatNumber(filteredLog.length)}.
                Уточните период или магазин, чтобы увидеть более старые срабатывания.
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
