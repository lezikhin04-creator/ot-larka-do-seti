import { useMemo, useState } from 'react';
import { PRODUCT_CATALOG } from '@/domain/config';
import { getReconciliation, normalizePeriod, type Reconciliation } from '@/domain/reconciliation';
import type { GameState } from '@/domain/types';
import { gameStore } from '@/game/store';
import { Badge, Button, EmptyState, StatCard, Tabs, type TabOption } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatNumber, formatRub, formatSignedRub } from '@/ui/lib/format';

type PeriodPreset = 'today' | '7' | '14' | 'all' | 'custom';

const PERIOD_TABS: readonly TabOption<PeriodPreset>[] = [
  { id: 'today', label: 'Сегодня' },
  { id: '7', label: '7 дней' },
  { id: '14', label: '14 дней' },
  { id: 'all', label: 'Всё время' },
  { id: 'custom', label: 'Свой период' },
];

function digitsOnly(value: string): string {
  return value.replace(/[^\d]/g, '').slice(0, 5);
}

function parseDay(value: string): number | undefined {
  return value === '' ? undefined : Number(value);
}

/** Границы периода для пресета. Для «Свой период» возвращает введённые дни как есть. */
function periodForPreset(
  preset: PeriodPreset,
  day: number,
  customFrom: string,
  customTo: string,
): { fromDay: number; toDay: number } | null {
  switch (preset) {
    case 'today':
      return { fromDay: day, toDay: day };
    case '7':
      return { fromDay: Math.max(1, day - 6), toDay: day };
    case '14':
      return { fromDay: Math.max(1, day - 13), toDay: day };
    case 'all':
      return { fromDay: 1, toDay: day };
    case 'custom': {
      const fromDay = parseDay(customFrom);
      const toDay = parseDay(customTo);
      if (fromDay === undefined || toDay === undefined) {
        return null;
      }
      return { fromDay, toDay };
    }
  }
}

function storeLabel(state: GameState, storeId: string | null): string {
  if (storeId === null) {
    return 'Весь бизнес';
  }
  return state.stores.find((store) => store.id === storeId)?.name ?? storeId;
}

/** Человеческое пояснение расхождений для красного баннера. */
function collectIssues(recon: Reconciliation, state: GameState): string[] {
  const issues: string[] = [];
  const bridge = recon.cashBridge;

  if (bridge.discrepancy !== 0) {
    issues.push(
      `Денежный мост не сходится: касса в игре ${formatRub(bridge.actualEnd)}, по операциям ${formatRub(bridge.calculatedEnd)}, расхождение ${formatSignedRub(bridge.discrepancy)}.`,
    );
  }
  for (const error of bridge.chainErrors) {
    issues.push(error);
  }
  for (const row of recon.crossCheck.rows) {
    if (!row.ok) {
      issues.push(
        `«${row.label}» по сводке ${formatNumber(row.summary)}, по операциям ${formatNumber(row.operations)}, расхождение ${formatNumber(row.discrepancy)}.`,
      );
    }
  }
  for (const row of recon.stock.rows) {
    if (!row.ok) {
      const storeName =
        state.stores.find((store) => store.id === row.storeId)?.name ?? row.storeName;
      issues.push(
        `Остаток «${row.productName}» (${storeName}): расчётно ${row.calculatedEnd} шт, в игре ${row.actualEnd} шт, расхождение ${row.discrepancy} шт.`,
      );
    }
  }
  return issues;
}

interface BridgeRow {
  label: string;
  value: string;
  note: string;
  kind: 'base' | 'plus' | 'minus' | 'subtotal' | 'total' | 'discrepancy';
  tone?: 'ok' | 'danger';
}

