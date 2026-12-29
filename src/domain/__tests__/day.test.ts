import { describe, expect, it } from 'vitest';
import { DEFAULT_DAY_HOOKS, playDay, type DayHooks, type StoreDaySales } from '../day';
import { getBaseInterest, getDemandNoise } from '../demand';
import { createNewGame } from '../newGame';
import { getAvailableProducts } from '../products';
import { purchase } from '../purchases';
import { buildReceipts } from '../receipts';
import { rngFromState, stochasticRound, type Rng } from '../rng';
import { parseSave, stringifySave } from '../save';
import type {
  AdaptationEvent,
  AutomationEvent,
  GameState,
  ProductId,
  ProductNumberMap,
  Store,
} from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

function firstStore(state: GameState): Store {
  const store = state.stores[0];
  if (!store) {
    throw new Error('В состоянии нет магазина');
  }
  return store;
}

function stallWithStock(
  stock: Partial<ProductNumberMap>,
  overrides: Partial<GameState> = {},
): GameState {
  const store = createTestStore({ stock: { ...productMap(0), ...stock } });
  return createTestState({ stores: [store], activeStoreId: store.id, ...overrides });
}

/** Сеть из трёх магазинов с полными полками: флагман network + два shop. */
function threeStores(day = 1, rngState = 2026): GameState {
  const network = createTestStore({
    id: 'store-1',
    name: 'Центральный магазин',
    format: 'network',
    stock: productMap(40),
  });
  const shopTwo = createTestStore({
    id: 'store-2',
    name: 'Магазин на углу',
    format: 'shop',
    stock: productMap(30),
  });
  const shopThree = createTestStore({
    id: 'store-3',
    name: 'Точка в спальном районе',
    format: 'shop',
    stock: productMap(30),
  });
  return createTestState({
    stores: [network, shopTwo, shopThree],
    activeStoreId: 'store-1',
    day,
    rngState,
  });
}

function sumMap(map: ProductNumberMap): number {
  return Object.values(map).reduce((sum, value) => sum + value, 0);
}

/**
 * Независимый расчёт спроса одного магазина за день по шагам модели:
 * базовое ожидание → шум → стохастическое округление → продано/упущено.
 * RNG расходуется так же, как в day.ts (интерес по товарам, затем чеки).
 */
function referenceDaySales(state: GameState, store: Store, day: number, rng: Rng): StoreDaySales {
  const stockStart = { ...store.stock };
  const baseInterest = productMap(0);
  const interest = productMap(0);
  const sold = productMap(0);
  const lost = productMap(0);

  for (const product of getAvailableProducts(store.format)) {
    const base = getBaseInterest(state, store, product, day);
    const noise = getDemandNoise(rng);
    const expected = stochasticRound(base * store.demandFactor[product.id] * noise, rng);
    baseInterest[product.id] = base;
    interest[product.id] = expected;
    sold[product.id] = Math.min(expected, stockStart[product.id]);
    lost[product.id] = Math.max(0, expected - stockStart[product.id]);
  }

  return { storeId: store.id, day, stockStart, baseInterest, interest, sold, lost };
}

function saleOps(state: GameState) {
  return state.operations.filter((operation) => operation.type === 'SALE');
}

function sumSaleAmounts(state: GameState): number {
  return saleOps(state).reduce((sum, operation) => sum + operation.amount, 0);
}

function soldQtyByProduct(state: GameState, storeId: string): ProductNumberMap {
  const result = productMap(0);
  for (const operation of state.operations) {
    if (operation.type === 'SALE' && operation.storeId === storeId) {
      for (const item of operation.items) {
        result[item.productId] += item.qty;
      }
    }
  }
  return result;
}

function assertCashChain(state: GameState): void {
  let expectedCashBefore = state.initialCash;
  for (const operation of state.operations) {
    expect(operation.cashBefore).toBe(expectedCashBefore);
    expect(operation.cashAfter).toBe(operation.cashBefore + operation.cashDelta);
    expect(operation.cashAfter).toBeGreaterThanOrEqual(0);
    expectedCashBefore = operation.cashAfter;
  }
  expect(state.cash).toBe(expectedCashBefore);
  expect(state.cash).toBe(
    state.initialCash + state.operations.reduce((sum, operation) => sum + operation.cashDelta, 0),
  );
}

