import { useMemo, useRef, useState } from 'react';
import { getActiveStore } from '@/domain/expansion';
import {
  getOperations,
  type OperationSort,
  type OperationsPage,
  type OperationsQuery,
} from '@/domain/selectors';
import type { GameState, Operation, OperationSource, OperationType } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore, type OperationsPreset } from '@/game/uiStore';
import { Badge, Button, EmptyState, IconButton, StatCard } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatNumber, formatRub, formatSignedRub } from '@/ui/lib/format';
import {
  OPERATION_TYPE_LABELS,
  OPERATION_TYPE_TONES,
  SOURCE_LABELS,
  describeOperationItems,
  operationUnits,
  productIcon,
  productName,
} from '@/ui/lib/labels';
import type { Tone } from '@/ui/lib/tone';

const PAGE_SIZES = [25, 50, 100] as const;

const TYPE_OPTIONS: readonly OperationType[] = ['PURCHASE', 'SALE', 'WITHDRAWAL', 'EXPANSION'];
const SOURCE_OPTIONS: readonly OperationSource[] = ['manual', 'auto', 'simulation'];

const SOURCE_TONES: Record<OperationSource, Tone> = {
  manual: 'neutral',
  auto: 'forest',
  simulation: 'mint',
};

const EMPTY_PAGE: OperationsPage = {
  rows: [],
  total: 0,
  totals: { revenue: 0, purchases: 0, investments: 0, withdrawals: 0 },
};

function digitsOnly(value: string): string {
  return value.replace(/[^\d]/g, '').slice(0, 5);
}

function parseDay(value: string): number | undefined {
  return value === '' ? undefined : Number(value);
}

/** Номера страниц с многоточиями: 1 … 4 5 6 … 20. */
function pageWindow(current: number, total: number): (number | 'gap')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const wanted = new Set<number>([1, total, current - 1, current, current + 1]);
  const pages = [...wanted].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  const result: (number | 'gap')[] = [];
  let previous = 0;
  for (const page of pages) {
    if (page - previous > 1) {
      result.push('gap');
    }
    result.push(page);
    previous = page;
  }
  return result;
}

function storeLabel(state: GameState, storeId: string | null): string {
  if (storeId === null) {
    return 'Владелец · касса бизнеса';
  }
  return state.stores.find((store) => store.id === storeId)?.name ?? storeId;
}

interface FiltersState {
  search: string;
  type: 'all' | OperationType;
  storeFilter: string;
  fromDay: string;
  toDay: string;
  source: 'all' | OperationSource;
  onlyAuto: boolean;
  ruleFilter: string | null;
  sort: OperationSort;
  pageSize: number;
}

/**
 * Превращает фильтры экрана в запрос к доменному селектору.
 * Комбинации, при которых подходящих операций заведомо нет (например,
 * «только выводы» + «только автоматизация»), помечаются флагом impossible.
 */
