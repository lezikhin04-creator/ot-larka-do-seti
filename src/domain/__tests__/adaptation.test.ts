import { describe, expect, it } from 'vitest';
import {
  applyAdaptation,
  getAdaptationSeries,
  getAdaptationSummary,
  getLastSignal,
  nextDemandFactor,
  resetAdaptation,
  updateAdaptation,
} from '../adaptation';
import {
  ADAPTATION_BUFFER_LIMIT,
  DEFAULT_ADAPTATION_CONFIG,
  PRODUCT_CATALOG,
  PRODUCT_IDS,
} from '../config';
import { playDay } from '../day';
import { parseSave, stringifySave } from '../save';
import type {
  AdaptationConfig,
  AdaptationEvent,
  GameState,
  ProductId,
  ProductNumberMap,
  StoreDaySales,
} from '../types';
import { basePrices, createTestState, createTestStore, productMap } from './fixtures';

const CONFIG = DEFAULT_ADAPTATION_CONFIG;

function sales(overrides: Partial<StoreDaySales> = {}): StoreDaySales {
  return {
    storeId: 'store-1',
    day: 1,
    stockStart: productMap(0),
    baseInterest: productMap(0),
    interest: productMap(0),
    sold: productMap(0),
    lost: productMap(0),
    ...overrides,
  };
}

function map(overrides: Partial<ProductNumberMap>): ProductNumberMap {
  return { ...productMap(0), ...overrides };
}

/** Карта коэффициентов: по умолчанию 1.0 (initial), как у нового магазина. */
function factorMap(overrides: Partial<ProductNumberMap>): ProductNumberMap {
  return { ...productMap(1), ...overrides };
}

/** Одна пара с заданным изменением: удобно для проверки топов и селекторов. */
function event(
  storeId: string,
  productId: ProductId,
  factorBefore: number,
  factorAfter: number,
  overrides: Partial<AdaptationEvent> = {},
): AdaptationEvent {
  return {
    day: 1,
    storeId,
    productId,
    sold: 0,
    baseInterest: 10,
    ratio: 0,
    factorBefore,
    factorAfter,
    censored: factorBefore === factorAfter,
    ...overrides,
  };
}

function totalSold(state: GameState, productId: ProductId): number {
  let total = 0;
  for (const operation of state.operations) {
    if (operation.type !== 'SALE') continue;
    for (const item of operation.items) {
      if (item.productId === productId) total += item.qty;
    }
  }
  return total;
}

describe('nextDemandFactor: формула шага', () => {
  it('ручной расчёт: f + α(ratio − f) + β(1 − f)', () => {
    // 1 + 0.3 × (1.5 − 1) + 0.02 × (1 − 1) = 1.15
    expect(nextDemandFactor(1, 1.5, CONFIG)).toBeCloseTo(1.15, 12);
    // 1 + 0.3 × (0.5 − 1) + 0.02 × (1 − 1) = 0.85
    expect(nextDemandFactor(1, 0.5, CONFIG)).toBeCloseTo(0.85, 12);
    // При ratio = f остаётся только β(1 − f): 1.2 + 0.02 × (−0.2) = 1.196
    expect(nextDemandFactor(1.2, 1.2, CONFIG)).toBeCloseTo(1.196, 12);
    // β тянет коэффициент к 1: f = 0.8, ratio = 0.8 → 0.8 + 0.02 × 0.2 = 0.804
    expect(nextDemandFactor(0.8, 0.8, CONFIG)).toBeCloseTo(0.804, 12);
  });

  it('при f = 1 и ratio = 1 коэффициент остаётся ровно 1', () => {
    expect(nextDemandFactor(1, 1, CONFIG)).toBe(1);
  });

  it('рост при ratio > f и падение при ratio < f', () => {
    expect(nextDemandFactor(1, 2, CONFIG)).toBeGreaterThan(1);
    expect(nextDemandFactor(1, 0, CONFIG)).toBeLessThan(1);
    expect(nextDemandFactor(1, 1.1, CONFIG)).toBeGreaterThan(1);
    expect(nextDemandFactor(1, 0.9, CONFIG)).toBeLessThan(1);
  });

  it('зажимает результат в [min, max]', () => {
    expect(nextDemandFactor(2, 100, CONFIG)).toBe(CONFIG.max);
    expect(nextDemandFactor(0.5, 0, CONFIG)).toBe(CONFIG.min);
    expect(nextDemandFactor(1.9, 100, CONFIG)).toBe(CONFIG.max);
    expect(nextDemandFactor(0.6, 0, CONFIG)).toBe(CONFIG.min);
  });

  it('использует переданную конфигурацию, а не константы', () => {
    const custom: AdaptationConfig = { initial: 1, alpha: 0.5, beta: 0.1, min: 0.25, max: 4 };
    // 1.5 + 0.5 × (2 − 1.5) + 0.1 × (1 − 1.5) = 1.5 + 0.25 − 0.05 = 1.7
    expect(nextDemandFactor(1.5, 2, custom)).toBeCloseTo(1.7, 12);
    // 0.5 + 0.5 × (0 − 0.5) + 0.1 × (1 − 0.5) = 0.3
    expect(nextDemandFactor(0.5, 0, custom)).toBeCloseTo(0.3, 12);
    // 0.4 + 0.9 × (0 − 0.4) + 0.1 × (1 − 0.4) = 0.1 → зажим до min = 0.25
    expect(nextDemandFactor(0.4, 0, { ...custom, alpha: 0.9 })).toBe(0.25);
    expect(nextDemandFactor(3, 10, custom)).toBeLessThanOrEqual(4);
  });
});