describe('playDay: пустой магазин', () => {
  it('не падает на пустых полках: продаж нет, весь интерес уходит в дефицит', () => {
    const start = createNewGame(42);
    const snapshot = structuredClone(start);

    const next = playDay(start);

    expect(next.day).toBe(2);
    expect(next.cash).toBe(start.cash);
    expect(next.operations).toEqual([]);
    expect(next.stores[0]?.stock).toEqual(productMap(0));
    expect(next.dailyStats).toHaveLength(1);

    const reference = rngFromState(start.rngState);
    const expected = referenceDaySales(start, firstStore(start), 1, reference);
    const expectedLostUnits = sumMap(expected.lost);
    const expectedLostRevenue = getAvailableProducts('stall').reduce((sum, product) => {
      return sum + (expected.lost[product.id] ?? 0) * (firstStore(start).prices[product.id] ?? 0);
    }, 0);

    const summary = next.dailyStats[0];
    expect(summary).toEqual({
      day: 1,
      storeId: 'store-000001',
      receipts: 0,
      unitsSold: 0,
      revenue: 0,
      lostUnits: expectedLostUnits,
      lostRevenue: expectedLostRevenue,
      automationEvents: 0,
      adaptationUpdates: 0,
      adaptationChanges: [],
    });
    // Все товары были в дефиците (остаток 0) — сигналы цензурированы, коэффициенты не меняются.
    expect(next.adaptationEvents).toHaveLength(getAvailableProducts('stall').length);
    expect(next.adaptationEvents.every((event) => event.censored)).toBe(true);
    expect(next.adaptationEvents.every((event) => event.factorBefore === event.factorAfter)).toBe(
      true,
    );
    expect(firstStore(next).demandFactor).toEqual(firstStore(start).demandFactor);
    expect(expectedLostUnits).toBeGreaterThan(0);
    expect(expectedSoldAllZero(expected)).toBe(true);
    // RNG потрачен на шум и округление спроса, но не на чеки.
    expect(next.rngState).toBe(reference.getState());
    expect(next.rngState).not.toBe(start.rngState);
    // Исходное состояние не мутировано.
    expect(start).toEqual(snapshot);
    // Состояние остаётся валидным сохранением.
    expect(parseSave(stringifySave(next)).ok).toBe(true);
  });
});

function expectedSoldAllZero(sales: StoreDaySales): boolean {
  return Object.values(sales.sold).every((value) => value === 0);
}