function buildOperationsQuery(filters: FiltersState): {
  impossible: boolean;
  query: OperationsQuery;
} {
  const from = parseDay(filters.fromDay);
  const to = parseDay(filters.toDay);
  let impossible = from !== undefined && to !== undefined && from > to;

  let types: OperationType[] | undefined;
  if (filters.storeFilter === 'owner') {
    if (filters.type === 'all' || filters.type === 'WITHDRAWAL') {
      types = ['WITHDRAWAL'];
    } else {
      impossible = true;
    }
  } else if (filters.type !== 'all') {
    types = [filters.type];
  }

  if (
    (filters.onlyAuto || filters.ruleFilter !== null) &&
    filters.type !== 'all' &&
    filters.type !== 'PURCHASE'
  ) {
    impossible = true;
  }

  const source: OperationSource | undefined = filters.onlyAuto
    ? 'auto'
    : filters.source === 'all'
      ? undefined
      : filters.source;

  const query: OperationsQuery = {
    ...(filters.search.trim() !== '' ? { search: filters.search.trim() } : {}),
    ...(types !== undefined ? { types } : {}),
    ...(filters.storeFilter !== 'all' && filters.storeFilter !== 'owner'
      ? { storeIds: [filters.storeFilter] }
      : {}),
    ...(from !== undefined ? { fromDay: from } : {}),
    ...(to !== undefined ? { toDay: to } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(filters.ruleFilter !== null ? { ruleId: filters.ruleFilter } : {}),
    sort: filters.sort,
    pageSize: filters.pageSize,
    page: 1,
  };
  return { impossible, query };
}

interface OperationDetailsProps {
  operation: Operation;
  state: GameState;
}

/** Раскрытая строка операции: позиции, «до → после», покупатель, правило. */
function OperationDetails({ operation, state }: OperationDetailsProps) {
  const setActiveTab = useUiStore((ui) => ui.setActiveTab);
  const setHighlightedRuleId = useUiStore((ui) => ui.setHighlightedRuleId);

  const isPurchase = operation.type === 'PURCHASE';
  const lines =
    operation.type === 'PURCHASE'
      ? operation.items.map((item) => ({
          productId: item.productId,
          qty: item.qty,
          unit: item.unitCost,
          stockBefore: item.stockBefore,
          stockAfter: item.stockAfter,
        }))
      : operation.type === 'SALE'
        ? operation.items.map((item) => ({
            productId: item.productId,
            qty: item.qty,
            unit: item.unitPrice,
            stockBefore: item.stockBefore,
            stockAfter: item.stockAfter,
          }))
        : [];

  return (
    <div className="op-detail" data-testid={`op-detail-${operation.id}`}>
      <div className="op-detail__grid">
        <div>
          <h4 className="op-detail__title">Состав операции</h4>
          {lines.length > 0 ? (
            <div className="table-wrap" tabIndex={0}>
              <table className="data-table responsive-table op-items-table">
                <thead>
                  <tr>
                    <th scope="col">Товар</th>
                    <th scope="col">Кол-во</th>
                    <th scope="col">{isPurchase ? 'Закупка' : 'Цена'} за ед.</th>
                    <th scope="col">Сумма</th>
                    <th scope="col">Остаток до → после</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((item) => (
                    <tr key={item.productId}>
                      <th scope="row" data-label="Товар">
                        <span>
                          <span aria-hidden="true">{productIcon(item.productId)}</span>{' '}
                          {productName(item.productId)}
                        </span>
                      </th>
                      <td data-label="Кол-во">{item.qty} шт</td>
                      <td data-label={isPurchase ? 'Закупка за ед.' : 'Цена за ед.'}>
                        {formatRub(item.unit)}
                      </td>
                      <td data-label="Сумма">{formatRub(item.unit * item.qty)}</td>
                      <td data-label="Остаток до → после">
                        {item.stockBefore} → {item.stockAfter} шт
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="op-detail__note">
              {operation.type === 'WITHDRAWAL'
                ? 'Деньги перечислены владельцу. Расходы и операционный результат не изменились.'
                : operation.type === 'EXPANSION'
                  ? `Инвестиция в развитие: «${operation.meta.title}». Уменьшает кассу, но не относится к расходам периода.`
                  : 'У этой операции нет товарного состава.'}
            </p>
          )}

          {operation.type === 'SALE' ? (
            <p className="op-detail__line">
              <span aria-hidden="true">{operation.customer.avatar}</span> Покупатель:{' '}
              <strong>{operation.customer.name}</strong>
            </p>
          ) : null}

          {operation.type === 'PURCHASE' && operation.ruleId ? (
            <div className="op-detail__rule">
              <p className="op-detail__line">
                Закупка по правилу автоматизации <code>{operation.ruleId}</code>
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setHighlightedRuleId(operation.ruleId ?? null);
                  setActiveTab('automation');
                }}
              >
                Открыть в автоматизации
              </Button>
            </div>
          ) : null}
        </div>

        <div>
          <h4 className="op-detail__title">Деньги</h4>
          <dl className="op-facts">
            <div>
              <dt>Касса до</dt>
              <dd>{formatRub(operation.cashBefore)}</dd>
            </div>
            <div>
              <dt>Изменение</dt>
              <dd
                className={cx(
                  'amount',
                  operation.cashDelta > 0 && 'amount--plus',
                  operation.cashDelta < 0 && 'amount--minus',
                )}
              >
                {formatSignedRub(operation.cashDelta)}
              </dd>
            </div>
            <div>
              <dt>Касса после</dt>
              <dd>{formatRub(operation.cashAfter)}</dd>
            </div>
          </dl>
          <p className="op-detail__meta">
            Операция №{operation.seq} · день {operation.day} · источник:{' '}
            {SOURCE_LABELS[operation.source]}
            {operation.type === 'PURCHASE' ? ` · поставщик: ${operation.supplier}` : ''}
            {operation.type === 'WITHDRAWAL'
              ? ` · владельцу: ${formatRub(operation.ownerDelta)}`
              : ''}
          </p>
          <p className="op-detail__meta">Магазин: {storeLabel(state, operation.storeId)}</p>
        </div>
      </div>
    </div>
  );
}

interface OperationsViewProps {
  preset: OperationsPreset | null;
}

function OperationsView({ preset }: OperationsViewProps) {
  const game = gameStore((state) => state.game);
  const openModal = useUiStore((ui) => ui.openModal);

  const countRef = useRef<HTMLParagraphElement>(null);
  const [search, setSearch] = useState(preset?.search ?? '');
  const [type, setType] = useState<'all' | OperationType>('all');
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [fromDay, setFromDay] = useState(
    preset?.fromDay !== undefined ? String(preset.fromDay) : '',
  );
  const [toDay, setToDay] = useState(preset?.toDay !== undefined ? String(preset.toDay) : '');
  const [source, setSource] = useState<'all' | OperationSource>('all');
  const [onlyAuto, setOnlyAuto] = useState(preset?.onlyAuto ?? false);
  const [ruleFilter, setRuleFilter] = useState<string | null>(preset?.ruleId ?? null);
  const [sort, setSort] = useState<OperationSort>('day-desc');
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(preset?.expandOperationId ?? null);

  const filtersActive =
    search.trim() !== '' ||
    type !== 'all' ||
    storeFilter !== 'all' ||
    fromDay !== '' ||
    toDay !== '' ||
    source !== 'all' ||
    onlyAuto ||
    ruleFilter !== null;

  const built = useMemo(
    () =>
      buildOperationsQuery({
        search,
        type,
        storeFilter,
        fromDay,
        toDay,
        source,
        onlyAuto,
        ruleFilter,
        sort,
        pageSize,
      }),
    [search, type, storeFilter, fromDay, toDay, source, onlyAuto, ruleFilter, sort, pageSize],
  );

  const pageData = useMemo(() => {
    if (!game || built.impossible) {
      return EMPTY_PAGE;
    }
    const first = getOperations(game, { ...built.query, page: Math.max(1, page) });
    const lastPage = Math.max(1, Math.ceil(first.total / pageSize));
    // Если после изменения данных страница «уехала» за последнюю — дочитываем последнюю.
    if (page > lastPage) {
      return getOperations(game, { ...built.query, page: lastPage });
    }
    return first;
  }, [game, built, page, pageSize]);

  if (!game) return null;

  const total = pageData.total;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const rows = pageData.rows;
  const totals = pageData.totals;
  const netCash = totals.revenue - totals.purchases - totals.investments - totals.withdrawals;
  const from = parseDay(fromDay);
  const to = parseDay(toDay);
  const dayOrderBroken = from !== undefined && to !== undefined && from > to;

  const startIndex = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(total, safePage * pageSize);
  const pages = pageWindow(safePage, totalPages);

  const resetFilters = () => {
    setSearch('');
    setType('all');
    setStoreFilter('all');
    setFromDay('');
    setToDay('');
    setSource('all');
    setOnlyAuto(false);
    setRuleFilter(null);
    setPage(1);
  };

  const changePage = (next: number) => {
    countRef.current?.scrollIntoView?.({ block: 'start' });
    setPage(Math.min(totalPages, Math.max(1, next)));
  };

  const toggleSort = (key: 'day' | 'amount') => {
    if (key === 'day') {
      setSort((current) => (current === 'day-desc' ? 'day-asc' : 'day-desc'));
    } else {
      setSort((current) => (current === 'amount-desc' ? 'amount-asc' : 'amount-desc'));
    }
    setPage(1);
  };

  const ariaSort = (key: 'day' | 'amount'): 'ascending' | 'descending' | 'none' => {
    if (key === 'day' && (sort === 'day-asc' || sort === 'day-desc')) {
      return sort === 'day-asc' ? 'ascending' : 'descending';
    }
    if (key === 'amount' && (sort === 'amount-asc' || sort === 'amount-desc')) {
      return sort === 'amount-asc' ? 'ascending' : 'descending';
    }
    return 'none';
  };

  const hasAnyOperations = game.operations.length > 0;

  return (
    <div className="screen operations" data-testid="screen-operations">
      <header className="screen__head">
        <div>
          <p className="eyebrow">Журнал</p>
          <h2 className="screen__title">Операции</h2>
          <p className="screen__lead">
            Раскройте запись, чтобы увидеть изменения кассы и остатков. Итоги учитывают все страницы
            по выбранным фильтрам.
          </p>
        </div>
      </header>
      <div className="filters" role="search" aria-label="Поиск и фильтры операций">
        <div className="field field--grow">
          <label className="field__label" htmlFor="ops-search">
            Поиск
          </label>
          <input
            id="ops-search"
            className="input"
            type="search"
            placeholder="id, товар, покупатель, магазин, «авто»…"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="ops-type">
            Тип
          </label>
          <select
            id="ops-type"
            className="input"
            value={type}
            onChange={(event) => {
              setType(event.target.value as 'all' | OperationType);
              setPage(1);
            }}
          >
            <option value="all">Все типы</option>
            {TYPE_OPTIONS.map((item) => (
              <option key={item} value={item}>
                {OPERATION_TYPE_LABELS[item]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="ops-store">
            Магазин
          </label>
          <select
            id="ops-store"
            className="input"
            value={storeFilter}
            onChange={(event) => {
              setStoreFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="all">Все магазины</option>
            {game.stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
            <option value="owner">Владелец (выводы)</option>
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="ops-source">
            Источник
          </label>
          <select
            id="ops-source"
            className="input"
            value={onlyAuto ? 'auto' : source}
            disabled={onlyAuto}
            onChange={(event) => {
              setSource(event.target.value as 'all' | OperationSource);
              setPage(1);
            }}
          >
            <option value="all">Все источники</option>
            {SOURCE_OPTIONS.map((item) => (
              <option key={item} value={item}>
                {SOURCE_LABELS[item]}
              </option>
            ))}
          </select>
        </div>
        <div className="field field--day">
          <label className="field__label" htmlFor="ops-from">
            День с
          </label>
          <input
            id="ops-from"
            className="input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="1"
            value={fromDay}
            aria-invalid={dayOrderBroken}
            onChange={(event) => {
              setFromDay(digitsOnly(event.target.value));
              setPage(1);
            }}
          />
        </div>
        <div className="field field--day">
          <label className="field__label" htmlFor="ops-to">
            День по
          </label>
          <input
            id="ops-to"
            className="input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder={String(game.day)}
            value={toDay}
            aria-invalid={dayOrderBroken}
            onChange={(event) => {
              setToDay(digitsOnly(event.target.value));
              setPage(1);
            }}
          />
        </div>
        <div className="filters__checks">
          <label className="check">
            <input
              type="checkbox"
              checked={onlyAuto}
              onChange={(event) => {
                setOnlyAuto(event.target.checked);
                if (event.target.checked) {
                  setSource('all');
                }
                setPage(1);
              }}
            />
            <span>Только автоматизация</span>
          </label>
          {filtersActive ? (
            <Button variant="secondary" size="sm" onClick={resetFilters}>
              Сбросить фильтры
            </Button>
          ) : null}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="ops-sort-mobile">
            Сортировка
          </label>
          <select
            id="ops-sort-mobile"
            className="input"
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as OperationSort);
              setPage(1);
            }}
          >
            <option value="day-desc">Сначала новые</option>
            <option value="day-asc">Сначала старые</option>
            <option value="amount-desc">Сумма: больше</option>
            <option value="amount-asc">Сумма: меньше</option>
            <option value="seq-desc">Номер: по убыванию</option>
            <option value="seq-asc">Номер: по возрастанию</option>
          </select>
        </div>
      </div>

      {ruleFilter !== null ? (
        <div className="filter-chip">
          <span>
            Только операции правила <code>{ruleFilter}</code>
          </span>
          <button
            type="button"
            className="filter-chip__clear"
            aria-label="Снять фильтр по правилу"
            onClick={() => {
              setRuleFilter(null);
              setPage(1);
            }}
          >
            ✕
          </button>
        </div>
      ) : null}

      {dayOrderBroken ? (
        <p className="form-error" role="alert">
          Период пуст: день начала ({from}) больше дня окончания ({to}). Поменяйте дни местами.
        </p>
      ) : null}

      <section aria-label="Итоги по текущему фильтру" data-testid="operations-totals">
        <div className="stat-grid stat-grid--6">
          <StatCard
            label="Операций по фильтру"
            value={formatNumber(total)}
            hint="включая все страницы"
            icon="🧾"
            size="sm"
          />
          <StatCard
            label="Σ выручки"
            value={formatRub(totals.revenue)}
            hint="продажи"
            icon="💰"
            tone="forest"
            size="sm"
          />
          <StatCard
            label="Σ закупок"
            value={formatRub(totals.purchases)}
            hint="расходы периода"
            icon="📦"
            tone="mustard"
            size="sm"
          />
          <StatCard
            label="Σ инвестиций"
            value={formatRub(totals.investments)}
            hint="развитие, не расход"
            icon="🏗️"
            size="sm"
          />
          <StatCard
            label="Σ выводов"
            value={formatRub(totals.withdrawals)}
            hint="владельцу, не расход"
            icon="💸"
            size="sm"
          />
          <StatCard
            label="Чистое изменение кассы"
            value={formatSignedRub(netCash)}
            hint="выручка − закупки − инвестиции − выводы"
            icon="💵"
            tone={netCash >= 0 ? 'forest' : 'tomato'}
            size="sm"
          />
        </div>
      </section>

      {!hasAnyOperations ? (
        <EmptyState
          icon="🧾"
          title="Операций пока нет"
          text="Оформите поставку или проживите день — каждая операция появится здесь с составом, суммами и изменением кассы."
        >
          <Button onClick={() => openModal({ type: 'purchase', storeId: getActiveStore(game).id })}>
            Оформить поставку
          </Button>
        </EmptyState>
      ) : total === 0 ? (
        <EmptyState
          icon="🔍"
          title="Ничего не найдено"
          text="Под текущие фильтры операций нет. Измените запрос или сбросьте фильтры."
        >
          <Button onClick={resetFilters}>Сбросить фильтры</Button>
        </EmptyState>
      ) : (
        <>
          <div className="table-meta">
            <p ref={countRef} className="table-count" data-testid="operations-count">
              Показано {startIndex}–{endIndex} из {formatNumber(total)}
            </p>
            <label className="page-size">
              <span>На странице</span>
              <select
                className="input input--sm"
                value={pageSize}
                aria-label="Операций на странице"
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
              >
                {PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="table-wrap" tabIndex={0}>
            <table
              className="data-table responsive-table operations-table"
              data-testid="operations-table"
            >
              <caption className="sr-only">
                Журнал операций: день, тип, магазин, состав, сумма и изменение кассы
              </caption>
              <thead>
                <tr>
                  <th scope="col" aria-sort={ariaSort('day')}>
                    <button
                      type="button"
                      className={cx('th-sort', ariaSort('day') !== 'none' && 'th-sort--active')}
                      onClick={() => toggleSort('day')}
                    >
                      День
                      <span className="th-sort__icon" aria-hidden="true">
                        {ariaSort('day') === 'ascending'
                          ? '↑'
                          : ariaSort('day') === 'descending'
                            ? '↓'
                            : '↕'}
                      </span>
                    </button>
                  </th>
                  <th scope="col">Тип</th>
                  <th scope="col">Магазин</th>
                  <th scope="col">Состав</th>
                  <th scope="col">Кол-во</th>
                  <th scope="col" aria-sort={ariaSort('amount')}>
                    <button
                      type="button"
                      className={cx('th-sort', ariaSort('amount') !== 'none' && 'th-sort--active')}
                      onClick={() => toggleSort('amount')}
                    >
                      Сумма
                      <span className="th-sort__icon" aria-hidden="true">
                        {ariaSort('amount') === 'ascending'
                          ? '↑'
                          : ariaSort('amount') === 'descending'
                            ? '↓'
                            : '↕'}
                      </span>
                    </button>
                  </th>
                  <th scope="col">Δ кассы</th>
                  <th scope="col">Источник</th>
                  <th scope="col">
                    <span className="sr-only">Подробности</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((operation) => {
                  const expanded = expandedId === operation.id;
                  const units = operationUnits(operation);
                  const storeName = storeLabel(game, operation.storeId);
                  return (
                    <FragmentRow
                      key={operation.id}
                      operation={operation}
                      state={game}
                      expanded={expanded}
                      units={units}
                      storeName={storeName}
                      onToggle={() => setExpandedId(expanded ? null : operation.id)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 ? (
            <nav className="pager" aria-label="Страницы журнала операций">
              <button
                type="button"
                className="pager__btn"
                disabled={safePage <= 1}
                onClick={() => changePage(safePage - 1)}
              >
                ← Назад
              </button>
              <span className="pager__pages">
                {pages.map((item, index) =>
                  item === 'gap' ? (
                    <span key={`gap-${index}`} className="pager__gap" aria-hidden="true">
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      className={cx(
                        'pager__btn pager__num',
                        item === safePage && 'pager__btn--active',
                      )}
                      aria-label={`Страница ${item}`}
                      aria-current={item === safePage ? 'page' : undefined}
                      onClick={() => changePage(item)}
                    >
                      {item}
                    </button>
                  ),
                )}
              </span>
              <button
                type="button"
                className="pager__btn"
                disabled={safePage >= totalPages}
                onClick={() => changePage(safePage + 1)}
              >
                Вперёд →
              </button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}

interface FragmentRowProps {
  operation: Operation;
  state: GameState;
  expanded: boolean;
  units: number;
  storeName: string;
  onToggle: () => void;
}

/** Строка таблицы и (если раскрыта) соседняя строка с деталями. */
function FragmentRow({ operation, state, expanded, units, storeName, onToggle }: FragmentRowProps) {
  const detailId = `op-detail-${operation.id}`;
  const composition = describeOperationItems(operation);
  return (
    <>
      <tr
        className={cx('op-row', expanded && 'op-row--expanded')}
        data-testid={`op-row-${operation.id}`}
        data-type={operation.type}
      >
        <td data-label="День">
          <strong>{operation.day}</strong>
        </td>
        <td data-label="Тип">
          <span className="cell-badges">
            <Badge tone={OPERATION_TYPE_TONES[operation.type]}>
              {OPERATION_TYPE_LABELS[operation.type]}
            </Badge>
            {operation.source === 'auto' ? <Badge tone="forest">авто</Badge> : null}
          </span>
        </td>
        <td data-label="Магазин">{storeName}</td>
        <td data-label="Состав" className="op-composition">
          {composition}
          {operation.type === 'SALE' ? (
            <span className="op-customer">
              {' '}
              · {operation.customer.avatar} {operation.customer.name}
            </span>
          ) : null}
        </td>
        <td data-label="Кол-во">{units > 0 ? `${units} шт` : '—'}</td>
        <td data-label="Сумма">
          <strong>{formatRub(operation.amount)}</strong>
        </td>
        <td data-label="Δ кассы">
          <span
            className={cx(
              'amount',
              operation.cashDelta > 0 && 'amount--plus',
              operation.cashDelta < 0 && 'amount--minus',
            )}
          >
            {formatSignedRub(operation.cashDelta)}
          </span>
        </td>
        <td data-label="Источник">
          <Badge tone={SOURCE_TONES[operation.source]}>{SOURCE_LABELS[operation.source]}</Badge>
        </td>
        <td data-label="" className="op-expand-cell">
          <IconButton
            label={
              expanded
                ? `Свернуть операцию ${operation.id}`
                : `Раскрыть операцию ${operation.id} — подробнее`
            }
            size="sm"
            aria-expanded={expanded}
            aria-controls={detailId}
            onClick={onToggle}
          >
            {expanded ? '▾' : '▸'}
          </IconButton>
        </td>
      </tr>
      {expanded ? (
        <tr className="op-detail-row" id={detailId}>
          <td colSpan={9} data-label="" className="op-detail-cell">
            <OperationDetails operation={operation} state={state} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * Экран «Операции». Внутренний компонент пересоздаётся при новом пресете
 * фильтров (например, переход из отчёта симуляции или журнала автоматизации).
 */
export function OperationsScreen() {
  const preset = useUiStore((ui) => ui.operationsPreset);
  return <OperationsView key={preset?.nonce ?? 0} preset={preset} />;
}
