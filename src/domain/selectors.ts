import { getBusinessStage, STAGE_LABELS } from './capabilities';
import { FORMAT_LABELS, MAX_STORES, PRODUCT_CATALOG, PRODUCTS } from './config';
import { getStore } from './operations';
import {
  getMargin,
  getMarginPercent,
  getStockStatus,
  isProductAvailable,
  type StockStatus,
} from './products';
import type {
  AdaptationEvent,
  BusinessStage,
  GameState,
  Operation,
  OperationSource,
  OperationType,
  ProductCategory,
  ProductId,
  ProductTier,
  Store,
} from './types';

/**
 * Селекторы для интерфейса и сверки: только чистые функции над GameState.
 * Ничего не меняют, терпимы к пустым периодам и несуществующим магазинам
 * (возвращают нули или пустые списки), а тяжёлые выборки мемоизируются в UI.
 */

// ── Период и накопленная выручка ─────────────────────────────────────────────

export interface PeriodQuery {
  fromDay: number;
  toDay: number;
  storeId?: string;
}

export interface PeriodSummary {
  revenue: number;
  purchases: number;
  operatingResult: number;
  investments: number;
  withdrawals: number;
  netCashFlow: number;
  salesCount: number;
  purchasesCount: number;
  investmentsCount: number;
  withdrawalsCount: number;
  operationsCount: number;
  ownerWithdrawnPeriod: number;
  ownerWithdrawnTotal: number;
}

const totalRevenueCache = new WeakMap<readonly Operation[], number>();

/**
 * Накопленная выручка = Σ SALE.amount за всё время.
 * Кэшируется по ссылке на массив операций: состояние неизменяемо, поэтому
 * ссылка меняется только вместе с журналом.
 */
export function getTotalRevenue(state: GameState): number {
  const operations = state.operations;
  const cached = totalRevenueCache.get(operations);
  if (cached !== undefined) {
    return cached;
  }
  let total = 0;
  for (const operation of operations) {
    if (operation.type === 'SALE') {
      total += operation.amount;
    }
  }
  totalRevenueCache.set(operations, total);
  return total;
}

function isWithinPeriod(operation: Operation, fromDay: number, toDay: number): boolean {
  return operation.day >= fromDay && operation.day <= toDay;
}

/**
 * Итоги периода [fromDay; toDay] включительно.
 *
 * - При `storeId` выручка, закупки, инвестиции и счётчики берутся по магазину;
 *   выводы владельцу не привязаны к магазину, поэтому `withdrawals = 0`.
 * - `ownerWithdrawnPeriod` и `ownerWithdrawnTotal` всегда считаются по всему
 *   бизнесу, независимо от фильтра магазина.
 * - Пустой период (fromDay > toDay) даёт нули (кроме накопленного итога владельца).
 */
export function getPeriodSummary(state: GameState, query: PeriodQuery): PeriodSummary {
  const { fromDay, toDay, storeId } = query;
  let revenue = 0;
  let purchases = 0;
  let investments = 0;
  let withdrawals = 0;
  let salesCount = 0;
  let purchasesCount = 0;
  let investmentsCount = 0;
  let withdrawalsCount = 0;
  let ownerWithdrawnPeriod = 0;

  for (const operation of state.operations) {
    if (!isWithinPeriod(operation, fromDay, toDay)) {
      continue;
    }

    if (operation.type === 'WITHDRAWAL') {
      ownerWithdrawnPeriod += operation.amount;
    }

    if (storeId !== undefined && operation.storeId !== storeId) {
      continue;
    }

    switch (operation.type) {
      case 'SALE':
        revenue += operation.amount;
        salesCount += 1;
        break;
      case 'PURCHASE':
        purchases += operation.amount;
        purchasesCount += 1;
        break;
      case 'EXPANSION':
        investments += operation.amount;
        investmentsCount += 1;
        break;
      case 'WITHDRAWAL':
        withdrawals += operation.amount;
        withdrawalsCount += 1;
        break;
    }
  }

  return {
    revenue,
    purchases,
    operatingResult: revenue - purchases,
    investments,
    withdrawals,
    netCashFlow: revenue - purchases - investments - withdrawals,
    salesCount,
    purchasesCount,
    investmentsCount,
    withdrawalsCount,
    operationsCount: salesCount + purchasesCount + investmentsCount + withdrawalsCount,
    ownerWithdrawnPeriod,
    ownerWithdrawnTotal: state.ownerWithdrawn,
  };
}

