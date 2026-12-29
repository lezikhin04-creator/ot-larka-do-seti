import { describe, expect, it } from 'vitest';
import { PRODUCT_CATALOG, PRODUCT_IDS } from '../config';
import {
  FORMAT_LABELS,
  getDailySeries,
  getHeaderStats,
  getOperations,
  getPeriodSummary,
  getProductRows,
  getTodayStats,
  getTotalRevenue,
} from '../selectors';
import type { OperationSort } from '../selectors';
import type {
  AdaptationEvent,
  DaySummary,
  ExpansionOperation,
  GameState,
  ProductId,
  PurchaseOperation,
  PurchaseSource,
  SaleOperation,
  SaleSource,
  WithdrawalOperation,
} from '../types';
import { basePrices, createTestState, createTestStore, productMap } from './fixtures';

const INITIAL = 10_000;

function opId(seq: number): string {
  return `op-${String(seq).padStart(6, '0')}`;
}

function purchaseOp(
  seq: number,
  day: number,
  storeId: string,
  productId: ProductId,
  qty: number,
  unitCost: number,
  cashBefore: number,
  extra: { source?: PurchaseSource; ruleId?: string; supplier?: string } = {},
): PurchaseOperation {
  const amount = qty * unitCost;
  return {
    id: opId(seq),
    seq,
    day,
    type: 'PURCHASE',
    storeId,
    source: extra.source ?? 'manual',
    items: [{ productId, qty, unitCost, stockBefore: 0, stockAfter: qty }],
    amount,
    cashDelta: -amount,
    cashBefore,
    cashAfter: cashBefore - amount,
    supplier: extra.supplier ?? 'ООО «Поставщик»',
    ...(extra.ruleId !== undefined ? { ruleId: extra.ruleId } : {}),
  };
}

function saleOp(
  seq: number,
  day: number,
  storeId: string,
  productId: ProductId,
  qty: number,
  unitPrice: number,
  cashBefore: number,
  customerName: string,
  extra: { source?: SaleSource } = {},
): SaleOperation {
  const amount = qty * unitPrice;
  return {
    id: opId(seq),
    seq,
    day,
    type: 'SALE',
    storeId,
    source: extra.source ?? 'manual',
    items: [{ productId, qty, unitPrice, stockBefore: qty, stockAfter: 0 }],
    amount,
    cashDelta: amount,
    cashBefore,
    cashAfter: cashBefore + amount,
    customer: { name: customerName, avatar: '🙂' },
  };
}

function withdrawalOp(
  seq: number,
  day: number,
  amount: number,
  cashBefore: number,
): WithdrawalOperation {
  return {
    id: opId(seq),
    seq,
    day,
    type: 'WITHDRAWAL',
    storeId: null,
    source: 'manual',
    items: [],
    amount,
    cashDelta: -amount,
    cashBefore,
    cashAfter: cashBefore - amount,
    ownerDelta: amount,
  };
}

function expansionOp(
  seq: number,
  day: number,
  storeId: string,
  amount: number,
  cashBefore: number,
  meta: { kind: 'upgrade_shop' | 'open_network' | 'open_store'; title: string } = {
    kind: 'upgrade_shop',
    title: 'Модернизация до магазина',
  },
): ExpansionOperation {
  return {
    id: opId(seq),
    seq,
    day,
    type: 'EXPANSION',
    storeId,
    source: 'manual',
    items: [],
    amount,
    cashDelta: -amount,
    cashBefore,
    cashAfter: cashBefore - amount,
    meta,
  };
}

function adaptationEvent(
  day: number,
  storeId: string,
  productId: ProductId,
  factorBefore: number,
  factorAfter: number,
): AdaptationEvent {
  return {
    day,
    storeId,
    productId,
    sold: 10,
    baseInterest: 10,
    ratio: 1,
    factorBefore,
    factorAfter,
    censored: false,
  };
}

/**
 * Синтетический журнал из 8 операций за 3 дня и двух магазинов:
 *   день 1: закупка воды (200), продажи воды (70) и хлеба (45);
 *   день 2: вывод владельцу (1000), автозакупка молока (140), продажа молока (180, симуляция);
 *   день 3: апгрейд ларька (8000), продажа кофе (120).
 * Касса: 10 000 → 9800 → 9870 → 9915 → 8915 → 8775 → 8955 → 955 → 1075.
 */
