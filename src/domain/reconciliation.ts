import { PRODUCT_CATALOG } from './config';
import { formatRub } from './money';
import { getStore } from './operations';
import { getAvailableProducts } from './products';
import { fail, ok } from './result';
import { getPeriodSummary } from './selectors';
import type { GameState, ProductId, Result } from './types';

/**
 * Сверка учёта: денежный мост, сверка показателей с журналом и сверка остатков.
 *
 * Все функции чистые и не доверяют состоянию на слово: касса и остатки
 * пересчитываются из операций, поэтому искусственное повреждение состояния
 * проявляется ненулевым расхождением.
 */

export interface ReconciliationPeriod {
  fromDay: number;
  toDay: number;
}

export interface EffectivePeriod {
  fromDay: number;
  toDay: number;
}

/**
 * Проверяет период и обрезает будущие дни до текущего дня игры.
 * Ошибка `INVALID_PERIOD`: нецелые/неположительные дни, fromDay > toDay,
 * либо период целиком лежит в будущем.
 */
export function normalizePeriod(
  state: GameState,
  period: ReconciliationPeriod,
): Result<EffectivePeriod> {
  if (!period || typeof period !== 'object') {
    return fail('INVALID_PERIOD', 'Не задан период сверки.');
  }
  const { fromDay, toDay } = period;
  if (!Number.isInteger(fromDay) || !Number.isInteger(toDay) || fromDay < 1 || toDay < 1) {
    return fail('INVALID_PERIOD', 'Дни периода должны быть целыми числами не меньше 1.', {
      fromDay: Number.isFinite(fromDay) ? fromDay : 'NaN',
      toDay: Number.isFinite(toDay) ? toDay : 'NaN',
    });
  }
  if (fromDay > toDay) {
    return fail(
      'INVALID_PERIOD',
      `Период пуст: день начала (${fromDay}) больше дня окончания (${toDay}).`,
      { fromDay, toDay },
    );
  }
  const effectiveToDay = Math.min(toDay, state.day);
  if (fromDay > effectiveToDay) {
    return fail(
      'INVALID_PERIOD',
      `Период начинается с будущего дня ${fromDay}: сейчас идёт день ${state.day}.`,
      { fromDay, currentDay: state.day },
    );
  }
  return ok({ fromDay, toDay: effectiveToDay });
}

// ── Восстановление кассы и остатков на конец дня ─────────────────────────────

/**
 * Касса на конец дня `endOfDay`:
 * `state.cash − Σ cashDelta операций с day > endOfDay`.
 * Для endOfDay < 1 или NaN — стартовая касса, для endOfDay ≥ текущего дня — state.cash.
 */
export function cashAt(state: GameState, endOfDay: number): number {
  if (Number.isNaN(endOfDay) || endOfDay < 1) {
    return state.initialCash;
  }
  if (endOfDay >= state.day) {
    return state.cash;
  }
  let cash = state.cash;
  for (const operation of state.operations) {
    if (operation.day > endOfDay) {
      cash -= operation.cashDelta;
    }
  }
  return cash;
}

function stockDeltaForProduct(
  operation: GameState['operations'][number],
  productId: ProductId,
): number {
  if (operation.type !== 'PURCHASE' && operation.type !== 'SALE') {
    return 0;
  }
  const sign = operation.type === 'PURCHASE' ? 1 : -1;
  let delta = 0;
  for (const item of operation.items) {
    if (item.productId === productId) {
      delta += sign * item.qty;
    }
  }
  return delta;
}

/**
 * Остаток товара на конец дня `endOfDay`:
 * `текущий остаток − Σ stockDelta операций с day > endOfDay`.
 * Для несуществующего магазина или товара возвращает 0.
 */
export function stockAt(
  state: GameState,
  storeId: string,
  productId: ProductId,
  endOfDay: number,
): number {
  const store = getStore(state, storeId);
  if (!store || !PRODUCT_CATALOG[productId]) {
    return 0;
  }
  const currentStock = store.stock[productId] ?? 0;
  if (!Number.isFinite(endOfDay) || endOfDay >= state.day) {
    return currentStock;
  }

  let futureDelta = 0;
  for (const operation of state.operations) {
    if (operation.day <= endOfDay || operation.storeId !== storeId) continue;
    futureDelta += stockDeltaForProduct(operation, productId);
  }
  return currentStock - futureDelta;
}