function bridgeRows(recon: Reconciliation): BridgeRow[] {
  const bridge = recon.cashBridge;
  const operatingResult = bridge.revenue - bridge.purchases;
  return [
    {
      label: 'Касса на начало',
      value: formatRub(bridge.cashStart),
      note: 'Сразу после последней операции дня перед началом периода',
      kind: 'base',
    },
    {
      label: '+ Выручка',
      value: formatSign('+', bridge.revenue),
      note: 'Все продажи за период',
      kind: 'plus',
    },
    {
      label: '− Расходы на закупку',
      value: formatSign('−', bridge.purchases),
      note: 'Только поставки товара — это и есть расходы периода',
      kind: 'minus',
    },
    {
      label: '= Операционный результат',
      value: formatSignedRub(operatingResult),
      note: 'Выручка минус закупки. Выводы и инвестиции сюда не входят',
      kind: 'subtotal',
      tone: operatingResult >= 0 ? 'ok' : 'danger',
    },
    {
      label: '− Инвестиции в развитие',
      value: formatSign('−', bridge.investments),
      note: 'Апгрейды и открытие точек — отдельно от расходов',
      kind: 'minus',
    },
    {
      label: '− Вывод владельцу',
      value: formatSign('−', bridge.withdrawals),
      note: 'Перевод из кассы на счёт владельца',
      kind: 'minus',
    },
    {
      label: '= Касса на конец (расчётная)',
      value: formatRub(bridge.calculatedEnd),
      note: 'Начало + выручка − закупки − инвестиции − выводы',
      kind: 'total',
    },
    {
      label: 'Касса на конец (фактическая)',
      value: formatRub(bridge.actualEnd),
      note: 'Сколько денег в кассе по состоянию игры',
      kind: 'base',
    },
    {
      label: 'Расхождение',
      value: formatSignedRub(bridge.discrepancy),
      note:
        bridge.discrepancy === 0 ? 'Расчёт и факт совпадают' : 'Факт минус расчёт: должно быть 0 ₽',
      kind: 'discrepancy',
      tone: bridge.discrepancy === 0 ? 'ok' : 'danger',
    },
  ];
}

function formatSign(sign: '+' | '−', value: number): string {
  if (value === 0) {
    return formatRub(0);
  }
  return `${sign}${formatRub(value)}`;
}

/** Экран «Сверка»: итоги периода, денежный мост, владелец, сверка с журналом и остатки. */
export function ReconciliationScreen() {
  const game = gameStore((state) => state.game);
  const [preset, setPreset] = useState<PeriodPreset>('all');
  const [customFrom, setCustomFrom] = useState('1');
  const [customTo, setCustomTo] = useState('1');
  const [storeId, setStoreId] = useState<string>('all');

  // День мог измениться после смены активной вкладки: для «Своего периода»
  // подставляем актуальный день, если поле ещё не редактировали вручную.
  const customToValue = customTo === '' ? String(game?.day ?? '') : customTo;
  const customFromValue = customFrom === '' ? '1' : customFrom;

  const result = useMemo(() => {
    if (!game) return null;
    const period = periodForPreset(preset, game.day, customFromValue, customToValue);
    if (!period) {
      return {
        ok: false as const,
        error: 'Укажите оба дня периода — «с» и «по».',
      };
    }
    if (period.fromDay > period.toDay) {
      return {
        ok: false as const,
        error: `Период пуст: день начала (${period.fromDay}) больше дня окончания (${period.toDay}). Поменяйте дни местами.`,
      };
    }
    const normalized = normalizePeriod(game, period);
    if (!normalized.ok) {
      return { ok: false as const, error: normalized.error.message };
    }
    const checked = getReconciliation(
      game,
      normalized.value,
      storeId === 'all' ? undefined : storeId,
    );
    if (!checked.ok) {
      return { ok: false as const, error: checked.error.message };
    }
    return { ok: true as const, recon: checked.value };
  }, [game, preset, customFromValue, customToValue, storeId]);

  if (!game) return null;

  const activeStore =
    storeId === 'all' ? null : (game.stores.find((s) => s.id === storeId) ?? null);
  const effectiveStoreId = activeStore ? activeStore.id : 'all';

  return (
    <div className="screen screen--reconciliation" data-testid="screen-reconciliation">
      <header className="screen__head">
        <div>
          <p className="eyebrow">Сверка учёта</p>
          <h2 className="screen__title">Всё сходится до рубля</h2>
          <p className="screen__lead">
            Сверка пересчитывает кассу и остатки по журналу операций и показывает, из чего сложился
            результат периода. Если цифры где-то разошлись — здесь это будет видно.
          </p>
        </div>
      </header>

      <section className="recon-controls" aria-label="Период и магазин сверки">
        <Tabs
          tabs={PERIOD_TABS}
          value={preset}
          onChange={(next) => setPreset(next)}
          ariaLabel="Период сверки"
        />
        <div className="recon-controls__row">
          {preset === 'custom' ? (
            <div className="recon-custom-period">
              <div className="field field--day">
                <label className="field__label" htmlFor="recon-from">
                  День с
                </label>
                <input
                  id="recon-from"
                  className="input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="1"
                  value={customFrom}
                  aria-invalid={result !== null && !result.ok}
                  onChange={(event) => setCustomFrom(digitsOnly(event.target.value))}
                />
              </div>
              <div className="field field--day">
                <label className="field__label" htmlFor="recon-to">
                  День по
                </label>
                <input
                  id="recon-to"
                  className="input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={String(game.day)}
                  value={customTo}
                  aria-invalid={result !== null && !result.ok}
                  onChange={(event) => setCustomTo(digitsOnly(event.target.value))}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCustomFrom(String(Math.max(1, game.day - 6)));
                  setCustomTo(String(game.day));
                }}
              >
                Последние 7 дней
              </Button>
            </div>
          ) : (
            <p className="recon-period-caption" data-testid="recon-period-caption">
              {result?.ok
                ? `Период: дни ${result.recon.fromDay}–${result.recon.toDay}`
                : `Сейчас идёт день ${game.day}`}
              {result?.ok && result.recon.toDay < game.day ? ' (будущие дни обрезаны)' : ''}
            </p>
          )}
          <div className="field field--inline recon-store-field">
            <label className="field__label" htmlFor="recon-store">
              Магазин
            </label>
            <select
              id="recon-store"
              className="input"
              value={effectiveStoreId}
              onChange={(event) => setStoreId(event.target.value)}
            >
              <option value="all">Весь бизнес</option>
              {game.stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {result === null ? null : !result.ok ? (
        <div className="form-error" role="alert" data-testid="recon-error">
          {result.error}
        </div>
      ) : (
        <ReconciliationBody recon={result.recon} state={game} />
      )}
    </div>
  );
}