describe('playDay: спрос, чеки и дефицит', () => {
  it('смешанные остатки: сходится с независимым расчётом спроса, чеков и RNG', () => {
    const start = stallWithStock(
      { water: 3, bread: 0, chocolate: 10, chips: 10 },
      { rngState: 42 },
    );
    const store = firstStore(start);

    const next = playDay(start);

    const rng = rngFromState(42);
    const expectedSales = referenceDaySales(start, store, 1, rng);
    const expectedReceipts = buildReceipts(expectedSales.sold, rng);

    // Вода: остаток 3 меньше интереса (5–9 шт) → часть спроса потеряна.
    expect(expectedSales.interest.water).toBeGreaterThan(3);
    expect(expectedSales.sold.water).toBe(3);
    expect(expectedSales.lost.water).toBe(expectedSales.interest.water - 3);
    // Хлеб: нулевой остаток → продано 0, весь интерес упущен.
    expect(expectedSales.sold.bread).toBe(0);
    expect(expectedSales.lost.bread).toBe(expectedSales.interest.bread);
    expect(expectedSales.lost.bread).toBeGreaterThan(0);
    // Шоколад и чипсы: запаса хватает.
    expect(expectedSales.lost.chocolate).toBe(0);
    expect(expectedSales.lost.chips).toBe(0);
    expect(expectedSales.sold.chocolate).toBe(expectedSales.interest.chocolate);
    expect(expectedSales.sold.chips).toBe(expectedSales.interest.chips);

    const unitsSold = sumMap(expectedSales.sold);
    const lostUnits = sumMap(expectedSales.lost);
    const revenue = getAvailableProducts('stall').reduce(
      (sum, product) => sum + (expectedSales.sold[product.id] ?? 0) * store.prices[product.id],
      0,
    );
    const lostRevenue = getAvailableProducts('stall').reduce(
      (sum, product) => sum + (expectedSales.lost[product.id] ?? 0) * store.prices[product.id],
      0,
    );

    expect(next.day).toBe(2);
    expect(next.dailyStats).toEqual([
      {
        day: 1,
        storeId: 'store-1',
        receipts: expectedReceipts.length,
        unitsSold,
        revenue,
        lostUnits,
        lostRevenue,
        automationEvents: 0,
        // Вода и хлеб были в дефиците (цензурированы), шоколад и чипсы — нет.
        adaptationUpdates: 2,
        adaptationChanges: expect.any(Array),
      },
    ]);
    expect(next.dailyStats[0]?.adaptationChanges).toHaveLength(2);
    expect(next.adaptationEvents.map((event) => [event.productId, event.censored])).toEqual([
      ['water', true],
      ['bread', true],
      ['chocolate', false],
      ['chips', false],
    ]);

    // Касса выросла ровно на выручку.
    expect(next.cash).toBe(start.cash + revenue);
    expect(next.cash).toBe(start.cash + sumSaleAmounts(next));
    // RNG: интересы + перемешивание + размеры корзин + покупатели.
    expect(next.rngState).toBe(rng.getState());

    // Остатки уменьшились ровно на проданное и не отрицательны.
    const stockAfter = firstStore(next).stock;
    for (const productId of Object.keys(productMap(0)) as ProductId[]) {
      const expectedStock = store.stock[productId] - expectedSales.sold[productId];
      expect(stockAfter[productId]).toBe(expectedStock);
      expect(stockAfter[productId]).toBeGreaterThanOrEqual(0);
    }

    // Чеки: количество, суммы, количества и покупатели.
    const sales = saleOps(next);
    expect(sales).toHaveLength(expectedReceipts.length);
    expect(sales).toHaveLength(next.dailyStats[0]?.receipts ?? -1);
    let totalFromSales = 0;
    let unitsFromSales = 0;
    for (const operation of sales) {
      expect(operation.type).toBe('SALE');
      if (operation.type !== 'SALE') continue;
      expect(operation.source).toBe('simulation');
      expect(operation.day).toBe(1);
      expect(operation.storeId).toBe('store-1');
      expect(operation.customer.name.length).toBeGreaterThan(0);
      expect(operation.customer.avatar.length).toBeGreaterThan(0);
      expect(operation.items.reduce((sum, item) => sum + item.qty, 0)).toBeLessThanOrEqual(3);
      totalFromSales += operation.amount;
      unitsFromSales += operation.items.reduce((sum, item) => sum + item.qty, 0);
    }
    expect(totalFromSales).toBe(revenue);
    expect(totalFromSales).toBe(next.dailyStats[0]?.revenue);
    expect(unitsFromSales).toBe(unitsSold);

    // Товар с нулевым остатком не продаётся.
    const soldProducts = new Set(
      sales.flatMap((operation) => operation.items.map((item) => item.productId)),
    );
    expect(soldProducts.has('bread')).toBe(false);
    expect(soldProducts.has('water')).toBe(true);
    // Цена в чеке — цена магазина на момент продажи.
    for (const operation of sales) {
      for (const item of operation.items) {
        expect(item.unitPrice).toBe(store.prices[item.productId]);
      }
    }

    expect(parseSave(stringifySave(next)).ok).toBe(true);
    assertCashChain(next);
  });

  it('детерминизм: одинаковый seed и состояние дают одинаковый результат', () => {
    const stock = { water: 20, bread: 15, chocolate: 10, chips: 10 };
    const first = stallWithStock(stock, { rngState: 42 });
    const second = stallWithStock(stock, { rngState: 42 });

    const resultFirst = playDay(first);
    const resultSecond = playDay(second);

    expect(resultFirst).toEqual(resultSecond);
    expect(resultFirst.operations.length).toBeGreaterThan(0);
    // Два дня подряд тоже воспроизводимы.
    expect(playDay(resultFirst)).toEqual(playDay(playDay(first)));
  });

  it('разный seed даёт разные чеки, остатки и итоги', () => {
    const stock = { water: 20, bread: 15, chocolate: 15, chips: 15 };
    const first = playDay(stallWithStock(stock, { rngState: 42 }));
    const second = playDay(stallWithStock(stock, { rngState: 43 }));

    expect(first).not.toEqual(second);
    expect(first.rngState).not.toBe(second.rngState);
    const customers = (state: GameState) =>
      saleOps(state).map((operation) => (operation.type === 'SALE' ? operation.customer : null));
    expect(customers(first)).not.toEqual(customers(second));
  });

  it('день недели влияет на спрос: суббота продаёт больше понедельника при том же seed', () => {
    const stock = { water: 200, bread: 200, chocolate: 200, chips: 200 };
    const monday = playDay(stallWithStock(stock, { day: 1, rngState: 42 }));
    const tuesday = playDay(stallWithStock(stock, { day: 2, rngState: 42 }));
    const friday = playDay(stallWithStock(stock, { day: 5, rngState: 42 }));
    const saturday = playDay(stallWithStock(stock, { day: 6, rngState: 42 }));

    const sold = (state: GameState) => state.dailyStats[0]?.unitsSold ?? 0;
    expect(monday.dailyStats[0]?.lostUnits).toBe(0);
    expect(saturday.dailyStats[0]?.lostUnits).toBe(0);
    expect(sold(saturday)).toBeGreaterThan(sold(friday));
    expect(sold(friday)).toBeGreaterThan(sold(monday));
    expect(sold(saturday)).toBeGreaterThan(sold(monday));
    // Пн и Вт имеют одинаковый коэффициент 0.9 → одинаковый интерес при том же seed.
    expect(tuesday.dailyStats[0]).toEqual({ ...monday.dailyStats[0], day: 2 });
  });

  it('ценовая эластичность влияет на спрос: дорогая вода продаётся хуже', () => {
    const cheapState = stallWithStock(
      { water: 200, bread: 200, chocolate: 200, chips: 200 },
      { rngState: 42 },
    );
    const store = firstStore(cheapState);
    const priceyStore: Store = {
      ...store,
      prices: { ...store.prices, water: 70 },
    };
    const priceyState: GameState = { ...cheapState, stores: [priceyStore] };

    const cheap = playDay(cheapState);
    const pricey = playDay(priceyState);

    expect(cheap.dailyStats[0]?.lostUnits).toBe(0);
    expect(pricey.dailyStats[0]?.lostUnits).toBe(0);
    expect(pricey.dailyStats[0]?.unitsSold).toBeLessThan(cheap.dailyStats[0]?.unitsSold ?? 0);
    expect(pricey.dailyStats[0]?.revenue).toBeLessThan(cheap.dailyStats[0]?.revenue ?? 0);

    // Базовая цена 35 → фактор 1.0, цена 70 → фактор 0.5 (нижняя граница).
    const water = getAvailableProducts('stall').find((product) => product.id === 'water');
    expect(water).toBeDefined();
    if (water) {
      expect(getBaseInterest(cheapState, store, water, 1)).toBeCloseTo(7.2, 10);
      expect(getBaseInterest(priceyState, priceyStore, water, 1)).toBeCloseTo(3.6, 10);
    }
  });
});