describe('updateAdaptation: один магазин за день', () => {
  it('обновляет доступные товары по формуле и пишет события для каждого', () => {
    const state = createTestState({
      stores: [
        createTestStore({
          stock: map({ water: 10, bread: 10, chocolate: 10, chips: 10 }),
          demandFactor: factorMap({ chocolate: 1.2 }),
        }),
      ],
    });
    const snapshot = structuredClone(state);
    const daySales = sales({
      stockStart: map({ water: 10, bread: 10, chocolate: 10, chips: 5 }),
      baseInterest: map({ water: 10, bread: 10, chocolate: 10, chips: 10 }),
      sold: map({ water: 15, bread: 0, chocolate: 12, chips: 3 }),
      lost: map({ chips: 2 }),
    });

    const result = updateAdaptation(state, 1, 'store-1', daySales);
    expect(result.events).toHaveLength(4);
    // Ларёк: только 4 товара tier 1, остальные не трогаются.
    expect(result.events.map((item) => item.productId)).toEqual([
      'water',
      'bread',
      'chocolate',
      'chips',
    ]);

    const store = result.state.stores[0]!;
    // water: ratio = 15/10 = 1.5, 1 + 0.3×0.5 = 1.15
    expect(store.demandFactor.water).toBeCloseTo(1.15, 12);
    expect(result.events[0]).toMatchObject({
      day: 1,
      storeId: 'store-1',
      productId: 'water',
      sold: 15,
      baseInterest: 10,
      ratio: 1.5,
      factorBefore: 1,
      censored: false,
    });
    expect(result.events[0]?.factorAfter).toBeCloseTo(1.15, 12);

    // bread: ratio = 0 → 1 + 0.3×(−1) = 0.7
    expect(store.demandFactor.bread).toBeCloseTo(0.7, 12);
    expect(result.events[1]).toMatchObject({
      productId: 'bread',
      ratio: 0,
      censored: false,
    });
    expect(result.events[1]?.factorAfter).toBeCloseTo(0.7, 12);

    // chocolate: ratio = 1.2, f = 1.2 → остаётся β(1 − f) = −0.004
    expect(store.demandFactor.chocolate).toBeCloseTo(1.196, 12);
    expect(result.events[2]).toMatchObject({
      productId: 'chocolate',
      ratio: 1.2,
      factorBefore: 1.2,
      censored: false,
    });

    // chips: потерянные продажи → цензурировано, коэффициент не меняется.
    expect(store.demandFactor.chips).toBe(1);
    expect(result.events[3]).toMatchObject({
      productId: 'chips',
      sold: 3,
      factorBefore: 1,
      factorAfter: 1,
      censored: true,
    });

    // Недоступные товары ларька не меняются и событий не дают.
    expect(store.demandFactor.milk).toBe(1);
    expect(store.demandFactor.energy).toBe(1);

    // Исходное состояние не мутировано, журнал пополнен.
    expect(state).toEqual(snapshot);
    expect(state.adaptationEvents).toEqual([]);
    expect(result.state.adaptationEvents).toEqual(result.events);
    expect(result.state.adaptationEvents).not.toBe(result.events);
    expect(result.state.stores[0]?.demandFactor).not.toBe(state.stores[0]?.demandFactor);
    expect(parseSave(stringifySave(result.state)).ok).toBe(true);
  });

  it('цензурирует товар с нулевым остатком на начало дня (stockStart = 0)', () => {
    const state = createTestState({
      stores: [createTestStore({ demandFactor: factorMap({ water: 1.4 }) })],
    });
    const result = updateAdaptation(
      state,
      3,
      'store-1',
      sales({
        day: 3,
        stockStart: map({ water: 0 }),
        baseInterest: map({ water: 10 }),
        sold: map({ water: 0 }),
      }),
    );
    expect(result.events[0]).toMatchObject({
      day: 3,
      productId: 'water',
      factorBefore: 1.4,
      factorAfter: 1.4,
      censored: true,
    });
    expect(result.state.stores[0]?.demandFactor.water).toBe(1.4);
    // Остальные товары ларька без остатка на начало — тоже цензурированы.
    expect(result.events.every((item) => item.censored)).toBe(true);
    expect(result.state.stores[0]?.demandFactor.bread).toBe(1);
  });

  it('нецензурированный день с нулевым baseInterest даёт ratio = 0 (коэффициент падает)', () => {
    const state = createTestState({
      stores: [createTestStore({ demandFactor: factorMap({ water: 1.2 }) })],
    });
    const result = updateAdaptation(
      state,
      2,
      'store-1',
      sales({
        stockStart: map({ water: 5 }),
        baseInterest: map({ water: 0 }),
        sold: map({ water: 0 }),
      }),
    );
    const water = result.events.find((item) => item.productId === 'water')!;
    expect(water).toMatchObject({ ratio: 0, factorBefore: 1.2, censored: false });
    // 1.2 + 0.3 × (0 − 1.2) + 0.02 × (1 − 1.2) = 1.2 − 0.36 − 0.004 = 0.836
    expect(water.factorAfter).toBeCloseTo(0.836, 12);
    expect(result.state.stores[0]?.demandFactor.water).toBeCloseTo(0.836, 12);
  });

  it('магазин формата shop обновляет 7 товаров, network — 9', () => {
    const shop = createTestState({
      stores: [createTestStore({ format: 'shop', demandFactor: productMap(1) })],
    });
    const shopResult = updateAdaptation(
      shop,
      1,
      'store-1',
      sales({ stockStart: productMap(10), baseInterest: productMap(10), sold: productMap(10) }),
    );
    expect(shopResult.events).toHaveLength(7);
    expect(shopResult.events.every((item) => item.ratio === 1 && !item.censored)).toBe(true);
    expect(shopResult.events.every((item) => item.factorAfter === 1)).toBe(true);

    const network = createTestState({
      stores: [createTestStore({ format: 'network', demandFactor: productMap(1) })],
    });
    const networkResult = updateAdaptation(
      network,
      1,
      'store-1',
      sales({ stockStart: productMap(10), baseInterest: productMap(10), sold: productMap(20) }),
    );
    expect(networkResult.events).toHaveLength(9);
    // ratio = 2 → 1 + 0.3 × 1 = 1.3
    expect(networkResult.state.stores[0]?.demandFactor.energy).toBeCloseTo(1.3, 12);
    expect(networkResult.state.stores[0]?.demandFactor.water).toBeCloseTo(1.3, 12);
  });

  it('не выходит за границы [0.5, 2.0] при многократных обновлениях', () => {
    let state = createTestState({
      stores: [createTestStore({ format: 'network', demandFactor: productMap(1) })],
    });
    for (let day = 1; day <= 40; day += 1) {
      state = updateAdaptation(
        state,
        day,
        'store-1',
        sales({
          day,
          stockStart: productMap(10),
          baseInterest: map({ water: 10 }),
          sold: map({ water: 100 }),
        }),
      ).state;
    }
    expect(state.stores[0]?.demandFactor.water).toBe(CONFIG.max);
    // Остальные товары продавались по 0 → коэффициент ушёл к минимуму.
    expect(state.stores[0]?.demandFactor.bread).toBe(CONFIG.min);
    for (const productId of PRODUCT_IDS) {
      const factor = state.stores[0]?.demandFactor[productId] ?? 0;
      expect(factor).toBeGreaterThanOrEqual(CONFIG.min);
      expect(factor).toBeLessThanOrEqual(CONFIG.max);
    }
  });

  it('использует индивидуальный config.adaptation состояния', () => {
    const config: AdaptationConfig = { initial: 1, alpha: 0.5, beta: 0, min: 0.25, max: 4 };
    const state = createTestState({
      config: { adaptation: config },
      stores: [createTestStore({ format: 'network', demandFactor: productMap(1) })],
    });
    const result = updateAdaptation(
      state,
      1,
      'store-1',
      sales({
        stockStart: productMap(10),
        baseInterest: map({ water: 10 }),
        sold: map({ water: 20 }),
      }),
    );
    // 1 + 0.5 × (2 − 1) = 1.5
    expect(result.state.stores[0]?.demandFactor.water).toBeCloseTo(1.5, 12);
  });

  it('при отсутствии значения коэффициента берёт initial из конфига', () => {
    const store = createTestStore();
    const broken = {
      ...store,
      demandFactor: { ...store.demandFactor, water: undefined as unknown as number },
    };
    const state = createTestState({ stores: [broken] });
    const result = updateAdaptation(
      state,
      1,
      'store-1',
      sales({
        stockStart: map({ water: 5 }),
        baseInterest: map({ water: 10 }),
        sold: map({ water: 15 }),
      }),
    );
    const water = result.events.find((item) => item.productId === 'water')!;
    expect(water.factorBefore).toBe(CONFIG.initial);
    expect(result.state.stores[0]?.demandFactor.water).toBeCloseTo(1.15, 12);
  });

  it('добавляет события к уже накопленным и хранит только последние 500', () => {
    const existing: AdaptationEvent[] = [];
    for (let index = 0; index < 499; index += 1) {
      existing.push(event('store-other', 'water', 1, 1, { day: index + 1 }));
    }
    const state = createTestState({
      adaptationEvents: existing,
      stores: [createTestStore({ format: 'network' })],
    });
    const result = updateAdaptation(
      state,
      100,
      'store-1',
      sales({
        day: 100,
        stockStart: productMap(10),
        baseInterest: productMap(10),
        sold: productMap(10),
      }),
    );
    // 499 + 9 = 508 → остаются последние 500: удалены 8 самых старых.
    expect(result.events).toHaveLength(9);
    expect(result.state.adaptationEvents).toHaveLength(ADAPTATION_BUFFER_LIMIT);
    expect(ADAPTATION_BUFFER_LIMIT).toBe(500);
    const stored = result.state.adaptationEvents;
    expect(stored[0]).toEqual(existing[8]);
    expect(stored[0]).toBe(existing[8]);
    expect(stored[0]?.day).toBe(9);
    expect(stored.slice(-9)).toEqual(result.events);
    // Возвращённые события — полный список новых, а не только попавшие в буфер.
    expect(result.events.every((item) => item.day === 100)).toBe(true);
    expect(stored.length).toBe(500);
  });

  it('бросает Error, если магазин не найден', () => {
    const state = createTestState();
    expect(() => updateAdaptation(state, 1, 'store-404', sales())).toThrow(/store-404/);
  });
});