// ── Денежный мост ────────────────────────────────────────────────────────────

export interface CashBridge {
  fromDay: number;
  toDay: number;
  cashStart: number;
  revenue: number;
  purchases: number;
  investments: number;
  withdrawals: number;
  calculatedEnd: number;
  actualEnd: number;
  /** actualEnd − calculatedEnd; в норме 0. */
  discrepancy: number;
  /** Цепочка cashBefore/cashAfter по всему журналу сходится. */
  chainOk: boolean;
  chainErrors: string[];
  ok: boolean;
}

/** Проверяет цепочку кассы по журналу: от initialCash через все операции к state.cash. */
export function checkCashChain(state: GameState): string[] {
  const errors: string[] = [];
  let expectedCash = state.initialCash;

  state.operations.forEach((operation, index) => {
    const expectedSeq = index + 1;
    if (operation.seq !== expectedSeq) {
      errors.push(
        `Операция ${operation.id}: порядковый номер ${operation.seq}, ожидался ${expectedSeq}.`,
      );
    }
    if (operation.cashBefore !== expectedCash) {
      errors.push(
        `Операция ${operation.id}: касса до операции ${formatRub(operation.cashBefore)}, ожидалась ${formatRub(expectedCash)}.`,
      );
    }
    if (operation.cashAfter !== operation.cashBefore + operation.cashDelta) {
      errors.push(
        `Операция ${operation.id}: касса после (${formatRub(operation.cashAfter)}) не равна кассе до (${formatRub(operation.cashBefore)}) плюс изменение (${formatRub(operation.cashDelta)}).`,
      );
    }
    if (operation.cashAfter < 0) {
      errors.push(`Операция ${operation.id}: касса после операции отрицательна.`);
    }
    expectedCash = operation.cashAfter;
  });

  if (expectedCash !== state.cash) {
    errors.push(
      `Касса состояния ${formatRub(state.cash)} не совпадает с кассой после последней операции ${formatRub(expectedCash)}.`,
    );
  }
  return errors;
}

/**
 * Денежный мост за период (весь бизнес, касса общая):
 * `cashStart + выручка − закупки − инвестиции − выводы = calculatedEnd`,
 * `discrepancy = actualEnd − calculatedEnd`.
 */
export function getCashBridge(state: GameState, period: ReconciliationPeriod): Result<CashBridge> {
  const normalized = normalizePeriod(state, period);
  if (!normalized.ok) {
    return normalized;
  }
  const { fromDay, toDay } = normalized.value;

  let revenue = 0;
  let purchases = 0;
  let investments = 0;
  let withdrawals = 0;
  for (const operation of state.operations) {
    if (operation.day < fromDay || operation.day > toDay) continue;
    switch (operation.type) {
      case 'SALE':
        revenue += operation.amount;
        break;
      case 'PURCHASE':
        purchases += operation.amount;
        break;
      case 'EXPANSION':
        investments += operation.amount;
        break;
      case 'WITHDRAWAL':
        withdrawals += operation.amount;
        break;
    }
  }

  const cashStart = cashAt(state, fromDay - 1);
  const actualEnd = cashAt(state, toDay);
  const calculatedEnd = cashStart + revenue - purchases - investments - withdrawals;
  const discrepancy = actualEnd - calculatedEnd;
  const chainErrors = checkCashChain(state);
  const chainOk = chainErrors.length === 0;

  return ok({
    fromDay,
    toDay,
    cashStart,
    revenue,
    purchases,
    investments,
    withdrawals,
    calculatedEnd,
    actualEnd,
    discrepancy,
    chainOk,
    chainErrors,
    ok: discrepancy === 0 && chainOk,
  });
}

// ── Сверка показателей с журналом ────────────────────────────────────────────

export type LedgerRowKey = 'revenue' | 'purchases' | 'investments' | 'withdrawals' | 'operations';

export interface LedgerRow {
  key: LedgerRowKey;
  label: string;
  /** Значение по сводке (getPeriodSummary). */
  summary: number;
  /** Значение, посчитанное напрямую по операциям журнала. */
  operations: number;
  /** summary − operations; в норме 0. */
  discrepancy: number;
  ok: boolean;
}

export interface LedgerCrossCheck {
  fromDay: number;
  toDay: number;
  storeId: string | null;
  rows: LedgerRow[];
  ok: boolean;
}