function ledgerState(): GameState {
  const operations = [
    purchaseOp(1, 1, 'store-1', 'water', 10, 20, 10_000),
    saleOp(2, 1, 'store-1', 'water', 2, 35, 9800, 'Анна'),
    saleOp(3, 1, 'store-1', 'bread', 1, 45, 9870, 'Борис'),
    withdrawalOp(4, 2, 1000, 9915),
    purchaseOp(5, 2, 'store-2', 'milk', 4, 35, 8915, {
      source: 'auto',
      ruleId: 'rule-000001',
      supplier: 'Поставщик',
    }),
    saleOp(6, 2, 'store-2', 'milk', 3, 60, 8775, 'Вера', { source: 'simulation' }),
    expansionOp(7, 3, 'store-1', 8000, 8955),
    saleOp(8, 3, 'store-2', 'coffee', 1, 120, 955, 'Анна'),
  ];

  const store1 = createTestStore({
    id: 'store-1',
    name: 'Ларёк у дома',
    format: 'stall',
    stock: { ...productMap(0), water: 12, bread: 10, chocolate: 2, chips: 0 },
    prices: { ...basePrices(), water: 40 },
    demandFactor: { ...productMap(1), water: 1.25, bread: 0.9 },
  });
  const store2 = createTestStore({
    id: 'store-2',
    name: 'Магазин на углу',
    format: 'shop',
    stock: { ...productMap(0), water: 12, bread: 2, chocolate: 5, chips: 3, milk: 1, coffee: 0 },
    prices: { ...basePrices(), water: 50, milk: 60, coffee: 100 },
    demandFactor: { ...productMap(1), water: 1.5, milk: 0.5 },
  });

  return createTestState({
    day: 4,
    cash: 1075,
    initialCash: INITIAL,
    ownerWithdrawn: 1000,
    stores: [store1, store2],
    activeStoreId: 'store-1',
    operations,
    nextIds: { operation: 9, rule: 2, automationEvent: 1, store: 3 },
    milestones: { shopDay: 3, networkDay: null, thirdStoreDay: null },
    adaptationEvents: [
      adaptationEvent(1, 'store-1', 'bread', 1, 1.05),
      adaptationEvent(1, 'store-1', 'water', 1, 1.1),
      adaptationEvent(2, 'store-2', 'water', 1, 1.3),
      adaptationEvent(3, 'store-1', 'water', 1.1, 1.25),
    ],
  });
}

function daySummary(
  overrides: Partial<DaySummary> & Pick<DaySummary, 'day' | 'storeId'>,
): DaySummary {
  return {
    receipts: 0,
    unitsSold: 0,
    revenue: 0,
    lostUnits: 0,
    lostRevenue: 0,
    automationEvents: 0,
    adaptationUpdates: 0,
    ...overrides,
  };
}

describe('getTotalRevenue', () => {
  it('суммирует продажи за всё время', () => {
    expect(getTotalRevenue(ledgerState())).toBe(415);
    expect(getTotalRevenue(createTestState())).toBe(0);
  });
});