describe('applyAdaptation: хук для всех магазинов', () => {
  it('обновляет каждый магазин независимо и собирает события по порядку', () => {
    const state = createTestState({
      stores: [
        createTestStore({
          id: 'store-1',
          stock: map({ water: 10 }),
          demandFactor: productMap(1),
        }),
        createTestStore({
          id: 'store-2',
          name: 'Второй',
          format: 'network',
          stock: map({ water: 10 }),
          demandFactor: productMap(1),
        }),
      ],
      activeStoreId: 'store-1',
    });
    const first = sales({
      storeId: 'store-1',
      stockStart: map({ water: 10 }),
      baseInterest: map({ water: 10 }),
      sold: map({ water: 15 }),
    });
    const second = sales({
      storeId: 'store-2',
      stockStart: map({ water: 10 }),
      baseInterest: map({ water: 10 }),
      sold: map({ water: 5 }),
    });

    const result = applyAdaptation(state, [first, second]);
    expect(result.events).toHaveLength(4 + 9);
    expect(result.events.slice(0, 4).every((item) => item.storeId === 'store-1')).toBe(true);
    expect(result.events.slice(4).every((item) => item.storeId === 'store-2')).toBe(true);
    expect(result.state.stores[0]?.demandFactor.water).toBeCloseTo(1.15, 12);
    expect(result.state.stores[1]?.demandFactor.water).toBeCloseTo(0.85, 12);
    expect(state.adaptationEvents).toEqual([]);
    expect(result.state.adaptationEvents).toEqual(result.events);
  });

  it('пустой список магазинов возвращает то же состояние без событий', () => {
    const state = createTestState();
    const result = applyAdaptation(state, []);
    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });
});