describe('playDay: несколько магазинов', () => {
  it('три магазина: у каждого свои итоги, остатки и чеки; сетевая точка продаёт товары 3-го уровня', () => {
    const start = threeStores();
    const next = playDay(start);

    expect(next.day).toBe(2);
    expect(next.dailyStats).toHaveLength(3);
    expect(next.dailyStats.map((summary) => summary.storeId)).toEqual([
      'store-1',
      'store-2',
      'store-3',
    ]);

    const sales = saleOps(next);
    expect(sales).toHaveLength(next.operations.length);
    expect(sales.length).toBeGreaterThan(0);

    for (const summary of next.dailyStats) {
      const summaryStore = next.stores.find((store) => store.id === summary.storeId);
      expect(summaryStore).toBeDefined();
      if (!summaryStore) continue;
      const productCount = getAvailableProducts(summaryStore.format).length;
      expect(summary.day).toBe(1);
      expect(summary.automationEvents).toBe(0);
      // Полки полные, дефицита нет: коэффициент обновляется по каждому доступному товару.
      expect(summary.adaptationUpdates).toBe(productCount);
      expect(summary.adaptationChanges?.length).toBeLessThanOrEqual(productCount);
      expect(summary.lostUnits).toBe(0);

      const storeSales = sales.filter((operation) => operation.storeId === summary.storeId);
      expect(storeSales).toHaveLength(summary.receipts);
      expect(storeSales.reduce((sum, operation) => sum + operation.amount, 0)).toBe(
        summary.revenue,
      );
      expect(
        storeSales.reduce(
          (sum, operation) =>
            sum + operation.items.reduce((itemsSum, item) => itemsSum + item.qty, 0),
          0,
        ),
      ).toBe(summary.unitsSold);
      expect(summary.revenue).toBeGreaterThan(0);
    }

    // Сеть продаёт мороженое и энергетик, обычные магазины — нет.
    const productsOf = (storeId: string) =>
      new Set(
        sales
          .filter((operation) => operation.storeId === storeId)
          .flatMap((operation) => operation.items.map((item) => item.productId)),
      );
    expect(productsOf('store-1').has('icecream')).toBe(true);
    expect(productsOf('store-1').has('energy')).toBe(true);
    expect(productsOf('store-2').has('icecream')).toBe(false);
    expect(productsOf('store-2').has('energy')).toBe(false);
    expect(productsOf('store-3').has('icecream')).toBe(false);

    // Остатки независимы: у флагмана мороженое убыло, у магазинов — не тронуто.
    expect(firstStore(next).stock.icecream).toBeLessThan(40);
    expect(next.stores[1]?.stock.icecream).toBe(30);
    expect(next.stores[2]?.stock.icecream).toBe(30);
    expect(next.stores[1]?.stock.water).toBe(30 - (soldQtyByProduct(next, 'store-2').water ?? 0));
    expect(next.stores[2]?.stock.water).toBe(30 - (soldQtyByProduct(next, 'store-3').water ?? 0));

    // Касса выросла на суммарную выручку всех магазинов.
    const totalRevenue = next.dailyStats.reduce((sum, summary) => sum + summary.revenue, 0);
    expect(totalRevenue).toBe(sumSaleAmounts(next));
    expect(next.cash).toBe(start.cash + totalRevenue);

    assertCashChain(next);
    expect(parseSave(stringifySave(next)).ok).toBe(true);
  });

  it('семь дней подряд на трёх магазинах: инварианты кассы, остатков и итогов сохраняются', () => {
    const initial = threeStores(1, 777);
    const initialSnapshot = structuredClone(initial);
    let state = initial;
    const summaryDays: number[] = [];

    for (let index = 0; index < 7; index += 1) {
      const previous = state;
      const previousSnapshot = structuredClone(previous);
      state = playDay(state);
      // Предыдущее состояние не изменилось.
      expect(previous).toEqual(previousSnapshot);
      summaryDays.push(state.day);
    }

    expect(initial).toEqual(initialSnapshot);
    expect(state.day).toBe(8);
    expect(summaryDays).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(state.dailyStats).toHaveLength(21);
    expect(saleOps(state)).toHaveLength(state.operations.length);
    // Правил нет — операций автоматизации не возникает; адаптация работает после каждого дня.
    expect(state.operations.every((operation) => operation.type === 'SALE')).toBe(true);
    expect(state.automationEvents).toEqual([]);
    expect(state.adaptationEvents.length).toBeGreaterThan(0);
    expect(state.adaptationEvents.length).toBeLessThanOrEqual(500);
    for (const store of state.stores) {
      for (const factor of Object.values(store.demandFactor)) {
        expect(factor).toBeGreaterThanOrEqual(state.config.adaptation.min);
        expect(factor).toBeLessThanOrEqual(state.config.adaptation.max);
      }
    }
    expect(state.cash).toBeGreaterThan(initial.cash);

    // Операции идут по дням 1..7, в каждом дне по три итога магазинов.
    let previousDay = 0;
    for (const operation of state.operations) {
      expect(operation.day).toBeGreaterThanOrEqual(previousDay);
      previousDay = operation.day;
      expect(operation.day).toBeGreaterThanOrEqual(1);
      expect(operation.day).toBeLessThanOrEqual(7);
    }
    for (let day = 1; day <= 7; day += 1) {
      const daySummaries = state.dailyStats.filter((summary) => summary.day === day);
      expect(daySummaries.map((summary) => summary.storeId)).toEqual([
        'store-1',
        'store-2',
        'store-3',
      ]);
      for (const summary of daySummaries) {
        const daySales = state.operations.filter(
          (operation) => operation.day === day && operation.storeId === summary.storeId,
        );
        expect(daySales).toHaveLength(summary.receipts);
        expect(daySales.reduce((sum, operation) => sum + operation.amount, 0)).toBe(
          summary.revenue,
        );
        expect(
          daySales.reduce(
            (sum, operation) =>
              sum + operation.items.reduce((itemsSum, item) => itemsSum + item.qty, 0),
            0,
          ),
        ).toBe(summary.unitsSold);
        expect(summary.lostUnits).toBeGreaterThanOrEqual(0);
        expect(summary.revenue).toBeGreaterThanOrEqual(0);
      }
    }

    // Сумма выручки в итогах = сумме продаж в журнале.
    expect(state.dailyStats.reduce((sum, summary) => sum + summary.revenue, 0)).toBe(
      sumSaleAmounts(state),
    );
    // Остатки = начальные − проданное; нигде не отрицательны.
    for (const initialStore of initial.stores) {
      const finalStore = state.stores.find((store) => store.id === initialStore.id);
      expect(finalStore).toBeDefined();
      if (!finalStore) continue;
      const sold = soldQtyByProduct(state, initialStore.id);
      for (const productId of Object.keys(productMap(0)) as ProductId[]) {
        expect(finalStore.stock[productId]).toBe(initialStore.stock[productId] - sold[productId]);
        expect(finalStore.stock[productId]).toBeGreaterThanOrEqual(0);
      }
      if (finalStore.format === 'shop') {
        expect(finalStore.stock.icecream).toBe(30);
        expect(finalStore.stock.energy).toBe(30);
      }
    }

    assertCashChain(state);
    expect(parseSave(stringifySave(state)).ok).toBe(true);
  });
});