function makeLedgerRow(
  key: LedgerRowKey,
  label: string,
  summary: number,
  operations: number,
): LedgerRow {
  const discrepancy = summary - operations;
  return { key, label, summary, operations, discrepancy, ok: discrepancy === 0 };
}

/**
 * Сверяет показатели периода по сводке с суммами непосредственно по журналу.
 * При указании storeId учитываются только операции этого магазина (выводы
 * владельцу к магазинам не привязаны и в его охвате равны нулю).
 */
export function getLedgerCrossCheck(
  state: GameState,
  period: ReconciliationPeriod,
  storeId?: string,
): Result<LedgerCrossCheck> {
  const normalized = normalizePeriod(state, period);
  if (!normalized.ok) {
    return normalized;
  }
  const { fromDay, toDay } = normalized.value;

  const summary = getPeriodSummary(state, {
    fromDay,
    toDay,
    ...(storeId !== undefined ? { storeId } : {}),
  });

  let revenue = 0;
  let purchases = 0;
  let investments = 0;
  let withdrawals = 0;
  let operationsCount = 0;

  for (const operation of state.operations) {
    if (operation.day < fromDay || operation.day > toDay) continue;
    if (storeId !== undefined && operation.storeId !== storeId) continue;
    operationsCount += 1;
    switch (operation.type) {
      case 'SALE':
        revenue += operation.amount;
        break;
      case 'PURCHASE':
        purchases += operation.amount;
        break;
      case 'EXPANSION':
        investments += operation.amount;
        break;
      case 'WITHDRAWAL':
        withdrawals += operation.amount;
        break;
    }
  }

  const rows: LedgerRow[] = [
    makeLedgerRow('revenue', 'Выручка', summary.revenue, revenue),
    makeLedgerRow('purchases', 'Расходы на закупку', summary.purchases, purchases),
    makeLedgerRow('investments', 'Инвестиции в развитие', summary.investments, investments),
    makeLedgerRow('withdrawals', 'Вывод владельцу', summary.withdrawals, withdrawals),
    makeLedgerRow('operations', 'Количество операций', summary.operationsCount, operationsCount),
  ];

  return ok({
    fromDay,
    toDay,
    storeId: storeId ?? null,
    rows,
    ok: rows.every((row) => row.ok),
  });
}

// ── Сверка остатков ──────────────────────────────────────────────────────────

export interface StockReconciliationQuery extends ReconciliationPeriod {
  storeId?: string;
  productId?: ProductId;
}

export interface StockReconciliationRow {
  storeId: string;
  storeName: string;
  productId: ProductId;
  productName: string;
  /** Остаток на начало периода по журналу (все магазины открываются с нулём). */
  stockStart: number;
  /** Приход за период (закупки), шт. */
  purchased: number;
  /** Расход за период (продажи), шт. */
  sold: number;
  /** stockStart + purchased − sold. */
  calculatedEnd: number;
  /** Фактический остаток на конец периода (из состояния). */
  actualEnd: number;
  /** actualEnd − calculatedEnd; в норме 0. */
  discrepancy: number;
  ok: boolean;
}

export interface StockReconciliation {
  fromDay: number;
  toDay: number;
  storeId: string | null;
  productId: ProductId | null;
  rows: StockReconciliationRow[];
  ok: boolean;
}

interface StockAccumulator {
  before: number;
  purchased: number;
  sold: number;
}

/**
 * Сверка остатков по каждому магазину и доступному товару.
 *
 * Начальный остаток в игре всегда 0 (ларёк и новые точки открываются пустыми),
 * поэтому остаток на начало периода восстанавливается как сумма движений
 * журнала до fromDay. Это позволяет заметить расхождение, даже если в самом
 * состоянии остаток подменён: фактический остаток берётся из состояния,
 * а расчётный — из журнала.
 */
