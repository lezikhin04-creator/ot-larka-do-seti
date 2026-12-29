import { BULK_MAX_DAYS, BULK_MIN_DAYS } from './config';
import { playDay } from './day';
import { getAvailableProducts } from './products';
import { fail, ok } from './result';
import type {
  AdaptationChange,
  AdaptationEvent,
  BulkReport,
  GameState,
  Operation,
  Result,
} from './types';

/**
 * Массовая генерация N игровых дней (1 ≤ N ≤ 30).
 *
 * Каждый день — обычный playDay со всеми правилами (автоматизация утром,
 * продажи, адаптация вечером). Состояние коммитится один раз: функция чистая
 * и возвращает итоговое состояние вместе с агрегированным отчётом.
 */

export interface PlayDaysSuccess {
  state: GameState;
  report: BulkReport;
}

const EPSILON = 1e-9;

function buildAdaptationChanges(
  initial: GameState,
  final: GameState,
  direction: 'growth' | 'decline',
): AdaptationChange[] {
  const initialStores = new Map(initial.stores.map((store) => [store.id, store]));
  const changes: AdaptationChange[] = [];

  for (const store of final.stores) {
    const initialStore = initialStores.get(store.id);
    for (const product of getAvailableProducts(store.format)) {
      const factorBefore =
        initialStore?.demandFactor[product.id] ?? initial.config.adaptation.initial;
      const factorAfter = store.demandFactor[product.id] ?? initial.config.adaptation.initial;
      const delta = factorAfter - factorBefore;
      if (direction === 'growth' && delta <= EPSILON) continue;
      if (direction === 'decline' && delta >= -EPSILON) continue;
      changes.push({
        storeId: store.id,
        productId: product.id,
        factorBefore,
        factorAfter,
        delta,
      });
    }
  }

  changes.sort((a, b) => {
    const diff = Math.abs(b.delta) - Math.abs(a.delta);
    if (diff !== 0) return diff;
    if (a.storeId !== b.storeId) return a.storeId < b.storeId ? -1 : 1;
    return a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0;
  });
  return changes.slice(0, 5);
}

/**
 * Проживает `days` дней подряд.
 * Ошибка `INVALID_DAYS` — если days не целое число от 1 до 30; состояние не меняется.
 */
export function playDays(state: GameState, days: number): Result<PlayDaysSuccess> {
  if (
    typeof days !== 'number' ||
    !Number.isInteger(days) ||
    days < BULK_MIN_DAYS ||
    days > BULK_MAX_DAYS
  ) {
    return fail(
      'INVALID_DAYS',
      `За один раз можно прожить от ${BULK_MIN_DAYS} до ${BULK_MAX_DAYS} дней: укажите целое число дней.`,
      { min: BULK_MIN_DAYS, max: BULK_MAX_DAYS },
    );
  }

  const fromDay = state.day;
  const initialOperations = state.operations.length;
  const initialStats = state.dailyStats.length;
  const initialAutoEvents = state.automationEvents.length;
  const collectedAdaptationEvents: AdaptationEvent[] = [];

  let current = state;
  let emptyDays = 0;

  for (let index = 0; index < days; index += 1) {
    const playedDay = current.day;
    const next = playDay(current);
    const addedOperations = next.operations.length - current.operations.length;
    const addedAutoEvents = next.automationEvents.length - current.automationEvents.length;
    let addedReceipts = 0;
    for (
      let statIndex = current.dailyStats.length;
      statIndex < next.dailyStats.length;
      statIndex += 1
    ) {
      addedReceipts += next.dailyStats[statIndex]?.receipts ?? 0;
    }
    if (addedOperations === 0 && addedAutoEvents === 0 && addedReceipts === 0) {
      emptyDays += 1;
    }

    // События адаптации могли вытеснить старые из буфера; за один день их
    // заведомо меньше 500, поэтому собираем события текущего дня сразу.
    for (const event of next.adaptationEvents) {
      if (event.day === playedDay) {
        collectedAdaptationEvents.push(event);
      }
    }
    current = next;
  }

  const newOperations: Operation[] = current.operations.slice(initialOperations);
  const newAutoEvents = current.automationEvents.slice(initialAutoEvents);
  const newStats = current.dailyStats.slice(initialStats);

  let revenue = 0;
  let purchases = 0;
  let expansion = 0;
  let withdrawals = 0;
  let purchaseCount = 0;
  let saleCount = 0;
  let withdrawalCount = 0;
  let expansionCount = 0;
  for (const operation of newOperations) {
    switch (operation.type) {
      case 'PURCHASE':
        purchases += operation.amount;
        purchaseCount += 1;
        break;
      case 'SALE':
        revenue += operation.amount;
        saleCount += 1;
        break;
      case 'WITHDRAWAL':
        withdrawals += operation.amount;
        withdrawalCount += 1;
        break;
      case 'EXPANSION':
        expansion += operation.amount;
        expansionCount += 1;
        break;
    }
  }

  let receipts = 0;
  let unitsSold = 0;
  let lostUnits = 0;
  let lostRevenue = 0;
  for (const summary of newStats) {
    receipts += summary.receipts;
    unitsSold += summary.unitsSold;
    lostUnits += summary.lostUnits;
    lostRevenue += summary.lostRevenue;
  }

  let executed = 0;
  let skipped = 0;
  let skippedInsufficientFunds = 0;
  let purchasedAmount = 0;
  for (const event of newAutoEvents) {
    if (event.status === 'executed') {
      executed += 1;
      purchasedAmount += event.cost;
    } else {
      skipped += 1;
      skippedInsufficientFunds += 1;
    }
  }

  let adaptationUpdates = 0;
  let adaptationCensored = 0;
  for (const event of collectedAdaptationEvents) {
    if (event.censored) adaptationCensored += 1;
    else adaptationUpdates += 1;
  }

  const report: BulkReport = {
    fromDay,
    toDay: fromDay + days - 1,
    daysPlayed: days,
    operationsCreated: {
      purchase: purchaseCount,
      sale: saleCount,
      withdrawal: withdrawalCount,
      expansion: expansionCount,
    },
    revenue,
    purchases,
    expansion,
    withdrawals,
    operatingResult: revenue - purchases,
    cashStart: state.cash,
    cashEnd: current.cash,
    receipts,
    unitsSold,
    lostUnits,
    lostRevenue,
    automation: {
      executed,
      skipped,
      skippedInsufficientFunds,
      purchasedAmount,
    },
    adaptation: {
      updates: adaptationUpdates,
      censored: adaptationCensored,
      topGrowth: buildAdaptationChanges(state, current, 'growth'),
      topDecline: buildAdaptationChanges(state, current, 'decline'),
    },
    emptyDays,
  };

  return ok({ state: current, report });
}