describe('playDay: хуки автоматизации и адаптации', () => {
  function executedEvent(
    storeId: string,
    opId: string,
    overrides: Partial<Extract<AutomationEvent, { status: 'executed' }>> = {},
  ): AutomationEvent {
    return {
      id: `auto-${opId}`,
      day: 1,
      ruleId: 'rule-000001',
      storeId,
      productId: 'water',
      status: 'executed',
      stockBefore: 3,
      stockAfter: 15,
      cashBefore: 8000,
      cashAfter: 7760,
      qty: 12,
      cost: 240,
      opId,
      ...overrides,
    };
  }

  function adaptationEvent(
    storeId: string,
    overrides: Partial<AdaptationEvent> = {},
  ): AdaptationEvent {
    return {
      day: 1,
      storeId,
      productId: 'water',
      sold: 8,
      baseInterest: 7.2,
      ratio: 8 / 7.2,
      factorBefore: 1,
      factorAfter: 1.02,
      censored: false,
      ...overrides,
    };
  }

  it('утренний хук выполняется до продаж, хук адаптации — после; их события и изменения попадают в итоги', () => {
    const start = stallWithStock(
      { water: 3, bread: 2, chocolate: 10, chips: 10 },
      { rngState: 42 },
    );
    const autoPurchase = purchase(start, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 12 }],
      source: 'auto',
      ruleId: 'rule-000001',
    });
    expect(autoPurchase.ok).toBe(true);
    if (!autoPurchase.ok) return;

    const callOrder: string[] = [];
    const seen: {
      automation?: GameState;
      adaptation?: GameState;
      sales?: readonly StoreDaySales[];
    } = {};

    const hooks: DayHooks = {
      runAutomation: (state) => {
        callOrder.push('automation');
        seen.automation = state;
        return {
          state: autoPurchase.value.state,
          events: [executedEvent('store-1', autoPurchase.value.operation.id)],
        };
      },
      applyAdaptation: (state, sales) => {
        callOrder.push('adaptation');
        seen.adaptation = state;
        seen.sales = sales;
        const updated: GameState = {
          ...state,
          stores: state.stores.map((store) =>
            store.id === 'store-1'
              ? { ...store, demandFactor: { ...store.demandFactor, water: 1.1 } }
              : store,
          ),
        };
        return {
          state: updated,
          events: [adaptationEvent('store-1', { sold: sales[0]?.sold.water ?? 0 })],
        };
      },
    };

    const next = playDay(start, hooks);

    expect(callOrder).toEqual(['automation', 'adaptation']);
    expect(seen.automation).toBe(start);
    expect(seen.adaptation).toBeDefined();
    expect(seen.adaptation?.operations[0]).toMatchObject({
      type: 'PURCHASE',
      source: 'auto',
      ruleId: 'rule-000001',
      amount: 240,
    });

    const salesInfo = seen.sales?.[0];
    expect(salesInfo).toBeDefined();
    if (!salesInfo) return;
    expect(seen.sales).toHaveLength(1);
    expect(salesInfo.storeId).toBe('store-1');
    expect(salesInfo.day).toBe(1);
    // Остаток на начало продаж — уже после автоматической поставки: 3 + 12 = 15.
    expect(salesInfo.stockStart.water).toBe(15);
    expect(salesInfo.stockStart.bread).toBe(2);
    expect(salesInfo.baseInterest.water).toBeCloseTo(7.2, 10);
    expect(salesInfo.interest.water).toBeGreaterThan(0);
    expect(salesInfo.sold.water).toBe(salesInfo.interest.water);
    expect(salesInfo.lost.water).toBe(0);
    expect(sumMap(salesInfo.sold) + sumMap(salesInfo.lost)).toBe(sumMap(salesInfo.interest));

    const summary = next.dailyStats[0];
    expect(summary).toMatchObject({
      day: 1,
      storeId: 'store-1',
      automationEvents: 1,
      adaptationUpdates: 1,
    });
    expect(summary?.receipts).toBe(saleOps(next).length);
    expect(summary?.revenue).toBe(sumSaleAmounts(next));

    // Изменение коэффициента из хука адаптации сохранилось в состоянии.
    expect(firstStore(next).demandFactor.water).toBe(1.1);
    // Остаток воды: 15 − продано; касса: 8000 − 240 + выручка.
    expect(firstStore(next).stock.water).toBe(15 - sOldWater(salesInfo));
    expect(next.cash).toBe(8000 - 240 + (summary?.revenue ?? 0));
    expect(next.day).toBe(2);
  });

  function sOldWater(salesInfo: StoreDaySales): number {
    return salesInfo.sold.water;
  }

  it('по умолчанию работают боевые хуки; явные DEFAULT_DAY_HOOKS и пустой объект дают тот же результат', () => {
    const start = stallWithStock(
      { water: 20, bread: 15, chocolate: 10, chips: 10 },
      { rngState: 42 },
    );
    const implicit = playDay(start);

    expect(playDay(start, DEFAULT_DAY_HOOKS)).toEqual(implicit);
    expect(playDay(start, {})).toEqual(implicit);
    // Боевая адаптация оставила сигналы, а не осталась заглушкой.
    expect(implicit.adaptationEvents.length).toBeGreaterThan(0);
    // А заглушки действительно отключают адаптацию.
    const noop = playDay(start, {
      runAutomation: (state) => ({ state, events: [] }),
      applyAdaptation: (state) => ({ state, events: [] }),
    });
    expect(noop.adaptationEvents).toEqual([]);
  });

  it('события хуков считаются по магазинам, а не общей суммой', () => {
    const start = createTestState({
      stores: [
        createTestStore({ id: 'store-1', stock: productMap(20) }),
        createTestStore({ id: 'store-2', name: 'Второй', stock: productMap(20) }),
      ],
      activeStoreId: 'store-1',
      rngState: 11,
    });

    const next = playDay(start, {
      runAutomation: (state) => ({
        state,
        events: [
          executedEvent('store-1', 'op-000001'),
          executedEvent('store-1', 'op-000002'),
          executedEvent('store-2', 'op-000003'),
        ],
      }),
      applyAdaptation: (state) => ({
        state,
        events: [
          adaptationEvent('store-1', { storeId: 'store-1' }),
          adaptationEvent('store-2', { storeId: 'store-2' }),
          adaptationEvent('store-2', { storeId: 'store-2', productId: 'bread' }),
        ],
      }),
    });

    expect(
      next.dailyStats.map((summary) => [
        summary.storeId,
        summary.automationEvents,
        summary.adaptationUpdates,
      ]),
    ).toEqual([
      ['store-1', 2, 1],
      ['store-2', 1, 2],
    ]);
  });

  it('можно передать только один из хуков: второй берётся по умолчанию (боевой)', () => {
    const start = createTestState({
      stores: [
        createTestStore({ id: 'store-1', stock: productMap(20) }),
        createTestStore({ id: 'store-2', name: 'Второй', stock: productMap(20) }),
      ],
      activeStoreId: 'store-1',
      rngState: 11,
    });

    const onlyAutomation = playDay(start, {
      runAutomation: (state) => ({ state, events: [executedEvent('store-2', 'op-000001')] }),
    });
    // Второй хук не передан — работает боевая адаптация: по 4 доступных товара в каждом ларьке.
    expect(
      onlyAutomation.dailyStats.map((summary) => [
        summary.automationEvents,
        summary.adaptationUpdates,
      ]),
    ).toEqual([
      [0, 4],
      [1, 4],
    ]);

    let salesSeen: readonly StoreDaySales[] = [];
    const onlyAdaptation = playDay(start, {
      applyAdaptation: (state, sales) => {
        salesSeen = sales;
        return { state, events: [adaptationEvent('store-2')] };
      },
    });
    expect(salesSeen.map((sales) => sales.storeId)).toEqual(['store-1', 'store-2']);
    expect(salesSeen).toHaveLength(2);
    expect(
      onlyAdaptation.dailyStats.map((summary) => [
        summary.automationEvents,
        summary.adaptationUpdates,
      ]),
    ).toEqual([
      [0, 0],
      [0, 1],
    ]);
  });

  it('хук адаптации видит продажи и потери каждого магазина', () => {
    const start = createTestState({
      stores: [
        createTestStore({ id: 'store-1', stock: productMap(0) }),
        createTestStore({ id: 'store-2', name: 'Второй', stock: productMap(50) }),
      ],
      activeStoreId: 'store-1',
      rngState: 5,
    });
    let salesSeen: readonly StoreDaySales[] = [];

    playDay(start, {
      applyAdaptation: (state, sales) => {
        salesSeen = sales;
        return { state, events: [] };
      },
    });

    const [first, second] = salesSeen;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (!first || !second) return;
    expect(sumMap(first.sold)).toBe(0);
    expect(sumMap(first.lost)).toBeGreaterThan(0);
    expect(sumMap(first.interest)).toBe(sumMap(first.lost));
    expect(sumMap(second.lost)).toBe(0);
    expect(sumMap(second.sold)).toBeGreaterThan(0);
    expect(sumMap(second.interest)).toBe(sumMap(second.sold));
  });
});

describe('playDay: производительность', () => {
  it('3 магазина × 9 товаров: один день считается быстрее 20 мс', () => {
    const start = threeStores(1, 2026);
    // Прогрев: первый вызов включает JIT-компиляцию и создание функций.
    for (let index = 0; index < 3; index += 1) {
      playDay(start);
    }

    let best = Number.POSITIVE_INFINITY;
    for (let index = 0; index < 5; index += 1) {
      const startedAt = performance.now();
      const next = playDay(start);
      const elapsed = performance.now() - startedAt;
      expect(next.dailyStats).toHaveLength(3);
      expect(next.operations.length).toBeGreaterThan(0);
      best = Math.min(best, elapsed);
    }

    expect(best).toBeLessThan(20);
  });
});