export function getStockReconciliation(
  state: GameState,
  query: StockReconciliationQuery,
): Result<StockReconciliation> {
  const normalized = normalizePeriod(state, query);
  if (!normalized.ok) {
    return normalized;
  }
  const { fromDay, toDay } = normalized.value;
  const { storeId, productId } = query;

  const stores = state.stores.filter((store) => storeId === undefined || store.id === storeId);
  const storeIdsInScope = new Set(stores.map((store) => store.id));
  const pairKey = (sid: string, pid: ProductId): string => `${sid}\u0000${pid}`;

  const periodByPair = new Map<string, StockAccumulator>();
  const futureByPair = new Map<string, number>();

  for (const operation of state.operations) {
    if (operation.type !== 'PURCHASE' && operation.type !== 'SALE') continue;
    if (operation.storeId === null || !storeIdsInScope.has(operation.storeId)) continue;
    const sign = operation.type === 'PURCHASE' ? 1 : -1;
    for (const item of operation.items) {
      const key = pairKey(operation.storeId, item.productId);
      if (operation.day < fromDay) {
        const entry = periodByPair.get(key) ?? { before: 0, purchased: 0, sold: 0 };
        entry.before += sign * item.qty;
        periodByPair.set(key, entry);
      } else if (operation.day <= toDay) {
        const entry = periodByPair.get(key) ?? { before: 0, purchased: 0, sold: 0 };
        if (operation.type === 'PURCHASE') entry.purchased += item.qty;
        else entry.sold += item.qty;
        periodByPair.set(key, entry);
      } else {
        futureByPair.set(key, (futureByPair.get(key) ?? 0) + sign * item.qty);
      }
    }
  }

  const rows: StockReconciliationRow[] = [];
  for (const store of stores) {
    const products = getAvailableProducts(store.format).filter(
      (product) => productId === undefined || product.id === productId,
    );
    for (const product of products) {
      const key = pairKey(store.id, product.id);
      const entry = periodByPair.get(key) ?? { before: 0, purchased: 0, sold: 0 };
      const futureDelta = futureByPair.get(key) ?? 0;
      const calculatedEnd = entry.before + entry.purchased - entry.sold;
      const actualEnd = (store.stock[product.id] ?? 0) - futureDelta;
      const discrepancy = actualEnd - calculatedEnd;
      rows.push({
        storeId: store.id,
        storeName: store.name,
        productId: product.id,
        productName: product.name,
        stockStart: entry.before,
        purchased: entry.purchased,
        sold: entry.sold,
        calculatedEnd,
        actualEnd,
        discrepancy,
        ok: discrepancy === 0 && actualEnd >= 0,
      });
    }
  }

  return ok({
    fromDay,
    toDay,
    storeId: storeId ?? null,
    productId: productId ?? null,
    rows,
    ok: rows.every((row) => row.ok),
  });
}

// ── Сводная сверка ───────────────────────────────────────────────────────────

export interface OwnerReconciliation {
  /** Сколько выведено владельцу за период (по всему бизнесу). */
  period: number;
  /** Сколько всего у владельца (state.ownerWithdrawn). */
  total: number;
}

export interface Reconciliation {
  fromDay: number;
  toDay: number;
  storeId: string | null;
  overallOk: boolean;
  cashBridge: CashBridge;
  crossCheck: LedgerCrossCheck;
  stock: StockReconciliation;
  owner: OwnerReconciliation;
}

/**
 * Полная сверка периода: денежный мост (общий для бизнеса), сверка показателей
 * с журналом и остатков (с учётом storeId), деньги владельца.
 */
export function getReconciliation(
  state: GameState,
  period: ReconciliationPeriod,
  storeId?: string,
): Result<Reconciliation> {
  const normalized = normalizePeriod(state, period);
  if (!normalized.ok) {
    return normalized;
  }
  const { fromDay, toDay } = normalized.value;

  const cashBridge = getCashBridge(state, { fromDay, toDay });
  if (!cashBridge.ok) return cashBridge;
  const crossCheck = getLedgerCrossCheck(state, { fromDay, toDay }, storeId);
  if (!crossCheck.ok) return crossCheck;
  const stock = getStockReconciliation(state, {
    fromDay,
    toDay,
    ...(storeId !== undefined ? { storeId } : {}),
  });
  if (!stock.ok) return stock;

  const ownerPeriod = getPeriodSummary(state, { fromDay, toDay }).ownerWithdrawnPeriod;

  return ok({
    fromDay,
    toDay,
    storeId: storeId ?? null,
    overallOk: cashBridge.value.ok && crossCheck.value.ok && stock.value.ok,
    cashBridge: cashBridge.value,
    crossCheck: crossCheck.value,
    stock: stock.value,
    owner: {
      period: ownerPeriod,
      total: state.ownerWithdrawn,
    },
  });
}