describe('getPeriodSummary', () => {
  it('весь бизнес за все дни: доходы, расходы, инвестиции, выводы и денежный поток', () => {
    const state = ledgerState();
    const summary = getPeriodSummary(state, { fromDay: 1, toDay: 3 });
    expect(summary).toEqual({
      revenue: 415,
      purchases: 340,
      operatingResult: 75,
      investments: 8000,
      withdrawals: 1000,
      netCashFlow: 75 - 8000 - 1000,
      salesCount: 4,
      purchasesCount: 2,
      investmentsCount: 1,
      withdrawalsCount: 1,
      operationsCount: 8,
      ownerWithdrawnPeriod: 1000,
      ownerWithdrawnTotal: 1000,
    });
    // Касса сходится: старт + чистый поток = фактическая касса.
    expect(state.initialCash + summary.netCashFlow).toBe(state.cash);
  });

  it('по магазину: выводы не привязаны к магазину, деньги владельца — всегда по бизнесу', () => {
    const state = ledgerState();

    const store1 = getPeriodSummary(state, { fromDay: 1, toDay: 3, storeId: 'store-1' });
    expect(store1).toEqual({
      revenue: 115,
      purchases: 200,
      operatingResult: -85,
      investments: 8000,
      withdrawals: 0,
      netCashFlow: -8085,
      salesCount: 2,
      purchasesCount: 1,
      investmentsCount: 1,
      withdrawalsCount: 0,
      operationsCount: 4,
      ownerWithdrawnPeriod: 1000,
      ownerWithdrawnTotal: 1000,
    });

    const store2 = getPeriodSummary(state, { fromDay: 1, toDay: 3, storeId: 'store-2' });
    expect(store2).toEqual({
      revenue: 300,
      purchases: 140,
      operatingResult: 160,
      investments: 0,
      withdrawals: 0,
      netCashFlow: 160,
      salesCount: 2,
      purchasesCount: 1,
      investmentsCount: 0,
      withdrawalsCount: 0,
      operationsCount: 3,
      ownerWithdrawnPeriod: 1000,
      ownerWithdrawnTotal: 1000,
    });

    // За день 2 у магазина 1 нет операций, но вывод владельца за день 2 виден.
    const store1Day2 = getPeriodSummary(state, { fromDay: 2, toDay: 2, storeId: 'store-1' });
    expect(store1Day2.revenue).toBe(0);
    expect(store1Day2.purchases).toBe(0);
    expect(store1Day2.withdrawals).toBe(0);
    expect(store1Day2.operationsCount).toBe(0);
    expect(store1Day2.ownerWithdrawnPeriod).toBe(1000);
    expect(store1Day2.ownerWithdrawnTotal).toBe(1000);
  });

  it('один день и произвольный период', () => {
    const state = ledgerState();
    expect(getPeriodSummary(state, { fromDay: 2, toDay: 2 })).toMatchObject({
      revenue: 180,
      purchases: 140,
      operatingResult: 40,
      investments: 0,
      withdrawals: 1000,
      netCashFlow: 40 - 1000,
      salesCount: 1,
      purchasesCount: 1,
      investmentsCount: 0,
      withdrawalsCount: 1,
      operationsCount: 3,
      ownerWithdrawnPeriod: 1000,
    });
    // Дни 1..2 без дня 3.
    expect(getPeriodSummary(state, { fromDay: 1, toDay: 2 })).toMatchObject({
      revenue: 295,
      purchases: 340,
      investments: 0,
      withdrawals: 1000,
      operationsCount: 6,
    });
    // Выход за пределы журнала просто включает все операции.
    expect(getPeriodSummary(state, { fromDay: 0, toDay: 99 })).toMatchObject({
      revenue: 415,
      operationsCount: 8,
      ownerWithdrawnPeriod: 1000,
    });
  });

  it('пустой период и несуществующий магазин дают нули (кроме накопленного владельца)', () => {
    const state = ledgerState();
    const empty = getPeriodSummary(state, { fromDay: 3, toDay: 2 });
    expect(empty).toEqual({
      revenue: 0,
      purchases: 0,
      operatingResult: 0,
      investments: 0,
      withdrawals: 0,
      netCashFlow: 0,
      salesCount: 0,
      purchasesCount: 0,
      investmentsCount: 0,
      withdrawalsCount: 0,
      operationsCount: 0,
      ownerWithdrawnPeriod: 0,
      ownerWithdrawnTotal: 1000,
    });

    const unknown = getPeriodSummary(state, { fromDay: 1, toDay: 3, storeId: 'store-404' });
    expect(unknown.revenue).toBe(0);
    expect(unknown.purchases).toBe(0);
    expect(unknown.investments).toBe(0);
    expect(unknown.withdrawals).toBe(0);
    expect(unknown.operationsCount).toBe(0);
    expect(unknown.ownerWithdrawnPeriod).toBe(1000);
    expect(unknown.ownerWithdrawnTotal).toBe(1000);

    // ownerWithdrawnTotal берётся из состояния, даже если журнал с ним не совпадает.
    const custom = { ...state, ownerWithdrawn: 2500 };
    const customSummary = getPeriodSummary(custom, { fromDay: 1, toDay: 1 });
    expect(customSummary.ownerWithdrawnPeriod).toBe(0);
    expect(customSummary.ownerWithdrawnTotal).toBe(2500);
  });
});