describe('resetAdaptation: сброс адаптации', () => {
  function adaptedState(): GameState {
    let state = createTestState({
      day: 5,
      cash: 12345,
      ownerWithdrawn: 500,
      stores: [
        createTestStore({
          format: 'shop',
          stock: map({ water: 7, bread: 3 }),
          prices: { ...basePrices(), water: 42 },
          demandFactor: factorMap({ water: 1.6, bread: 0.7, milk: 1.3, coffee: 0.9 }),
        }),
      ],
      rules: [
        {
          id: 'rule-000001',
          storeId: 'store-1',
          productId: 'water',
          enabled: true,
          threshold: 2,
          targetStock: 10,
          createdDay: 2,
        },
      ],
      automationEvents: [
        {
          id: 'auto-000001',
          day: 4,
          ruleId: 'rule-000001',
          storeId: 'store-1',
          productId: 'water',
          status: 'skipped_insufficient_funds',
          stockBefore: 2,
          stockAfter: 2,
          cashBefore: 10,
          cashAfter: 10,
          qty: 8,
          cost: 160,
          shortfall: 150,
        },
      ],
    });
    state = updateAdaptation(
      state,
      4,
      'store-1',
      sales({
        day: 4,
        stockStart: map({ water: 7 }),
        baseInterest: map({ water: 10 }),
        sold: map({ water: 14 }),
      }),
    ).state;
    return state;
  }

  it('возвращает все коэффициенты к initial, очищает журнал и пишет запись о сбросе', () => {
    const state = adaptedState();
    const snapshot = structuredClone(state);
    expect(state.stores[0]?.demandFactor.water).not.toBe(1);
    expect(state.adaptationEvents.length).toBeGreaterThan(0);

    const reset = resetAdaptation(state);
    const store = reset.stores[0]!;
    for (const productId of PRODUCT_IDS) {
      expect(store.demandFactor[productId]).toBe(state.config.adaptation.initial);
      expect(store.demandFactor[productId]).toBe(1);
    }
    expect(reset.adaptationEvents).toEqual([]);
    expect(reset.adaptationResets).toEqual([{ day: 5 }]);

    // Прошлые операции, деньги, остатки, цены, правила и автоматизация не меняются.
    expect(reset.operations).toEqual(state.operations);
    expect(reset.operations).toBe(state.operations);
    expect(reset.cash).toBe(12345);
    expect(reset.ownerWithdrawn).toBe(500);
    expect(reset.initialCash).toBe(state.initialCash);
    expect(store.stock).toEqual(state.stores[0]?.stock);
    expect(store.prices).toEqual(state.stores[0]?.prices);
    expect(store.id).toBe('store-1');
    expect(reset.rules).toEqual(state.rules);
    expect(reset.automationEvents).toEqual(state.automationEvents);
    expect(reset.dailyStats).toEqual(state.dailyStats);
    expect(reset.day).toBe(5);
    expect(reset.milestones).toEqual(state.milestones);

    // Иммутабельность: исходное состояние не изменилось.
    expect(state).toEqual(snapshot);
    expect(state.stores[0]?.demandFactor.water).not.toBe(1);
    expect(reset.stores[0]?.demandFactor).not.toBe(state.stores[0]?.demandFactor);
    expect(parseSave(stringifySave(reset)).ok).toBe(true);
  });

  it('несколько сбросов накапливаются в adaptationResets', () => {
    const first = resetAdaptation(adaptedState());
    const later: GameState = { ...first, day: 9 };
    const second = resetAdaptation(later);
    expect(second.adaptationResets).toEqual([{ day: 5 }, { day: 9 }]);
    expect(first.adaptationResets).toEqual([{ day: 5 }]);
  });

  it('использует config.adaptation.initial при сбросе', () => {
    const state = adaptedState();
    const custom: GameState = {
      ...state,
      config: { adaptation: { ...state.config.adaptation, initial: 1.2 } },
    };
    const reset = resetAdaptation(custom);
    for (const productId of PRODUCT_IDS) {
      expect(reset.stores[0]?.demandFactor[productId]).toBe(1.2);
    }
  });

  it('сбрасывает адаптацию во всех магазинах сети', () => {
    const first = createTestStore({ id: 'store-1', demandFactor: factorMap({ water: 1.7 }) });
    const second = createTestStore({
      id: 'store-2',
      name: 'Второй',
      format: 'shop',
      demandFactor: factorMap({ bread: 0.6 }),
    });
    const state = createTestState({ stores: [first, second], activeStoreId: 'store-1' });
    const reset = resetAdaptation(state);
    expect(reset.stores).toHaveLength(2);
    expect(reset.stores[0]?.demandFactor).toEqual(productMap(1));
    expect(reset.stores[1]?.demandFactor).toEqual(productMap(1));
    expect(reset.stores[0]?.demandFactor).not.toBe(reset.stores[1]?.demandFactor);
  });
});