interface ReconciliationBodyProps {
  recon: Reconciliation;
  state: GameState;
}

function ReconciliationBody({ recon, state }: ReconciliationBodyProps) {
  const issues = useMemo(() => collectIssues(recon, state), [recon, state]);
  const bridge = recon.cashBridge;
  const operatingResult = bridge.revenue - bridge.purchases;
  const rows = useMemo(() => bridgeRows(recon), [recon]);
  const allStockOk = recon.stock.ok;
  const allCrossOk = recon.crossCheck.ok;
  const { owner } = recon;
  const scopeLabel = storeLabel(state, recon.storeId);

  return (
    <div className="recon-body" data-testid="recon-body">
      <div
        className={cx('recon-banner', recon.overallOk ? 'recon-banner--ok' : 'recon-banner--bad')}
        role="status"
        data-testid="recon-banner"
      >
        <span className="recon-banner__icon" aria-hidden="true">
          {recon.overallOk ? '✓' : '!'}
        </span>
        <div className="recon-banner__text">
          <strong className="recon-banner__title">
            {recon.overallOk
              ? 'Сходится: расхождений нет'
              : 'Расхождения найдены — проверьте детали ниже'}
          </strong>
          <p className="recon-banner__sub">
            Дни {recon.fromDay}–{recon.toDay} · {scopeLabel}. Денежный мост{' '}
            {bridge.ok ? 'сходится' : 'не сходится'}, сверка с операциями{' '}
            {allCrossOk ? 'без расхождений' : 'есть расхождения'}, остатки{' '}
            {allStockOk ? 'сходятся' : 'не сходятся'}.
          </p>
          {!recon.overallOk && issues.length > 0 ? (
            <ul className="recon-banner__list" data-testid="recon-issues">
              {issues.map((issue, index) => (
                <li key={index}>{issue}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      <div className="stat-grid stat-grid--4" data-testid="recon-stats">
        <StatCard
          label="Выручка за период"
          value={formatRub(bridge.revenue)}
          hint="продажи"
          icon="💰"
          tone="forest"
        />
        <StatCard
          label="Расходы на закупку"
          value={formatRub(bridge.purchases)}
          hint="только поставки"
          icon="📦"
          tone="mustard"
        />
        <StatCard
          label="Операционный результат"
          value={formatSignedRub(operatingResult)}
          hint="выручка − закупки"
          icon="📊"
          tone={operatingResult >= 0 ? 'forest' : 'tomato'}
        />
        <StatCard
          label="Касса на конец периода"
          value={formatRub(bridge.actualEnd)}
          hint={`начало ${formatRub(bridge.cashStart)}`}
          icon="🏦"
          tone="ink"
        />
      </div>

      <section
        className="recon-section"
        aria-labelledby="recon-result-title"
        data-testid="recon-bridge"
      >
        <div className="section-head">
          <div>
            <h3 id="recon-result-title" className="section-title">
              Результат за период
            </h3>
            <p className="section-lead">
              Мостик от кассы на начало к кассе на конец. Касса общая для всего бизнеса, поэтому
              этот блок всегда считается по всей сети.
            </p>
          </div>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table className="data-table responsive-table recon-bridge-table">
            <caption className="sr-only">
              Денежный мост за период: касса на начало, выручка, расходы, инвестиции, выводы и касса
              на конец
            </caption>
            <thead>
              <tr>
                <th scope="col">Строка</th>
                <th scope="col" className="num-col">
                  Сумма
                </th>
                <th scope="col">Пояснение</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.label}
                  className={cx(
                    `bridge-row bridge-row--${row.kind}`,
                    row.tone === 'danger' && 'bridge-row--danger',
                    row.tone === 'ok' && row.kind === 'discrepancy' && 'bridge-row--ok',
                  )}
                  data-testid={`bridge-${row.kind}`}
                >
                  <th scope="row" data-label="Строка">
                    {row.label}
                  </th>
                  <td data-label="Сумма" className="num-col">
                    <strong>{row.value}</strong>
                  </td>
                  <td data-label="Пояснение" className="recon-note">
                    {row.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="owner-card" aria-labelledby="recon-owner-title" data-testid="recon-owner">
        <div className="owner-card__head">
          <div>
            <p className="owner-card__eyebrow">Отдельно от бизнеса</p>
            <h3 id="recon-owner-title" className="section-title">
              Деньги владельцу
            </h3>
          </div>
          <Badge tone="ink">не расход магазина</Badge>
        </div>
        <div className="owner-card__grid">
          <div className="owner-card__item">
            <span className="owner-card__label">Забрано за период</span>
            <strong className="owner-card__value" data-testid="owner-period">
              {formatRub(owner.period)}
            </strong>
          </div>
          <div className="owner-card__item">
            <span className="owner-card__label">Забрано всего</span>
            <strong className="owner-card__value" data-testid="owner-total">
              {formatRub(owner.total)}
            </strong>
          </div>
        </div>
        <p className="owner-card__note">
          Выводы уменьшают кассу. Мы показываем их отдельной строкой и исключаем из расходов и
          операционного результата. Суммы «за период» и «всего» считаются по всему бизнесу.
        </p>
      </section>

      <section
        className="recon-section"
        aria-labelledby="recon-cross-title"
        data-testid="recon-crosscheck"
      >
        <div className="section-head section-head--wrap">
          <div>
            <h3 id="recon-cross-title" className="section-title">
              Сверка с операциями
            </h3>
            <p className="section-lead">
              Показатели периода по сводке сравниваются с суммами, посчитанными напрямую по журналу
              операций{recon.storeId !== null ? ` магазина «${scopeLabel}»` : ' всего бизнеса'}.
            </p>
          </div>
          <Badge tone={recon.crossCheck.ok ? 'forest' : 'tomato'}>
            {recon.crossCheck.ok ? 'все расхождения 0' : 'есть расхождения'}
          </Badge>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table className="data-table responsive-table recon-cross-table">
            <caption className="sr-only">Сверка показателей периода с журналом операций</caption>
            <thead>
              <tr>
                <th scope="col">Показатель</th>
                <th scope="col" className="num-col">
                  По сводке
                </th>
                <th scope="col" className="num-col">
                  По операциям
                </th>
                <th scope="col" className="num-col">
                  Расхождение
                </th>
                <th scope="col">Статус</th>
              </tr>
            </thead>
            <tbody>
              {recon.crossCheck.rows.map((row) => (
                <tr
                  key={row.key}
                  className={cx('check-row', !row.ok && 'check-row--bad')}
                  data-testid={`cross-row-${row.key}`}
                >
                  <th scope="row" data-label="Показатель">
                    {row.label}
                  </th>
                  <td data-label="По сводке" className="num-col">
                    {formatNumber(row.summary)}
                  </td>
                  <td data-label="По операциям" className="num-col">
                    {formatNumber(row.operations)}
                  </td>
                  <td data-label="Расхождение" className="num-col">
                    <span className={cx(row.ok ? 'text-ok' : 'text-danger')}>
                      {formatNumber(row.discrepancy)}
                    </span>
                  </td>
                  <td data-label="Статус">
                    <Badge tone={row.ok ? 'forest' : 'tomato'}>
                      {row.ok ? 'сходится' : 'расхождение'}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {recon.storeId !== null ? (
          <p className="field-hint">
            Выводы владельцу не привязаны к магазину, поэтому в сверке по магазину «{scopeLabel}»
            строка «Вывод владельцу» равна нулю. Полные выводы — в блоке «Деньги владельцу» и в
            денежном мосту.
          </p>
        ) : null}
      </section>

      <section
        className="recon-section"
        aria-labelledby="recon-stock-title"
        data-testid="recon-stock"
      >
        <div className="section-head section-head--wrap">
          <div>
            <h3 id="recon-stock-title" className="section-title">
              Остатки
            </h3>
            <p className="section-lead">
              Для каждого товара: остаток на начало + приход − расход = остаток на конец. Расчёт
              сравнивается с фактическим остатком в игре.
            </p>
          </div>
          <Badge tone={recon.stock.ok ? 'forest' : 'tomato'}>
            {recon.stock.ok ? 'остатки сходятся' : 'есть расхождения'}
          </Badge>
        </div>
        {recon.stock.rows.length === 0 ? (
          <EmptyState
            icon="📦"
            title="Нет товаров для сверки"
            text="В выбранном магазине пока нет доступных товаров."
          />
        ) : (
          <div className="table-wrap" tabIndex={0}>
            <table
              className="data-table responsive-table recon-stock-table"
              data-testid="recon-stock-table"
            >
              <caption className="sr-only">Сверка остатков по магазинам и товарам</caption>
              <thead>
                <tr>
                  <th scope="col">Товар</th>
                  {recon.storeId === null ? <th scope="col">Магазин</th> : null}
                  <th scope="col" className="num-col">
                    На начало
                  </th>
                  <th scope="col" className="num-col">
                    Приход
                  </th>
                  <th scope="col" className="num-col">
                    Расход
                  </th>
                  <th scope="col" className="num-col">
                    Конец (расчёт)
                  </th>
                  <th scope="col" className="num-col">
                    Конец (в игре)
                  </th>
                  <th scope="col" className="num-col">
                    Расхождение
                  </th>
                  <th scope="col">Статус</th>
                </tr>
              </thead>
              <tbody>
                {recon.stock.rows.map((row) => (
                  <tr
                    key={`${row.storeId}-${row.productId}`}
                    className={cx('stock-recon-row', !row.ok && 'stock-recon-row--bad')}
                    data-testid={`stock-row-${row.storeId}-${row.productId}`}
                  >
                    <th scope="row" data-label="Товар">
                      <span aria-hidden="true">{PRODUCT_CATALOG[row.productId]?.icon ?? '📦'}</span>{' '}
                      {row.productName}
                    </th>
                    {recon.storeId === null ? <td data-label="Магазин">{row.storeName}</td> : null}
                    <td data-label="На начало" className="num-col">
                      {row.stockStart} шт
                    </td>
                    <td data-label="Приход" className="num-col">
                      +{row.purchased}
                    </td>
                    <td data-label="Расход" className="num-col">
                      −{row.sold}
                    </td>
                    <td data-label="Конец (расчёт)" className="num-col">
                      <strong>{row.calculatedEnd} шт</strong>
                    </td>
                    <td data-label="Конец (в игре)" className="num-col">
                      {row.actualEnd} шт
                    </td>
                    <td data-label="Расхождение" className="num-col">
                      <span className={cx(row.ok ? 'text-ok' : 'text-danger')}>
                        {row.discrepancy}
                      </span>
                    </td>
                    <td data-label="Статус">
                      <Badge tone={row.ok ? 'forest' : 'tomato'}>
                        {row.ok ? 'сходится' : 'расхождение'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="explain-card"
        aria-labelledby="recon-explain-title"
        data-testid="recon-explain"
      >
        <h3 id="recon-explain-title" className="explain-card__title">
          🧮 Что входит в расходы и как считается результат
        </h3>
        <ul className="explain-card__list">
          <li>
            <strong>Расходы периода — только закупки товара</strong> (поставки). Именно они
            вычитаются из выручки и дают операционный результат.
          </li>
          <li>
            <strong>Инвестиции в развитие</strong> (апгрейд, открытие точек) и{' '}
            <strong>выводы владельцу</strong> уменьшают кассу, но в расходы и операционный результат
            не входят — в денежном мосту это отдельные строки.
          </li>
          <li>
            <strong>Кассовый метод.</strong> Вся поставка попадает в расходы в день оплаты, даже
            если часть товара ещё на полках. Стоимость остатков видна на вкладке «Магазин».
          </li>
          <li>
            <strong>Почему всё сходится:</strong> касса меняется только операциями журнала (поставка
            −, продажа +, развитие −, вывод −). Сверка пересчитывает цепочку «касса до → изменение →
            касса после» и сравнивает её с текущей кассой.
          </li>
        </ul>
      </section>
    </div>
  );
}