// ── Журнал операций ──────────────────────────────────────────────────────────

export type OperationSort =
  'day-desc' | 'day-asc' | 'amount-desc' | 'amount-asc' | 'seq-desc' | 'seq-asc';

export interface OperationsQuery {
  /** Поиск без учёта регистра по id, товару, покупателю, магазину, «авто»/«вручную». */
  search?: string;
  types?: readonly OperationType[];
  storeIds?: readonly string[];
  fromDay?: number;
  toDay?: number;
  source?: OperationSource;
  ruleId?: string;
  /** Номер страницы, начиная с 1 (по умолчанию 1). */
  page?: number;
  /** Размер страницы (по умолчанию 25). */
  pageSize?: number;
  /** Сортировка (по умолчанию — новые сверху: day-desc). */
  sort?: OperationSort;
}

export interface OperationsTotals {
  revenue: number;
  purchases: number;
  investments: number;
  withdrawals: number;
}

export interface OperationsPage {
  rows: Operation[];
  total: number;
  totals: OperationsTotals;
}

const OPERATION_TYPE_SEARCH: Record<OperationType, string> = {
  PURCHASE: 'поставка закупка',
  SALE: 'продажа',
  WITHDRAWAL: 'вывод владельцу',
  EXPANSION: 'развитие инвестиция',
};

const SOURCE_SEARCH: Record<OperationSource, string> = {
  manual: 'вручную',
  auto: 'авто',
  simulation: 'симуляция',
};

function buildSearchIndex(state: GameState): Map<string, string> {
  return new Map(state.stores.map((store) => [store.id, store.name]));
}

function operationHaystack(operation: Operation, storeNames: Map<string, string>): string {
  const parts: string[] = [
    operation.id,
    String(operation.day),
    operation.type,
    OPERATION_TYPE_SEARCH[operation.type],
    operation.source,
    SOURCE_SEARCH[operation.source],
  ];

  if (operation.storeId === null) {
    parts.push('владелец', 'касса бизнеса');
  } else {
    parts.push(operation.storeId, storeNames.get(operation.storeId) ?? '');
  }

  switch (operation.type) {
    case 'PURCHASE':
      parts.push(operation.supplier);
      if (operation.ruleId) {
        parts.push(operation.ruleId);
      }
      for (const item of operation.items) {
        const product = PRODUCT_CATALOG[item.productId];
        if (product) {
          parts.push(product.id, product.name);
        }
      }
      break;
    case 'SALE':
      parts.push(operation.customer.name);
      for (const item of operation.items) {
        const product = PRODUCT_CATALOG[item.productId];
        if (product) {
          parts.push(product.id, product.name);
        }
      }
      break;
    case 'WITHDRAWAL':
      break;
    case 'EXPANSION':
      parts.push(operation.meta.kind, operation.meta.title);
      break;
  }

  return parts.join(' ').toLowerCase();
}

function compareOperations(a: Operation, b: Operation, sort: OperationSort): number {
  switch (sort) {
    case 'day-asc':
      return a.day - b.day || a.seq - b.seq;
    case 'amount-desc':
      return b.amount - a.amount || b.seq - a.seq;
    case 'amount-asc':
      return a.amount - b.amount || b.seq - a.seq;
    case 'seq-desc':
      return b.seq - a.seq;
    case 'seq-asc':
      return a.seq - b.seq;
    case 'day-desc':
    default:
      return b.day - a.day || b.seq - a.seq;
  }
}

function normalizePositiveInt(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : fallback;
}

/**
 * Отфильтрованный, отсортированный и разбитый на страницы журнал операций.
 * Фильтры комбинируются по «И», значения внутри массивов (`types`, `storeIds`) —
 * по «ИЛИ». Пустой массив означает отсутствие фильтра.
 * `totals` считаются по всем подходящим операциям, а не только по текущей странице.
 */