describe('getOperations: фильтры, поиск, сортировки, пагинация', () => {
  const state = ledgerState();

  it('по умолчанию отдаёт все операции: новые сверху, итоги по всем подходящим', () => {
    const page = getOperations(state);
    expect(page.total).toBe(8);
    expect(page.rows.map((operation) => operation.seq)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    expect(page.totals).toEqual({
      revenue: 415,
      purchases: 340,
      investments: 8000,
      withdrawals: 1000,
    });
  });

  it('пагинация: срез строк, total и totals — по всем подходящим, некорректные page/pageSize нормализуются', () => {
    const page1 = getOperations(state, { pageSize: 3 });
    expect(page1.total).toBe(8);
    expect(page1.rows.map((operation) => operation.seq)).toEqual([8, 7, 6]);
    expect(page1.totals).toEqual({
      revenue: 415,
      purchases: 340,
      investments: 8000,
      withdrawals: 1000,
    });

    expect(
      getOperations(state, { page: 2, pageSize: 3 }).rows.map((operation) => operation.seq),
    ).toEqual([5, 4, 3]);
    expect(
      getOperations(state, { page: 3, pageSize: 3 }).rows.map((operation) => operation.seq),
    ).toEqual([2, 1]);
    expect(getOperations(state, { page: 4, pageSize: 3 })).toEqual({
      rows: [],
      total: 8,
      totals: { revenue: 415, purchases: 340, investments: 8000, withdrawals: 1000 },
    });

    // Некорректные значения трактуются как значения по умолчанию (page 1, pageSize 25).
    for (const badPage of [0, -3, 1.5, Number.NaN]) {
      expect(getOperations(state, { page: badPage, pageSize: 3 }).rows).toEqual(page1.rows);
    }
    for (const badSize of [0, -1, 2.5, Number.NaN]) {
      const result = getOperations(state, { pageSize: badSize });
      expect(result.rows).toHaveLength(8);
      expect(result.rows[0]?.seq).toBe(8);
    }
  });

  it('сортировки: day-asc, day-desc, seq-asc, seq-desc, amount-desc, amount-asc', () => {
    const seqs = (sort: OperationSort) => {
      const result = getOperations(state, { sort });
      return result.rows.map((operation) => operation.seq);
    };

    expect(seqs('day-desc')).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    expect(seqs('day-asc')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(seqs('seq-asc')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(seqs('seq-desc')).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    // Суммы: 8000 (7), 1000 (4), 200 (1), 180 (6), 140 (5), 120 (8), 70 (2), 45 (3).
    expect(seqs('amount-desc')).toEqual([7, 4, 1, 6, 5, 8, 2, 3]);
    expect(seqs('amount-asc')).toEqual([3, 2, 8, 5, 6, 1, 4, 7]);
  });

  it('фильтры по типу, магазину, дню, источнику и правилу комбинируются по «И»', () => {
    const seqs = (query: Parameters<typeof getOperations>[1]) =>
      getOperations(state, query)
        .rows.map((operation) => operation.seq)
        .sort((a, b) => a - b);

    expect(seqs({ types: ['SALE'] })).toEqual([2, 3, 6, 8]);
    expect(seqs({ types: ['PURCHASE', 'WITHDRAWAL'] })).toEqual([1, 4, 5]);
    expect(seqs({ types: [] })).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(seqs({ storeIds: ['store-2'] })).toEqual([5, 6, 8]);
    expect(seqs({ storeIds: ['store-1', 'store-2'] })).toEqual([1, 2, 3, 5, 6, 7, 8]);
    expect(seqs({ storeIds: [] })).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(seqs({ fromDay: 2 })).toEqual([4, 5, 6, 7, 8]);
    expect(seqs({ toDay: 2 })).toEqual([1, 2, 3, 4, 5, 6]);
    expect(seqs({ fromDay: 2, toDay: 2 })).toEqual([4, 5, 6]);
    expect(seqs({ fromDay: 3, toDay: 1 })).toEqual([]);
    expect(seqs({ source: 'manual' })).toEqual([1, 2, 3, 4, 7, 8]);
    expect(seqs({ source: 'auto' })).toEqual([5]);
    expect(seqs({ source: 'simulation' })).toEqual([6]);
    expect(seqs({ ruleId: 'rule-000001' })).toEqual([5]);
    expect(seqs({ ruleId: 'rule-999999' })).toEqual([]);

    expect(seqs({ types: ['SALE'], storeIds: ['store-2'] })).toEqual([6, 8]);
    expect(
      seqs({ types: ['PURCHASE', 'SALE'], storeIds: ['store-1'], fromDay: 1, toDay: 1 }),
    ).toEqual([1, 2, 3]);
    expect(seqs({ source: 'manual', types: ['PURCHASE'] })).toEqual([1]);
    expect(seqs({ storeIds: ['store-2'], search: 'вода' })).toEqual([]);
  });

  it('поиск без учёта регистра: id, товар, покупатель, магазин, источник, правило, тип операции', () => {
    const find = (search: string, extra: Parameters<typeof getOperations>[1] = {}) =>
      getOperations(state, { search, ...extra })
        .rows.map((operation) => operation.seq)
        .sort((a, b) => a - b);

    expect(find('op-000005')).toEqual([5]);
    expect(find('OP-000001')).toEqual([1]);
    expect(find('молоко')).toEqual([5, 6]);
    expect(find('МОЛОКО')).toEqual([5, 6]);
    expect(find('coffee')).toEqual([8]);
    expect(find('анна')).toEqual([2, 8]);
    expect(find('борис')).toEqual([3]);
    expect(find('вера')).toEqual([6]);
    expect(find('магазин на углу')).toEqual([5, 6, 8]);
    expect(find('ларек')).toEqual([]);
    expect(find('ларёк')).toEqual([1, 2, 3, 7]);
    expect(find('авто')).toEqual([5]);
    expect(find('вручную')).toEqual([1, 2, 3, 4, 7, 8]);
    expect(find('симуляция')).toEqual([6]);
    expect(find('rule-000001')).toEqual([5]);
    expect(find('вывод владельцу')).toEqual([4]);
    expect(find('владелец')).toEqual([4]);
    expect(find('развитие')).toEqual([7]);
    expect(find('инвестиция')).toEqual([7]);
    expect(find('upgrade_shop')).toEqual([7]);
    expect(find('поставщик')).toEqual([1, 5]);
    // Несколько слов — все должны встретиться в одной записи.
    expect(find('магазин молоко')).toEqual([5, 6]);
    expect(find('магазин вода')).toEqual([]);
    expect(find('вода продажа')).toEqual([2]);
    expect(find('  анна  ')).toEqual([2, 8]);
    expect(find('ничего-не-найдено')).toEqual([]);
    expect(find('')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    // Итоги поиска считаются по найденным операциям.
    const milk = getOperations(state, { search: 'молоко' });
    expect(milk.total).toBe(2);
    expect(milk.totals).toEqual({ revenue: 180, purchases: 140, investments: 0, withdrawals: 0 });
    expect(getOperations(state, { search: 'ничего-не-найдено' }).totals).toEqual({
      revenue: 0,
      purchases: 0,
      investments: 0,
      withdrawals: 0,
    });
  });

  it('totals считаются по всем подходящим операциям, а не по странице', () => {
    const sales = getOperations(state, { types: ['SALE'], sort: 'amount-desc', pageSize: 1 });
    expect(sales.total).toBe(4);
    expect(sales.rows).toHaveLength(1);
    expect(sales.rows[0]?.seq).toBe(6);
    expect(sales.totals).toEqual({ revenue: 415, purchases: 0, investments: 0, withdrawals: 0 });

    const store1 = getOperations(state, { storeIds: ['store-1'] });
    expect(store1.totals).toEqual({
      revenue: 115,
      purchases: 200,
      investments: 8000,
      withdrawals: 0,
    });
  });
});

describe('getDailySeries', () => {
  function seriesState(): GameState {
    return createTestState({
      day: 4,
      cash: 1075,
      initialCash: INITIAL,
      stores: [
        createTestStore({ id: 'store-1', name: 'Ларёк у дома' }),
        createTestStore({ id: 'store-2', name: 'Магазин на углу', format: 'shop' }),
      ],
      activeStoreId: 'store-1',
      operations: [
        purchaseOp(1, 1, 'store-1', 'water', 10, 20, 1000), // 200
        purchaseOp(2, 1, 'store-2', 'milk', 1, 50, 1000), // 50
        purchaseOp(3, 2, 'store-2', 'milk', 4, 35, 1000), // 140
        purchaseOp(4, 4, 'store-1', 'water', 3, 20, 1000), // 60 — будущий/непрожитый день
      ],
      dailyStats: [
        daySummary({
          day: 1,
          storeId: 'store-1',
          revenue: 70,
          receipts: 2,
          unitsSold: 3,
          lostUnits: 1,
          lostRevenue: 35,
          adaptationUpdates: 2,
        }),
        daySummary({ day: 1, storeId: 'store-2', revenue: 90, receipts: 1, unitsSold: 2 }),
        daySummary({
          day: 2,
          storeId: 'store-2',
          revenue: 180,
          receipts: 1,
          unitsSold: 3,
          lostUnits: 2,
          lostRevenue: 60,
        }),
        daySummary({ day: 3, storeId: 'store-1', revenue: 40, receipts: 1, unitsSold: 1 }),
      ],
    });
  }

  it('без завершённых дней ряд пуст', () => {
    expect(getDailySeries(createTestState())).toEqual([]);
    expect(getDailySeries(createTestState(), { lastDays: 5 })).toEqual([]);
    expect(getDailySeries(createTestState(), { storeId: 'store-1' })).toEqual([]);
  });

  it('весь бизнес: суммирует магазины по дням, покупки — из журнала, пропуски заполняются нулями', () => {
    const state = seriesState();
    expect(getDailySeries(state)).toEqual([
      {
        day: 1,
        revenue: 160,
        purchases: 250,
        unitsSold: 5,
        lostUnits: 1,
        lostRevenue: 35,
        receipts: 3,
      },
      {
        day: 2,
        revenue: 180,
        purchases: 140,
        unitsSold: 3,
        lostUnits: 2,
        lostRevenue: 60,
        receipts: 1,
      },
      {
        day: 3,
        revenue: 40,
        purchases: 0,
        unitsSold: 1,
        lostUnits: 0,
        lostRevenue: 0,
        receipts: 1,
      },
    ]);
  });

  it('по магазину: чужие итоги и закупки не попадают, пустой день магазина — нули', () => {
    const state = seriesState();
    expect(getDailySeries(state, { storeId: 'store-1' })).toEqual([
      {
        day: 1,
        revenue: 70,
        purchases: 200,
        unitsSold: 3,
        lostUnits: 1,
        lostRevenue: 35,
        receipts: 2,
      },
      { day: 2, revenue: 0, purchases: 0, unitsSold: 0, lostUnits: 0, lostRevenue: 0, receipts: 0 },
      {
        day: 3,
        revenue: 40,
        purchases: 0,
        unitsSold: 1,
        lostUnits: 0,
        lostRevenue: 0,
        receipts: 1,
      },
    ]);
    expect(getDailySeries(state, { storeId: 'store-2' })).toEqual([
      {
        day: 1,
        revenue: 90,
        purchases: 50,
        unitsSold: 2,
        lostUnits: 0,
        lostRevenue: 0,
        receipts: 1,
      },
      {
        day: 2,
        revenue: 180,
        purchases: 140,
        unitsSold: 3,
        lostUnits: 2,
        lostRevenue: 60,
        receipts: 1,
      },
      { day: 3, revenue: 0, purchases: 0, unitsSold: 0, lostUnits: 0, lostRevenue: 0, receipts: 0 },
    ]);
  });

  it('окно lastDays отсчитывается от последнего завершённого дня; некорректное окно даёт пустой ряд', () => {
    const state = seriesState();
    expect(getDailySeries(state, { lastDays: 2 })).toEqual([
      {
        day: 2,
        revenue: 180,
        purchases: 140,
        unitsSold: 3,
        lostUnits: 2,
        lostRevenue: 60,
        receipts: 1,
      },
      {
        day: 3,
        revenue: 40,
        purchases: 0,
        unitsSold: 1,
        lostUnits: 0,
        lostRevenue: 0,
        receipts: 1,
      },
    ]);
    expect(getDailySeries(state, { lastDays: 1 })).toEqual([
      {
        day: 3,
        revenue: 40,
        purchases: 0,
        unitsSold: 1,
        lostUnits: 0,
        lostRevenue: 0,
        receipts: 1,
      },
    ]);
    expect(getDailySeries(state, { lastDays: 1.9 }).map((point) => point.day)).toEqual([3]);
    expect(getDailySeries(state, { lastDays: 10 }).map((point) => point.day)).toEqual([1, 2, 3]);
    expect(getDailySeries(state, { storeId: 'store-1', lastDays: 2 })).toEqual([
      { day: 2, revenue: 0, purchases: 0, unitsSold: 0, lostUnits: 0, lostRevenue: 0, receipts: 0 },
      {
        day: 3,
        revenue: 40,
        purchases: 0,
        unitsSold: 1,
        lostUnits: 0,
        lostRevenue: 0,
        receipts: 1,
      },
    ]);
    for (const lastDays of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(getDailySeries(state, { lastDays })).toEqual([]);
    }
  });

  it('несуществующий магазин даёт нулевые ряды той же длины', () => {
    const series = getDailySeries(seriesState(), { storeId: 'store-404' });
    expect(series).toEqual([
      { day: 1, revenue: 0, purchases: 0, unitsSold: 0, lostUnits: 0, lostRevenue: 0, receipts: 0 },
      { day: 2, revenue: 0, purchases: 0, unitsSold: 0, lostUnits: 0, lostRevenue: 0, receipts: 0 },
      { day: 3, revenue: 0, purchases: 0, unitsSold: 0, lostUnits: 0, lostRevenue: 0, receipts: 0 },
    ]);
  });
});

describe('getProductRows', () => {
  it('возвращает все 9 товаров каталога в порядке отображения с доступностью, остатком, ценой, маржой и коэффициентом', () => {
    const state = ledgerState();
    const snapshot = structuredClone(state);
    const rows = getProductRows(state, 'store-1');
    expect(rows.map((row) => row.productId)).toEqual([...PRODUCT_IDS]);
    expect(rows).toHaveLength(9);
    expect(state).toEqual(snapshot);

    const water = rows[0]!;
    const waterDef = PRODUCT_CATALOG.water;
    expect(water).toEqual({
      productId: 'water',
      name: waterDef.name,
      icon: waterDef.icon,
      category: waterDef.category,
      tier: waterDef.tier,
      available: true,
      stock: 12,
      // 12 ≥ 8 × 1.25 = 10 → запас есть
      status: 'ok',
      purchasePrice: 20,
      price: 40,
      margin: 20,
      marginPercent: 50,
      demandFactor: 1.25,
      lastSignal: state.adaptationEvents[3],
    });

    const bread = rows.find((row) => row.productId === 'bread')!;
    // 10 ≥ 7 × 0.9 = 6.3 → ok
    expect(bread).toMatchObject({ available: true, stock: 10, status: 'ok', demandFactor: 0.9 });
    expect(bread.lastSignal).toBe(state.adaptationEvents[0]);

    const chocolate = rows.find((row) => row.productId === 'chocolate')!;
    // 2 < 4 × 1 → low
    expect(chocolate).toMatchObject({ available: true, stock: 2, status: 'low' });
    expect(chocolate.lastSignal).toBeNull();

    const chips = rows.find((row) => row.productId === 'chips')!;
    expect(chips).toMatchObject({ available: true, stock: 0, status: 'out' });

    // Недоступные ларьку товары: available = false, статус out, сигналов нет.
    for (const productId of ['milk', 'coffee', 'batteries', 'icecream', 'energy'] as const) {
      const row = rows.find((candidate) => candidate.productId === productId)!;
      expect(row.available).toBe(false);
      expect(row.status).toBe('out');
      expect(row.lastSignal).toBeNull();
    }
  });

  it('магазин формата shop: 7 доступных товаров, статусы по ожидаемому спросу, последний сигнал по паре', () => {
    const state = ledgerState();
    const rows = getProductRows(state, 'store-2');
    expect(rows.filter((row) => row.available).map((row) => row.productId)).toEqual([
      'water',
      'bread',
      'chocolate',
      'chips',
      'milk',
      'coffee',
      'batteries',
    ]);
    expect(rows.filter((row) => !row.available).map((row) => row.productId)).toEqual([
      'icecream',
      'energy',
    ]);

    const byId = new Map(rows.map((row) => [row.productId, row]));
    // water: 12 ≥ 8 × 1.5 = 12 → ok; цена 50 → маржа 30, 60%.
    expect(byId.get('water')).toMatchObject({
      available: true,
      stock: 12,
      status: 'ok',
      price: 50,
      margin: 30,
      marginPercent: 60,
      demandFactor: 1.5,
      lastSignal: state.adaptationEvents[2],
    });
    // milk: 1 < 6 × 0.5 = 3 → low; цена 60 → маржа 25.
    expect(byId.get('milk')).toMatchObject({
      available: true,
      stock: 1,
      status: 'low',
      price: 60,
      margin: 25,
      demandFactor: 0.5,
      lastSignal: null,
    });
    expect(byId.get('coffee')).toMatchObject({ available: true, stock: 0, status: 'out' });
    // chips: 3 < 4 × 1 → low.
    expect(byId.get('chips')).toMatchObject({ available: true, stock: 3, status: 'low' });
    // bread: 2 < 7 → low.
    expect(byId.get('bread')).toMatchObject({ available: true, stock: 2, status: 'low' });
  });

  it('несуществующий магазин даёт пустой список', () => {
    expect(getProductRows(ledgerState(), 'store-404')).toEqual([]);
  });
});

describe('getHeaderStats', () => {
  it('показатели шапки для ларька и для сети', () => {
    expect(getHeaderStats(createTestState())).toEqual({
      cash: 8000,
      ownerWithdrawn: 0,
      day: 1,
      stage: 'stall',
      stageLabel: 'Ларёк',
      storesCount: 1,
      maxStores: 3,
    });

    const network = ledgerState();
    expect(getHeaderStats(network)).toEqual({
      cash: 1075,
      ownerWithdrawn: 1000,
      day: 4,
      stage: 'network',
      stageLabel: 'Сеть',
      storesCount: 2,
      maxStores: 3,
    });

    const shop = createTestState({
      day: 7,
      cash: 12345,
      ownerWithdrawn: 500,
      stores: [createTestStore({ format: 'shop' })],
    });
    expect(getHeaderStats(shop)).toMatchObject({
      day: 7,
      cash: 12345,
      ownerWithdrawn: 500,
      stage: 'shop',
      stageLabel: 'Магазин',
      storesCount: 1,
    });
  });
});

describe('getTodayStats', () => {
  it('день 3 (текущий): продажа магазина 2 и стоимость остатков, апгрейд в выручку не входит', () => {
    const state = { ...ledgerState(), day: 3 };

    expect(getTodayStats(state)).toEqual({
      day: 3,
      storeId: null,
      revenue: 120,
      purchases: 0,
      withdrawals: 0,
      receipts: 1,
      // store-1: 12×20 + 10×25 + 2×40 = 570; store-2: 12×20 + 2×25 + 5×40 + 3×45 + 1×35 = 660
      stockValue: 1230,
    });

    expect(getTodayStats(state, 'store-2')).toEqual({
      day: 3,
      storeId: 'store-2',
      revenue: 120,
      purchases: 0,
      withdrawals: 0,
      receipts: 1,
      stockValue: 660,
    });

    expect(getTodayStats(state, 'store-1')).toEqual({
      day: 3,
      storeId: 'store-1',
      revenue: 0,
      purchases: 0,
      withdrawals: 0,
      receipts: 0,
      stockValue: 570,
    });
  });

  it('день 2: вывод владельца виден только по бизнесу, а не по выбранному магазину', () => {
    const state = { ...ledgerState(), day: 2 };

    const business = getTodayStats(state);
    expect(business).toMatchObject({
      storeId: null,
      revenue: 180,
      purchases: 140,
      withdrawals: 1000,
      receipts: 1,
      stockValue: 1230,
    });

    const store2 = getTodayStats(state, 'store-2');
    expect(store2).toMatchObject({
      storeId: 'store-2',
      revenue: 180,
      purchases: 140,
      withdrawals: 0,
      receipts: 1,
      stockValue: 660,
    });

    const store1 = getTodayStats(state, 'store-1');
    expect(store1).toMatchObject({
      revenue: 0,
      purchases: 0,
      withdrawals: 0,
      receipts: 0,
      stockValue: 570,
    });
  });

  it('несуществующий магазин и день без операций дают нули', () => {
    const state = { ...ledgerState(), day: 3 };
    expect(getTodayStats(state, 'store-404')).toEqual({
      day: 3,
      storeId: 'store-404',
      revenue: 0,
      purchases: 0,
      withdrawals: 0,
      receipts: 0,
      stockValue: 0,
    });

    const quiet = { ...ledgerState(), day: 10 };
    expect(getTodayStats(quiet)).toEqual({
      day: 10,
      storeId: null,
      revenue: 0,
      purchases: 0,
      withdrawals: 0,
      receipts: 0,
      stockValue: 1230,
    });
    expect(getTodayStats(quiet, 'store-1').stockValue).toBe(570);
  });
});

describe('FORMAT_LABELS', () => {
  it('реэкспортирует названия форматов из конфига', () => {
    expect(FORMAT_LABELS).toEqual({ stall: 'Ларёк', shop: 'Магазин', network: 'Сеть' });
  });
});
