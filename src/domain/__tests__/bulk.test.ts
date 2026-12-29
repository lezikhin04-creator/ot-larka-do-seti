import { describe, expect, it } from 'vitest';
import { addRule } from '../automation';
import { playDays } from '../bulk';
import { BULK_MAX_DAYS, BULK_MIN_DAYS, PRODUCT_CATALOG } from '../config';
import { playDay } from '../day';
import { createNewGame } from '../newGame';
import { purchase } from '../purchases';
import { getStockReconciliation } from '../reconciliation';
import type { GameState, ProductId } from '../types';
import { basePrices, createTestState, createTestStore, productMap } from './fixtures';

const FIXED_DATE = new Date('2026-01-05T09:00:00.000Z');

/** Валидный старт из новой игры: полки заполнены реальной закупкой (учёт сходится). */
function boughtStall(seed: number, qty = 50): GameState {
  const start = createNewGame(seed, FIXED_DATE);
  const result = purchase(start, {
    storeId: start.stores[0]!.id,
    items: [
      { productId: 'water', qty },
      { productId: 'bread', qty },
      { productId: 'chocolate', qty },
      { productId: 'chips', qty },
    ],
    source: 'manual',
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.state;
}

function stockedStall(overrides: Partial<GameState> = {}): GameState {
  return createTestState({
    cash: 5000,
    initialCash: 5000,
    rngState: 42,
    stores: [
      createTestStore({
        stock: { ...productMap(0), water: 50, bread: 50, chocolate: 50, chips: 50 },
        prices: basePrices(),
      }),
    ],
    ...overrides,
  });
}

function productSum(state: GameState, productId: ProductId): number {
  let total = 0;
  for (const operation of state.operations) {
    if (operation.type === 'PURCHASE') {
      for (const item of operation.items) {
        if (item.productId === productId) total += item.qty;
      }
    }
  }
  return total;
}

describe('playDays: проверка аргумента', () => {
  it.each([0, -1, 31, 100, 1.5, 2.0001, Number.NaN, Number.POSITIVE_INFINITY, '3'])(
    'отклоняет days = %p с кодом INVALID_DAYS и не трогает состояние',
    (days) => {
      const state = stockedStall();
      const snapshot = structuredClone(state);
      const result = playDays(state, days as number);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_DAYS');
        expect(result.error.message).toContain('от 1 до 30');
        expect(result.error.details).toEqual({ min: BULK_MIN_DAYS, max: BULK_MAX_DAYS });
      }
      expect(state).toEqual(snapshot);
    },
  );

  it('границы диапазона: 1 и 30 дней допустимы', () => {
    expect(BULK_MIN_DAYS).toBe(1);
    expect(BULK_MAX_DAYS).toBe(30);
    const state = stockedStall();
    const one = playDays(state, 1);
    expect(one.ok).toBe(true);
    if (one.ok) {
      expect(one.value.report.daysPlayed).toBe(1);
      expect(one.value.report.fromDay).toBe(1);
      expect(one.value.report.toDay).toBe(1);
      expect(one.value.state.day).toBe(2);
    }
    const thirty = playDays(state, 30);
    expect(thirty.ok).toBe(true);
    if (thirty.ok) {
      expect(thirty.value.report.daysPlayed).toBe(30);
      expect(thirty.value.report.fromDay).toBe(1);
      expect(thirty.value.report.toDay).toBe(30);
      expect(thirty.value.state.day).toBe(31);
      expect(thirty.value.state.dailyStats).toHaveLength(30);
    }
  });
});

describe('playDays: эквивалентность последовательным playDay', () => {
  it.each([1, 2, 7, 30])('N = %i: состояние совпадает с N вызовами playDay', (days) => {
    const start = stockedStall();
    const bulk = playDays(start, days);
    expect(bulk.ok).toBe(true);
    if (!bulk.ok) return;

    let sequential = start;
    for (let index = 0; index < days; index += 1) {
      sequential = playDay(sequential);
    }
    expect(bulk.value.state).toEqual(sequential);
    expect(start).toEqual(stockedStall());
  });

  it('с автоматизацией и разными магазинами результат тоже совпадает', () => {
    let start = createTestState({
      cash: 3000,
      initialCash: 3000,
      rngState: 99,
      stores: [
        createTestStore({
          id: 'store-1',
          format: 'stall',
          stock: { ...productMap(0), water: 3 },
        }),
        createTestStore({
          id: 'store-2',
          name: 'Второй',
          format: 'shop',
          stock: { ...productMap(0), milk: 4, coffee: 2 },
        }),
      ],
      activeStoreId: 'store-1',
      milestones: { shopDay: 2, networkDay: 2, thirdStoreDay: null },
      nextIds: { operation: 1, rule: 1, automationEvent: 1, store: 3 },
    });
    const ruleA = addRule(start, {
      storeId: 'store-1',
      productId: 'water',
      threshold: 2,
      targetStock: 8,
    });
    expect(ruleA.ok).toBe(true);
    if (!ruleA.ok) return;
    start = ruleA.value.state;
    const ruleB = addRule(start, {
      storeId: 'store-2',
      productId: 'milk',
      threshold: 1,
      targetStock: 6,
    });
    expect(ruleB.ok).toBe(true);
    if (!ruleB.ok) return;
    start = ruleB.value.state;

    const bulk = playDays(start, 6);
    expect(bulk.ok).toBe(true);
    if (!bulk.ok) return;
    let sequential = start;
    for (let index = 0; index < 6; index += 1) sequential = playDay(sequential);
    expect(bulk.value.state).toEqual(sequential);
    expect(bulk.value.report.automation.executed).toBeGreaterThan(0);
  });
});

describe('playDays: отчёт массового прогона', () => {
  it('сходится с журналом операций, итогами дней и денежным мостом', () => {
    const start = boughtStall(7);
    const result = playDays(start, 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state, report } = result.value;

    expect(report.fromDay).toBe(1);
    expect(report.toDay).toBe(5);
    expect(report.daysPlayed).toBe(5);
    expect(report.cashStart).toBe(start.cash);
    expect(report.cashEnd).toBe(state.cash);

    const newOperations = state.operations.slice(start.operations.length);
    const countByType = { PURCHASE: 0, SALE: 0, WITHDRAWAL: 0, EXPANSION: 0 };
    let revenue = 0;
    let purchases = 0;
    for (const operation of newOperations) {
      countByType[operation.type] += 1;
      if (operation.type === 'SALE') revenue += operation.amount;
      if (operation.type === 'PURCHASE') purchases += operation.amount;
    }
    expect(report.operationsCreated).toEqual({
      purchase: countByType.PURCHASE,
      sale: countByType.SALE,
      withdrawal: countByType.WITHDRAWAL,
      expansion: countByType.EXPANSION,
    });
    expect(report.operationsCreated.sale).toBeGreaterThan(0);
    expect(report.operationsCreated.withdrawal).toBe(0);
    expect(report.operationsCreated.expansion).toBe(0);
    expect(report.revenue).toBe(revenue);
    expect(report.purchases).toBe(purchases);
    expect(report.expansion).toBe(0);
    expect(report.withdrawals).toBe(0);
    expect(report.operatingResult).toBe(revenue - purchases);

    // Денежный мост отчёта.
    expect(
      report.cashStart + report.revenue - report.purchases - report.expansion - report.withdrawals,
    ).toBe(report.cashEnd);

    // Итоги дней.
    const newStats = state.dailyStats.slice(start.dailyStats.length);
    expect(newStats).toHaveLength(5);
    const sum = (pick: (summary: (typeof newStats)[number]) => number): number =>
      newStats.reduce((total, summary) => total + pick(summary), 0);
    expect(report.receipts).toBe(sum((summary) => summary.receipts));
    expect(report.unitsSold).toBe(sum((summary) => summary.unitsSold));
    expect(report.lostUnits).toBe(sum((summary) => summary.lostUnits));
    expect(report.lostRevenue).toBe(sum((summary) => summary.lostRevenue));

    // Деньги в операциях совпадают с итогами продаж.
    const saleOperations = newOperations.filter((operation) => operation.type === 'SALE');
    const unitsInSales = saleOperations.reduce(
      (total, operation) => total + operation.items.reduce((qty, item) => qty + item.qty, 0),
      0,
    );
    expect(report.unitsSold).toBe(unitsInSales);

    // Сверка остатков на итоговом состоянии подтверждает целостность.
    const stock = getStockReconciliation(state, { fromDay: 1, toDay: 5 });
    expect(stock.ok).toBe(true);
    if (stock.ok) expect(stock.value.ok).toBe(true);

    // Сохранение итогового состояния валидно.
    expect(state.day).toBe(6);
    expect(state.operations).toHaveLength(start.operations.length + newOperations.length);
  });

  it('учитывает автоматизацию: исполненные и пропущенные из-за нехватки денег', () => {
    // Кассы 30 ₽ хватает только на 1 воду (20 ₽), но не на 5 шт (100 ₽).
    let start = createTestState({
      cash: 30,
      initialCash: 30,
      rngState: 3,
      stores: [createTestStore({ stock: productMap(0) })],
    });
    const added = addRule(start, {
      storeId: 'store-1',
      productId: 'water',
      threshold: 0,
      targetStock: 5,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    start = added.value.state;

    const first = playDays(start, 1);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.report.automation).toEqual({
      executed: 0,
      skipped: 1,
      skippedInsufficientFunds: 1,
      purchasedAmount: 0,
    });
    expect(first.value.report.purchases).toBe(0);
    expect(first.value.state.operations).toHaveLength(0);

    // Второй день: в кассе всё ещё 30 ₽ → снова пропуск.
    const second = playDays(first.value.state, 1);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.report.automation.skipped).toBe(1);
    expect(second.value.report.automation.executed).toBe(0);
  });

  it('исполненная автоматизация попадает в purchases, purchasedAmount и operationsCreated.purchase', () => {
    let start = createTestState({
      cash: 1000,
      initialCash: 1000,
      rngState: 5,
      stores: [
        createTestStore({
          stock: { ...productMap(0), water: 2 },
          prices: basePrices(),
        }),
      ],
    });
    // Цена выше базовой, чтобы после продаж кассы хватило на автозакупку.
    start = {
      ...start,
      stores: [{ ...start.stores[0]!, prices: { ...start.stores[0]!.prices, water: 60 } }],
    };
    const added = addRule(start, {
      storeId: 'store-1',
      productId: 'water',
      threshold: 2,
      targetStock: 5,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    start = added.value.state;

    const result = playDays(start, 2);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { report, state } = result.value;
    // В первый день правило срабатывает утром: остаток 2 ≤ порога 2 → докупка 3 шт по 20 = 60.
    expect(report.automation.executed).toBeGreaterThan(0);
    const executedCost = state.automationEvents
      .filter((event) => event.day <= 2 && event.status === 'executed')
      .reduce((total, event) => total + event.cost, 0);
    expect(report.automation.purchasedAmount).toBe(executedCost);
    expect(report.automation.skipped).toBe(
      state.automationEvents.filter((event) => event.day <= 2 && event.status !== 'executed')
        .length,
    );
    expect(report.purchases).toBeGreaterThan(0);
    expect(report.operationsCreated.purchase).toBe(
      state.operations.filter((operation) => operation.type === 'PURCHASE').length,
    );
    // Автозакупки — ровно на purchasedAmount.
    const autoPurchases = state.operations.filter(
      (operation) => operation.type === 'PURCHASE' && operation.source === 'auto',
    );
    const autoSum = autoPurchases.reduce(
      (total, operation) => total + (operation.type === 'PURCHASE' ? operation.amount : 0),
      0,
    );
    expect(report.automation.purchasedAmount).toBeGreaterThan(0);
    expect(report.automation.executed).toBe(autoPurchases.length);
    expect(autoSum).toBeGreaterThan(0);
    expect(autoSum).toBeLessThanOrEqual(report.purchases);
    expect(productSum(state, 'water')).toBeGreaterThan(0);
  });

  it('emptyDays считает дни без операций, событий автоматизации и чеков', () => {
    const empty = createTestState({ rngState: 1 });
    const result = playDays(empty, 4);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.report.emptyDays).toBe(4);
    expect(result.value.report.revenue).toBe(0);
    expect(result.value.report.purchases).toBe(0);
    expect(result.value.report.operationsCreated).toEqual({
      purchase: 0,
      sale: 0,
      withdrawal: 0,
      expansion: 0,
    });
    expect(result.value.report.cashEnd).toBe(empty.cash);

    // Адаптация на пустом ларьке: все дни цензурированы (нулевой остаток).
    expect(result.value.report.adaptation.updates).toBe(0);
    expect(result.value.report.adaptation.censored).toBe(4 * 4);
    expect(result.value.report.adaptation.topGrowth).toEqual([]);
    expect(result.value.report.adaptation.topDecline).toEqual([]);
    expect(result.value.state.adaptationEvents).toHaveLength(16);

    // С товаром дни с продажами не считаются пустыми.
    const stocked = stockedStall();
    const busy = playDays(stocked, 4);
    expect(busy.ok).toBe(true);
    if (busy.ok) {
      expect(busy.value.report.emptyDays).toBeLessThan(4);
      expect(busy.value.report.receipts).toBeGreaterThan(0);
    }
  });

  it('адаптация: счётчики, топ роста и падения согласованы с начальным и итоговым состоянием', () => {
    const start = stockedStall({ rngState: 11 });
    const result = playDays(start, 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state, report } = result.value;

    expect(report.adaptation.updates + report.adaptation.censored).toBe(5 * 4);
    expect(report.adaptation.updates).toBeGreaterThan(0);
    expect(report.adaptation.topGrowth.length).toBeLessThanOrEqual(5);
    expect(report.adaptation.topDecline.length).toBeLessThanOrEqual(5);
    expect(
      report.adaptation.topGrowth.length + report.adaptation.topDecline.length,
    ).toBeGreaterThan(0);

    const initialStore = start.stores[0]!;
    const finalStore = state.stores[0]!;
    for (const change of [...report.adaptation.topGrowth, ...report.adaptation.topDecline]) {
      expect(change.storeId).toBe('store-1');
      expect(change.factorBefore).toBe(initialStore.demandFactor[change.productId]);
      expect(change.factorAfter).toBe(finalStore.demandFactor[change.productId]);
      expect(change.delta).toBeCloseTo(change.factorAfter - change.factorBefore, 12);
    }
    for (const change of report.adaptation.topGrowth) {
      expect(change.delta).toBeGreaterThan(0);
    }
    for (const change of report.adaptation.topDecline) {
      expect(change.delta).toBeLessThan(0);
    }
    for (const list of [report.adaptation.topGrowth, report.adaptation.topDecline]) {
      for (let index = 1; index < list.length; index += 1) {
        expect(Math.abs(list[index - 1]!.delta)).toBeGreaterThanOrEqual(
          Math.abs(list[index]!.delta),
        );
      }
    }
  });

  it('работает на состоянии из новой игры', () => {
    const start = createNewGame(2026, FIXED_DATE);
    const result = playDays(start, 3);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state.day).toBe(4);
    expect(result.value.state.createdAt).toBe(FIXED_DATE.toISOString());
    expect(result.value.report.cashEnd).toBe(result.value.state.cash);
    expect(result.value.report.emptyDays).toBe(3);
  });
});

describe('playDays: производительность и нагрузка', () => {
  it('30 дней × 3 магазина × 9 товаров с правилами укладываются в 500 мс', () => {
    const fullStock: Partial<Record<ProductId, number>> = {};
    for (const productId of Object.keys(PRODUCT_CATALOG) as ProductId[]) {
      fullStock[productId] = 400;
    }
    let state = createTestState({
      cash: 100_000,
      initialCash: 100_000,
      rngState: 1234,
      stores: [
        createTestStore({
          id: 'store-1',
          name: 'Центральный магазин',
          format: 'network',
          stock: { ...productMap(0), ...fullStock },
          prices: basePrices(),
        }),
        createTestStore({
          id: 'store-2',
          name: 'Магазин на углу',
          format: 'shop',
          stock: { ...productMap(0), ...fullStock },
          prices: basePrices(),
        }),
        createTestStore({
          id: 'store-3',
          name: 'Точка в спальном районе',
          format: 'shop',
          stock: { ...productMap(0), ...fullStock },
          prices: basePrices(),
        }),
      ],
      activeStoreId: 'store-1',
      milestones: { shopDay: 1, networkDay: 2, thirdStoreDay: 3 },
      nextIds: { operation: 1, rule: 1, automationEvent: 1, store: 4 },
    });

    const rules: { storeId: string; productId: ProductId }[] = [
      { storeId: 'store-1', productId: 'water' },
      { storeId: 'store-1', productId: 'coffee' },
      { storeId: 'store-2', productId: 'water' },
      { storeId: 'store-2', productId: 'milk' },
      { storeId: 'store-3', productId: 'bread' },
      { storeId: 'store-3', productId: 'chips' },
    ];
    for (const rule of rules) {
      const added = addRule(state, {
        ...rule,
        threshold: 300,
        targetStock: 400,
      });
      expect(added.ok).toBe(true);
      if (!added.ok) return;
      state = added.value.state;
    }
    expect(state.rules).toHaveLength(6);

    const started = performance.now();
    const result = playDays(state, 30);
    const elapsed = performance.now() - started;

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(elapsed).toBeLessThan(500);
    expect(result.value.state.day).toBe(31);
    expect(result.value.report.operationsCreated.sale).toBeGreaterThan(0);
    expect(result.value.report.automation.executed).toBeGreaterThan(0);
    expect(result.value.report.daysPlayed).toBe(30);
  });
});