export function getOperations(state: GameState, query: OperationsQuery = {}): OperationsPage {
  const storeNames = buildSearchIndex(state);
  const searchTokens = (query.search ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  const types = query.types && query.types.length > 0 ? new Set(query.types) : null;
  const storeIds = query.storeIds && query.storeIds.length > 0 ? new Set(query.storeIds) : null;

  const filtered: Operation[] = [];
  const totals: OperationsTotals = {
    revenue: 0,
    purchases: 0,
    investments: 0,
    withdrawals: 0,
  };

  for (const operation of state.operations) {
    if (types && !types.has(operation.type)) continue;
    if (storeIds && (operation.storeId === null || !storeIds.has(operation.storeId))) continue;
    if (query.fromDay !== undefined && operation.day < query.fromDay) continue;
    if (query.toDay !== undefined && operation.day > query.toDay) continue;
    if (query.source !== undefined && operation.source !== query.source) continue;
    if (query.ruleId !== undefined) {
      if (operation.type !== 'PURCHASE' || operation.ruleId !== query.ruleId) continue;
    }
    if (searchTokens.length > 0) {
      const haystack = operationHaystack(operation, storeNames);
      if (!searchTokens.every((token) => haystack.includes(token))) continue;
    }

    filtered.push(operation);
    if (operation.type === 'SALE') totals.revenue += operation.amount;
    else if (operation.type === 'PURCHASE') totals.purchases += operation.amount;
    else if (operation.type === 'EXPANSION') totals.investments += operation.amount;
    else totals.withdrawals += operation.amount;
  }

  filtered.sort((a, b) => compareOperations(a, b, query.sort ?? 'day-desc'));

  const page = normalizePositiveInt(query.page, 1);
  const pageSize = normalizePositiveInt(query.pageSize, 25);
  const start = (page - 1) * pageSize;

  return {
    rows: filtered.slice(start, start + pageSize),
    total: filtered.length,
    totals,
  };
}

// ── Дневные ряды ─────────────────────────────────────────────────────────────

export interface DailySeriesQuery {
  storeId?: string;
  /** Сколько последних завершённых дней вернуть (по умолчанию — все). */
  lastDays?: number;
}

export interface DailySeriesPoint {
  day: number;
  revenue: number;
  purchases: number;
  unitsSold: number;
  lostUnits: number;
  lostRevenue: number;
  receipts: number;
}

/**
 * Ряды по завершённым дням (то есть по записям dailyStats).
 * `lastDays` задаёт окно последних дней; отсутствующие дни заполняются нулями.
 * Пока день не прожит, ряд пуст. Несуществующий магазин даёт нулевые ряды.
 */
export function getDailySeries(state: GameState, query: DailySeriesQuery = {}): DailySeriesPoint[] {
  const stats = state.dailyStats.filter(
    (summary) => query.storeId === undefined || summary.storeId === query.storeId,
  );
  // Окно считается по всем завершённым дням, даже если у выбранного магазина нет итогов.
  const allStats = state.dailyStats;
  if (allStats.length === 0) {
    return [];
  }

  let maxDay = 0;
  let minDay = Number.POSITIVE_INFINITY;
  for (const summary of allStats) {
    if (summary.day > maxDay) maxDay = summary.day;
    if (summary.day < minDay) minDay = summary.day;
  }

  let span: number | null = null;
  if (query.lastDays !== undefined) {
    if (!Number.isFinite(query.lastDays) || query.lastDays < 1) {
      return [];
    }
    span = Math.trunc(query.lastDays);
  }
  const startDay = span === null ? minDay : Math.max(1, maxDay - span + 1);

  const purchasesByDay = new Map<number, number>();
  for (const operation of state.operations) {
    if (operation.type !== 'PURCHASE') continue;
    if (operation.day < startDay || operation.day > maxDay) continue;
    if (query.storeId !== undefined && operation.storeId !== query.storeId) continue;
    purchasesByDay.set(operation.day, (purchasesByDay.get(operation.day) ?? 0) + operation.amount);
  }

  const points: DailySeriesPoint[] = [];
  for (let day = startDay; day <= maxDay; day += 1) {
    const point: DailySeriesPoint = {
      day,
      revenue: 0,
      purchases: purchasesByDay.get(day) ?? 0,
      unitsSold: 0,
      lostUnits: 0,
      lostRevenue: 0,
      receipts: 0,
    };
    for (const summary of stats) {
      if (summary.day !== day) continue;
      point.revenue += summary.revenue;
      point.unitsSold += summary.unitsSold;
      point.lostUnits += summary.lostUnits;
      point.lostRevenue += summary.lostRevenue;
      point.receipts += summary.receipts;
    }
    points.push(point);
  }
  return points;
}

// ── Товары и магазин ─────────────────────────────────────────────────────────

export interface ProductRow {
  productId: ProductId;
  name: string;
  icon: string;
  category: ProductCategory;
  tier: ProductTier;
  available: boolean;
  stock: number;
  status: StockStatus;
  purchasePrice: number;
  price: number;
  margin: number;
  marginPercent: number;
  demandFactor: number;
  lastSignal: AdaptationEvent | null;
}

/** Все 9 товаров каталога для таблицы магазина: доступность, остаток, цена, маржа, коэффициент. */
export function getProductRows(state: GameState, storeId: string): ProductRow[] {
  const store = getStore(state, storeId);
  if (!store) {
    return [];
  }

  return PRODUCTS.map((product) => {
    const available = isProductAvailable(store.format, product.id);
    const stock = store.stock[product.id];
    const price = store.prices[product.id];
    const demandFactor = store.demandFactor[product.id];
    let lastSignal: AdaptationEvent | null = null;
    for (let index = state.adaptationEvents.length - 1; index >= 0; index -= 1) {
      const event = state.adaptationEvents[index];
      if (event && event.storeId === store.id && event.productId === product.id) {
        lastSignal = event;
        break;
      }
    }
    return {
      productId: product.id,
      name: product.name,
      icon: product.icon,
      category: product.category,
      tier: product.tier,
      available,
      stock,
      status: available ? getStockStatus(stock, product, demandFactor) : 'out',
      purchasePrice: product.cost,
      price,
      margin: getMargin(product, price),
      marginPercent: getMarginPercent(product, price),
      demandFactor,
      lastSignal,
    };
  });
}

/** Показатели шапки: касса, деньги у владельца, день, этап, число магазинов. */
export interface HeaderStats {
  cash: number;
  ownerWithdrawn: number;
  day: number;
  stage: BusinessStage;
  stageLabel: string;
  storesCount: number;
  maxStores: number;
}

export function getHeaderStats(state: GameState): HeaderStats {
  const stage = getBusinessStage(state);
  return {
    cash: state.cash,
    ownerWithdrawn: state.ownerWithdrawn,
    day: state.day,
    stage,
    stageLabel: STAGE_LABELS[stage],
    storesCount: state.stores.length,
    maxStores: MAX_STORES,
  };
}

/** Показатели текущего (ещё не прожитого) дня по магазину или по всему бизнесу. */
export interface TodayStats {
  day: number;
  storeId: string | null;
  revenue: number;
  purchases: number;
  withdrawals: number;
  receipts: number;
  stockValue: number;
}

function stockValueOfStore(store: Store): number {
  let value = 0;
  for (const product of PRODUCTS) {
    value += store.stock[product.id] * product.cost;
  }
  return value;
}

/**
 * Что уже произошло в текущем дне: ручные продажи и поставки, выводы (если
 * магазин не выбран) и стоимость остатков по закупочным ценам.
 */
export function getTodayStats(state: GameState, storeId?: string): TodayStats {
  const store = storeId === undefined ? undefined : getStore(state, storeId);
  let revenue = 0;
  let purchases = 0;
  let withdrawals = 0;
  let receipts = 0;

  for (const operation of state.operations) {
    if (operation.day !== state.day) continue;
    if (storeId !== undefined && operation.storeId !== storeId) continue;
    switch (operation.type) {
      case 'SALE':
        revenue += operation.amount;
        receipts += 1;
        break;
      case 'PURCHASE':
        purchases += operation.amount;
        break;
      case 'WITHDRAWAL':
        withdrawals += operation.amount;
        break;
      case 'EXPANSION':
        break;
    }
  }

  let stockValue = 0;
  if (storeId === undefined) {
    for (const candidate of state.stores) {
      stockValue += stockValueOfStore(candidate);
    }
  } else if (store) {
    stockValue = stockValueOfStore(store);
  }

  return {
    day: state.day,
    storeId: storeId ?? null,
    revenue,
    purchases,
    withdrawals,
    receipts,
    stockValue,
  };
}

/** Название формата магазина для интерфейса (реэкспорт из конфига). */
export { FORMAT_LABELS };