describe('селекторы адаптации', () => {
  it('getAdaptationSummary на пустом журнале: без изменений и границ', () => {
    const state = createTestState();
    const summary = getAdaptationSummary(state);
    expect(summary).toEqual({
      topGrowth: [],
      topDecline: [],
      changes: [],
      updates: 0,
      censored: 0,
      resets: 0,
      fromDay: null,
      toDay: null,
    });
  });

  it('getAdaptationSummary: считает обновления, цензурирование, ресеты и изменение от первого события', () => {
    const start = createTestState({
      stores: [
        createTestStore({
          format: 'network',
          demandFactor: factorMap({ water: 1.4, bread: 0.8 }),
        }),
      ],
    });
    const afterDay1 = updateAdaptation(
      start,
      1,
      'store-1',
      sales({
        day: 1,
        stockStart: map({ water: 10, bread: 10 }),
        baseInterest: map({ water: 10, bread: 10 }),
        sold: map({ water: 20, bread: 0 }),
      }),
    ).state;
    const afterDay2 = updateAdaptation(
      afterDay1,
      2,
      'store-1',
      sales({
        day: 2,
        stockStart: map({ water: 10, bread: 0 }),
        baseInterest: map({ water: 10, bread: 10 }),
        sold: map({ water: 10, bread: 0 }),
      }),
    ).state;
    const resetLater = resetAdaptation({ ...afterDay2, adaptationEvents: [] });
    // Первый сброс добавил запись, но журнал сигналов искусственно очищен —
    // проверим сводку по пустому журналу с ненулевыми коэффициентами.
    expect(resetLater.adaptationResets).toHaveLength(1);

    const summary = getAdaptationSummary(afterDay2);
    // 2 дня × 9 товаров = 18 событий. День 1: остаток был только у water и bread
    // (7 цензурированных), день 2: только у water (8 цензурированных).
    const totalEvents = afterDay2.adaptationEvents.length;
    expect(totalEvents).toBe(18);
    expect(summary.censored).toBe(15);
    expect(summary.updates).toBe(3);
    expect(summary.resets).toBe(0);
    expect(summary.fromDay).toBe(1);
    expect(summary.toDay).toBe(2);

    const waterChange = summary.changes.find((change) => change.productId === 'water')!;
    // factorBefore первого события water = 1.4 (стартовый), after = текущий.
    expect(waterChange.factorBefore).toBe(1.4);
    expect(waterChange.factorAfter).toBe(afterDay2.stores[0]?.demandFactor.water);
    expect(waterChange.delta).toBeCloseTo((afterDay2.stores[0]?.demandFactor.water ?? 0) - 1.4, 12);
    // bread: 0.8 → ... после двух дней падений; delta отрицательная.
    const breadChange = summary.changes.find((change) => change.productId === 'bread')!;
    expect(breadChange.delta).toBeLessThan(0);
    expect(summary.topDecline[0]?.productId).toBe('bread');
    // Коэффициенты отсортированы по убыванию |delta|.
    for (let index = 1; index < summary.changes.length; index += 1) {
      const previous = summary.changes[index - 1]!;
      const current = summary.changes[index]!;
      expect(Math.abs(previous.delta)).toBeGreaterThanOrEqual(Math.abs(current.delta));
    }
    expect(summary.changes.every((change) => Math.abs(change.delta) > 1e-9)).toBe(true);

    // Сводка после сброса: журнал пуст, изменений нет, resets = 1.
    const afterReset = getAdaptationSummary(resetLater);
    expect(afterReset.updates).toBe(0);
    expect(afterReset.censored).toBe(0);
    expect(afterReset.changes).toEqual([]);
    expect(afterReset.resets).toBe(1);
    expect(afterReset.fromDay).toBeNull();
    expect(afterReset.toDay).toBeNull();
  });

  it('getAdaptationSummary: топ-5 роста и топ-5 падения по |delta|', () => {
    const products: ProductId[] = [...PRODUCT_IDS];
    // 5 товаров растут (0.05 … 0.01), 4 падают (−0.01 … −0.04).
    const factors = Object.fromEntries(
      products.map((id, index) => [
        id,
        index < 5 ? 1 + 0.01 * (5 - index) : 1 - 0.01 * (index - 4),
      ]),
    );
    const store = createTestStore({ format: 'network', demandFactor: factorMap(factors) });
    const state = createTestState({ stores: [store] });
    const summary = getAdaptationSummary(state);
    expect(summary.changes).toHaveLength(9);
    expect(summary.topGrowth).toHaveLength(5);
    expect(summary.topDecline).toHaveLength(4);
    expect(summary.topGrowth.map((change) => change.productId)).toEqual(products.slice(0, 5));
    summary.topGrowth.forEach((change, index) => {
      expect(change.delta).toBeCloseTo(0.05 - index * 0.01, 12);
    });
    // Падение: максимальное по модулю у 9-го товара (delta −0.04).
    expect(summary.topDecline[0]?.productId).toBe(products[8]);
    expect(summary.topDecline[0]?.delta).toBeCloseTo(-0.04, 12);
    expect(summary.topDecline.map((change) => change.productId)).toEqual([
      products[8],
      products[7],
      products[6],
      products[5],
    ]);
    // Общий список отсортирован по убыванию |delta|; при равном |delta|
    // (bread +0.04 и energy −0.04) порядок — по id товара.
    expect(summary.changes[0]?.productId).toBe(products[0]);
    expect(summary.changes[1]?.productId).toBe(products[1]);
    expect(summary.changes[2]?.productId).toBe(products[8]);
  });

  it('getAdaptationSummary учитывает только доступные товары магазина', () => {
    const stall = createTestStore({
      demandFactor: factorMap({ water: 1.5, milk: 1.8, energy: 0.4 }),
    });
    const state = createTestState({ stores: [stall] });
    const summary = getAdaptationSummary(state);
    expect(summary.changes.map((change) => change.productId)).toEqual(['water']);
    // milk и energy недоступны ларьку — в сводку не попадают.
  });

  it('getAdaptationSeries: стартовая точка (день 0, initial) и события только выбранной пары', () => {
    const state = createTestState({
      stores: [
        createTestStore({ id: 'store-1', format: 'network' }),
        createTestStore({ id: 'store-2', name: 'Второй', format: 'network' }),
      ],
      adaptationEvents: [
        event('store-1', 'water', 1, 1.1, { day: 1 }),
        event('store-2', 'water', 1, 1.5, { day: 1 }),
        event('store-1', 'bread', 1, 0.9, { day: 1 }),
        event('store-1', 'water', 1.1, 1.1, { day: 2, censored: true }),
        event('store-1', 'water', 1.1, 1.2, { day: 3 }),
      ],
    });
    expect(getAdaptationSeries(state, 'store-1', 'water')).toEqual([
      { day: 0, factor: 1 },
      { day: 1, factor: 1.1 },
      { day: 2, factor: 1.1 },
      { day: 3, factor: 1.2 },
    ]);
    expect(getAdaptationSeries(state, 'store-2', 'water')).toEqual([
      { day: 0, factor: 1 },
      { day: 1, factor: 1.5 },
    ]);
    expect(getAdaptationSeries(state, 'store-2', 'bread')).toEqual([{ day: 0, factor: 1 }]);
    expect(getAdaptationSeries(state, 'store-404', 'water')).toEqual([{ day: 0, factor: 1 }]);

    const custom = createTestState({
      config: { adaptation: { ...CONFIG, initial: 1.2 } },
      adaptationEvents: [event('store-1', 'water', 1.2, 1.3, { day: 1 })],
    });
    expect(getAdaptationSeries(custom, 'store-1', 'water')).toEqual([
      { day: 0, factor: 1.2 },
      { day: 1, factor: 1.3 },
    ]);
  });

  it('getLastSignal: последний сигнал пары или null', () => {
    const last = event('store-1', 'water', 1.1, 1.2, { day: 3 });
    const state = createTestState({
      adaptationEvents: [
        event('store-1', 'water', 1, 1.1, { day: 1 }),
        event('store-1', 'bread', 1, 0.9, { day: 2 }),
        last,
      ],
    });
    expect(getLastSignal(state, 'store-1', 'water')).toEqual(last);
    expect(getLastSignal(state, 'store-1', 'water')).toBe(last);
    expect(getLastSignal(state, 'store-1', 'chips')).toBeNull();
    expect(getLastSignal(createTestState(), 'store-1', 'water')).toBeNull();
  });
});

