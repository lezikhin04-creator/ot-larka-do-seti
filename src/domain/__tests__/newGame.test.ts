import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ADAPTATION_CONFIG,
  GAME_STATE_VERSION,
  INITIAL_CASH,
  PRODUCT_IDS,
  PRODUCTS,
  START_STORE_NAME,
} from '../config';
import { createBasePrices, createNewGame } from '../newGame';
import { parseSave, stringifySave } from '../save';
import { UINT32_MAX } from '../rng';

const FIXED_DATE = new Date('2026-01-05T09:00:00.000Z');

describe('createNewGame', () => {
  it('создаёт стартовый мир: касса 8 000 ₽, день 1, один ларёк', () => {
    const state = createNewGame(42, FIXED_DATE);

    expect(state.version).toBe(GAME_STATE_VERSION);
    expect(state.createdAt).toBe(FIXED_DATE.toISOString());
    expect(state.day).toBe(1);
    expect(state.cash).toBe(INITIAL_CASH);
    expect(state.initialCash).toBe(INITIAL_CASH);
    expect(state.ownerWithdrawn).toBe(0);
    expect(state.stores).toHaveLength(1);
    expect(state.activeStoreId).toBe(state.stores[0]?.id);
  });

  it('магазин «Ларёк у дома»: формат stall, пустые полки, базовые цены, коэффициент 1.0', () => {
    const state = createNewGame(42, FIXED_DATE);
    const store = state.stores[0];

    expect(store).toBeDefined();
    if (!store) return;

    expect(store.id).toBe('store-000001');
    expect(store.name).toBe(START_STORE_NAME);
    expect(store.format).toBe('stall');
    expect(store.openedDay).toBe(1);

    for (const product of PRODUCTS) {
      expect(store.stock[product.id]).toBe(0);
      expect(store.prices[product.id]).toBe(product.basePrice);
      expect(store.demandFactor[product.id]).toBe(1.0);
    }
    expect(Object.keys(store.stock).sort()).toEqual([...PRODUCT_IDS].sort());
    expect(Object.keys(store.prices).sort()).toEqual([...PRODUCT_IDS].sort());
    expect(Object.keys(store.demandFactor).sort()).toEqual([...PRODUCT_IDS].sort());
  });

  it('журналы и счётчики пусты, онбординг не пройден', () => {
    const state = createNewGame(42, FIXED_DATE);

    expect(state.operations).toEqual([]);
    expect(state.rules).toEqual([]);
    expect(state.automationEvents).toEqual([]);
    expect(state.adaptationEvents).toEqual([]);
    expect(state.adaptationResets).toEqual([]);
    expect(state.dailyStats).toEqual([]);
    expect(state.milestones).toEqual({ shopDay: null, networkDay: null, thirdStoreDay: null });
    expect(state.config.adaptation).toEqual(DEFAULT_ADAPTATION_CONFIG);
    expect(state.onboarding).toEqual({ dismissed: false });
    expect(state.nextIds).toEqual({ operation: 1, rule: 1, automationEvent: 1, store: 2 });
    expect(state.rngState).toBe(42);
  });

  it('проходит валидацию схемы сохранения и переживает сериализацию', () => {
    const state = createNewGame(42, FIXED_DATE);
    const parsed = parseSave(stringifySave(state, { now: FIXED_DATE }));

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state).toEqual(state);
    }
  });

  it('все суммы и цены — целые числа', () => {
    const state = createNewGame(42, FIXED_DATE);
    expect(Number.isInteger(state.cash)).toBe(true);
    expect(Number.isInteger(state.initialCash)).toBe(true);
    for (const value of Object.values(state.stores[0]?.prices ?? {})) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });

  it('детерминизм: одинаковый seed и дата дают одинаковое состояние', () => {
    expect(createNewGame(42, FIXED_DATE)).toEqual(createNewGame(42, FIXED_DATE));
  });

  it('разные seed дают разное состояние RNG', () => {
    expect(createNewGame(42, FIXED_DATE).rngState).toBe(42);
    expect(createNewGame(43, FIXED_DATE).rngState).toBe(43);
    expect(createNewGame(42, FIXED_DATE)).not.toEqual(createNewGame(43, FIXED_DATE));
  });

  it('seed приводится к uint32: отрицательный и большой seed нормализуются', () => {
    expect(createNewGame(-1, FIXED_DATE).rngState).toBe(UINT32_MAX);
    expect(createNewGame(2 ** 32 + 5, FIXED_DATE).rngState).toBe(5);
  });

  it('без seed создаёт корректную игру со случайным uint32-состоянием RNG', () => {
    const first = createNewGame();
    const second = createNewGame();

    for (const state of [first, second]) {
      expect(Number.isInteger(state.rngState)).toBe(true);
      expect(state.rngState).toBeGreaterThanOrEqual(0);
      expect(state.rngState).toBeLessThanOrEqual(UINT32_MAX);
      expect(parseSave(stringifySave(state)).ok).toBe(true);
    }
    expect(first.stores[0]?.id).toBe(second.stores[0]?.id);
  });

  it('два состояния не разделяют вложенные объекты', () => {
    const first = createNewGame(1, FIXED_DATE);
    const second = createNewGame(1, FIXED_DATE);

    const firstStore = first.stores[0];
    const secondStore = second.stores[0];
    expect(firstStore).toBeDefined();
    expect(secondStore).toBeDefined();
    if (!firstStore || !secondStore) return;

    firstStore.stock.water = 99;
    firstStore.prices.water = 999;
    firstStore.demandFactor.water = 2;

    expect(secondStore.stock.water).toBe(0);
    expect(secondStore.prices.water).toBe(35);
    expect(secondStore.demandFactor.water).toBe(1);
    expect(first.config.adaptation).not.toBe(second.config.adaptation);
  });
});

describe('createBasePrices', () => {
  it('возвращает базовые цены всех товаров и новый объект при каждом вызове', () => {
    const first = createBasePrices();
    const second = createBasePrices();
    for (const product of PRODUCTS) {
      expect(first[product.id]).toBe(product.basePrice);
    }
    expect(first).not.toBe(second);
    first.water = 1;
    expect(second.water).toBe(35);
  });
});