describe('влияние адаптации на будущие продажи', () => {
  function runDays(initialFactor: number, days: number, seed = 42): GameState {
    let state = createTestState({
      day: 1,
      rngState: seed,
      stores: [
        createTestStore({
          stock: map({ water: 999, bread: 999, chocolate: 999, chips: 999 }),
          demandFactor: factorMap({ water: initialFactor }),
        }),
      ],
    });
    for (let day = 1; day <= days; day += 1) {
      state = playDay(state);
    }
    return state;
  }

  it('высокий коэффициент продаёт больше единиц, низкий — меньше при одинаковом seed', () => {
    const high = runDays(1.6, 14);
    const base = runDays(1, 14);
    const low = runDays(0.5, 14);

    const highSold = totalSold(high, 'water');
    const baseSold = totalSold(base, 'water');
    const lowSold = totalSold(low, 'water');
    expect(highSold).toBeGreaterThan(baseSold);
    expect(baseSold).toBeGreaterThan(lowSold);

    // Коэффициенты не цензурировались (остаток был с запасом) и не остались на месте.
    expect(high.adaptationEvents.filter((item) => item.productId === 'water')).toHaveLength(14);
    expect(high.adaptationEvents.some((item) => item.productId === 'water' && item.censored)).toBe(
      false,
    );
    expect(high.stores[0]?.demandFactor.water).not.toBe(1.6);

    // Тот же seed — тот же результат.
    expect(runDays(1.6, 14)).toEqual(high);
  });

  it('адаптация сохраняется и восстанавливается через JSON без потерь', () => {
    const state = runDays(1.3, 5);
    const serialized = stringifySave(state);
    const parsed = parseSave(serialized);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.state).toEqual(state);
    expect(parsed.state.adaptationEvents).toEqual(state.adaptationEvents);
    expect(parsed.state.stores[0]?.demandFactor).toEqual(state.stores[0]?.demandFactor);
    expect(parsed.migratedFrom).toBeNull();
    // Итоги дней содержат adaptationChanges с валидными delta.
    const withChanges = state.dailyStats.filter(
      (summary) => (summary.adaptationChanges?.length ?? 0) > 0,
    );
    expect(withChanges.length).toBeGreaterThan(0);
    for (const summary of withChanges) {
      for (const change of summary.adaptationChanges ?? []) {
        expect(change.storeId).toBe(summary.storeId);
        expect(change.delta).toBeCloseTo(change.factorAfter - change.factorBefore, 12);
      }
    }
    expect(PRODUCT_CATALOG.water.baseDemand).toBe(8);
  });
});
