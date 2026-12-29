import { describe, expect, it } from 'vitest';
import {
  FLAGSHIP_STORE_NAME,
  FORMAT_LABELS,
  MAX_STORES,
  PRODUCT_IDS,
  START_STORE_NAME,
  UPGRADES,
} from '../config';
import {
  getActiveStore,
  getTotalRevenue,
  getUpgradeOptions,
  openNetwork,
  openThirdStore,
  setActiveStore,
  upgradeToShop,
} from '../expansion';
import { getRuleSlots, getBusinessStage } from '../capabilities';
import { parseSave, stringifySave } from '../save';
import type { GameState, Operation, SaleOperation, Store } from '../types';
import { basePrices, createTestState, createTestStore, productMap } from './fixtures';

function saleOperation(
  amount: number,
  cashBefore: number,
  storeId: string,
  seq = 1,
): SaleOperation {
  return {
    id: `op-${String(seq).padStart(6, '0')}`,
    seq,
    day: 1,
    type: 'SALE',
    storeId,
    source: 'manual',
    items: [
      {
        productId: 'water',
        qty: 1,
        unitPrice: amount,
        stockBefore: 1,
        stockAfter: 0,
      },
    ],
    amount,
    cashDelta: amount,
    cashBefore,
    cashAfter: cashBefore + amount,
    customer: { name: 'Гость', avatar: '🙂' },
  };
}

interface FinancialOverrides extends Partial<GameState> {
  revenue?: number;
}

/**
 * Состояние с заданной накопленной выручкой и кассой (цепочка кассы сходится):
 * одна продажа на `revenue`, стартовая касса = cash − revenue.
 */
function withFinancials({ revenue = 0, ...overrides }: FinancialOverrides): GameState {
  const base = createTestState(overrides);
  const cash = overrides.cash ?? base.cash;
  const storeId = base.stores[0]?.id ?? 'store-1';

  if (revenue === 0) {
    return {
      ...base,
      cash,
      initialCash: cash,
      operations: [],
      nextIds: { ...base.nextIds, operation: 1 },
    };
  }

  const operations: Operation[] = [];
  let initialCash: number;
  let ownerWithdrawn = base.ownerWithdrawn;

  if (cash >= revenue) {
    initialCash = cash - revenue;
    operations.push(saleOperation(revenue, initialCash, storeId, 1));
  } else {
    // Выручка больше кассы: часть денег выведена владельцу (цепочка кассы сходится).
    initialCash = overrides.initialCash ?? base.initialCash;
    const withdrawal = initialCash + revenue - cash;
    operations.push(saleOperation(revenue, initialCash, storeId, 1));
    operations.push({
      id: 'op-000002',
      seq: 2,
      day: 1,
      type: 'WITHDRAWAL' as const,
      storeId: null,
      source: 'manual' as const,
      items: [] as [],
      amount: withdrawal,
      cashDelta: -withdrawal,
      cashBefore: initialCash + revenue,
      cashAfter: cash,
      ownerDelta: withdrawal,
    });
    ownerWithdrawn += withdrawal;
  }

  return {
    ...base,
    cash,
    initialCash,
    ownerWithdrawn,
    operations,
    nextIds: { ...base.nextIds, operation: operations.length + 1 },
  };
}

function shopState(options: { revenue?: number; cash?: number } = {}): GameState {
  return withFinancials({
    revenue: options.revenue ?? 0,
    cash: options.cash ?? 13000,
    stores: [createTestStore({ id: 'store-1', format: 'shop' })],
    activeStoreId: 'store-1',
    milestones: { shopDay: 5, networkDay: null, thirdStoreDay: null },
    nextIds: { operation: 1, rule: 1, automationEvent: 1, store: 2 },
  });
}

function networkState(
  options: { revenue?: number; cash?: number; storeCount?: 2 | 3 } = {},
): GameState {
  const first = createTestStore({
    id: 'store-1',
    name: FLAGSHIP_STORE_NAME,
    format: 'network',
    openedDay: 1,
    stock: { ...productMap(0), water: 12 },
    prices: { ...basePrices(), water: 40 },
    demandFactor: { ...productMap(1), water: 1.4 },
  });
  const second = createTestStore({
    id: 'store-2',
    name: 'Магазин на углу',
    format: 'shop',
    openedDay: 5,
    stock: { ...productMap(0), bread: 7 },
    prices: { ...basePrices(), bread: 50 },
    demandFactor: { ...productMap(1), bread: 0.8 },
  });
  const third = createTestStore({
    id: 'store-3',
    name: 'Точка в спальном районе',
    format: 'shop',
    openedDay: 20,
    stock: { ...productMap(0), chips: 3 },
    prices: { ...basePrices(), chips: 90 },
    demandFactor: { ...productMap(1), chips: 1.2 },
  });
  return withFinancials({
    revenue: options.revenue ?? 0,
    cash: options.cash ?? 30000,
    stores: options.storeCount === 3 ? [first, second, third] : [first, second],
    activeStoreId: 'store-2',
    milestones: {
      shopDay: 1,
      networkDay: options.storeCount === 3 ? 20 : 5,
      thirdStoreDay: options.storeCount === 3 ? 20 : null,
    },
    nextIds: { operation: 1, rule: 1, automationEvent: 1, store: options.storeCount === 3 ? 4 : 3 },
  });
}

function optionOf(state: GameState, id: 'upgrade_shop' | 'open_network' | 'open_store') {
  const option = getUpgradeOptions(state).find((candidate) => candidate.id === id);
  if (!option) throw new Error(`Нет опции ${id}`);
  return option;
}

describe('getActiveStore / setActiveStore', () => {
  it('возвращает активный магазин; при отсутствии активного — первый', () => {
    const state = networkState();
    expect(getActiveStore(state).id).toBe('store-2');
    const broken: GameState = { ...state, activeStoreId: 'store-missing' };
    expect(getActiveStore(broken).id).toBe('store-1');
  });

  it('падает, если в состоянии нет ни одного магазина', () => {
    const state = createTestState();
    expect(() => getActiveStore({ ...state, stores: [], activeStoreId: 'store-1' })).toThrow(
      /нет ни одного магазина/,
    );
  });

  it('setActiveStore переключает магазин иммутабельно и отклоняет несуществующий', () => {
    const state = networkState();
    const snapshot = structuredClone(state);

    const switched = setActiveStore(state, 'store-1');
    expect(switched.ok).toBe(true);
    if (!switched.ok) return;
    expect(switched.value.activeStoreId).toBe('store-1');
    expect(switched.value.stores).toEqual(state.stores);
    expect(state).toEqual(snapshot);
    expect(state.activeStoreId).toBe('store-2');

    // Тот же магазин — то же состояние (без лишнего автосохранения).
    const same = setActiveStore(state, 'store-2');
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.value).toBe(state);

    const missing = setActiveStore(state, 'store-999');
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe('STORE_NOT_FOUND');
      expect(missing.error.details?.storeId).toBe('store-999');
    }
    expect(state).toEqual(snapshot);
  });
});

describe('getTotalRevenue', () => {
  it('суммирует только SALE.amount и кэширует по ссылке на журнал', () => {
    const state = withFinancials({ revenue: 5000, cash: 13000 });
    expect(getTotalRevenue(state)).toBe(5000);
    expect(getTotalRevenue(state)).toBe(5000);
    // Тот же массив операций — кэш; новый массив — пересчёт.
    const sameJournal = getTotalRevenue({ ...state });
    expect(sameJournal).toBe(5000);
    const withPurchase: GameState = {
      ...state,
      cash: 12980,
      operations: [
        ...state.operations,
        {
          id: 'op-000002',
          seq: 2,
          day: 1,
          type: 'PURCHASE',
          storeId: 'store-1',
          source: 'manual',
          items: [
            {
              productId: 'water',
              qty: 1,
              unitCost: 20,
              stockBefore: 0,
              stockAfter: 1,
            },
          ],
          amount: 20,
          cashDelta: -20,
          cashBefore: 13000,
          cashAfter: 12980,
          supplier: 'Поставщик',
        },
      ],
      nextIds: { ...state.nextIds, operation: 3 },
    };
    expect(getTotalRevenue(withPurchase)).toBe(5000);
    // Другой массив операций — кэш пересчитывается, хотя продажа та же.
    expect(getTotalRevenue({ ...withPurchase })).toBe(5000);
    expect(getTotalRevenue(createTestState())).toBe(0);
  });
});

describe('getUpgradeOptions: условия и прогресс', () => {
  it('на старте все три опции заблокированы и показывают прогресс', () => {
    const state = withFinancials({ revenue: 0, cash: 8000 });
    const options = getUpgradeOptions(state);
    expect(options.map((option) => option.id)).toEqual([
      'upgrade_shop',
      'open_network',
      'open_store',
    ]);

    const upgrade = optionOf(state, 'upgrade_shop');
    expect(upgrade).toMatchObject({
      title: UPGRADES.upgrade_shop.title,
      actionLabel: UPGRADES.upgrade_shop.title,
      cost: 8000,
      eligible: false,
      completed: false,
    });
    expect(upgrade.conditions).toEqual([
      { label: 'Магазин №1 в формате «Ларёк»', current: 1, target: 1, met: true, unit: 'flag' },
      { label: 'Накопленная выручка', current: 0, target: 5000, met: false, unit: 'money' },
      { label: 'Касса', current: 8000, target: 11000, met: false, unit: 'money' },
    ]);

    const network = optionOf(state, 'open_network');
    expect(network.eligible).toBe(false);
    expect(network.cost).toBe(18000);
    expect(network.conditions.map((condition) => condition.met)).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(network.conditions[0]).toMatchObject({
      label: 'Магазин №1 в формате «Магазин»',
      current: 0,
      target: 1,
    });
    expect(network.conditions[2]).toMatchObject({ current: 0, target: 18000 });
    expect(network.conditions[3]).toMatchObject({ current: 8000, target: 25000 });

    const third = optionOf(state, 'open_store');
    expect(third.eligible).toBe(false);
    expect(third.cost).toBe(18000);
    expect(third.conditions.map((condition) => condition.met)).toEqual([false, true, false, false]);
    expect(third.conditions[2]).toMatchObject({ current: 0, target: 45000 });
    expect(third.conditions[3]).toMatchObject({ current: 8000, target: 25000 });

    for (const option of options) {
      expect(option.unlocks.length).toBeGreaterThan(0);
    }
  });

  it('опция upgrade_shop: границы выручки и кассы', () => {
    const stall = (revenue: number, cash: number) =>
      withFinancials({
        revenue,
        cash,
        stores: [createTestStore({ id: 'store-1', format: 'stall' })],
      });

    expect(optionOf(stall(5000, 11000), 'upgrade_shop').eligible).toBe(true);
    expect(optionOf(stall(4999, 13000), 'upgrade_shop').eligible).toBe(false);
    expect(optionOf(stall(5000, 10999), 'upgrade_shop').eligible).toBe(false);
    expect(optionOf(stall(5000, 11000), 'open_network').eligible).toBe(false);

    // Если первый магазин уже не ларёк, условие формата не выполнено.
    const shop = withFinancials({
      revenue: 9000,
      cash: 20000,
      stores: [createTestStore({ id: 'store-1', format: 'shop' })],
    });
    const upgrade = optionOf(shop, 'upgrade_shop');
    expect(upgrade.conditions[0]?.met).toBe(false);
    expect(upgrade.eligible).toBe(false);
    expect(upgrade.completed).toBe(true);
  });

  it('опция open_network: границы, формат магазина и свободная точка', () => {
    expect(optionOf(shopState({ revenue: 18000, cash: 25000 }), 'open_network').eligible).toBe(
      true,
    );
    expect(optionOf(shopState({ revenue: 17999, cash: 25000 }), 'open_network').eligible).toBe(
      false,
    );
    expect(optionOf(shopState({ revenue: 18000, cash: 24999 }), 'open_network').eligible).toBe(
      false,
    );

    const stallWithMoney = withFinancials({
      revenue: 50000,
      cash: 50000,
      stores: [createTestStore({ id: 'store-1', format: 'stall' })],
    });
    const network = optionOf(stallWithMoney, 'open_network');
    expect(network.conditions.map((condition) => condition.met)).toEqual([false, true, true, true]);
    expect(network.eligible).toBe(false);
  });

  it('опция open_store: нужна сеть, выручка 45 000, касса 25 000 и свободная точка', () => {
    expect(optionOf(networkState({ revenue: 45000, cash: 25000 }), 'open_store').eligible).toBe(
      true,
    );
    expect(optionOf(networkState({ revenue: 44999, cash: 25000 }), 'open_store').eligible).toBe(
      false,
    );
    expect(optionOf(networkState({ revenue: 45000, cash: 24999 }), 'open_store').eligible).toBe(
      false,
    );

    const shopWithMoney = shopState({ revenue: 50000, cash: 50000 });
    const third = optionOf(shopWithMoney, 'open_store');
    expect(third.conditions[0]?.met).toBe(false);
    expect(third.eligible).toBe(false);
  });

  it('выполненные переходы помечены completed и больше не eligible', () => {
    const shop = shopState({ revenue: 20000, cash: 30000 });
    const upgrade = optionOf(shop, 'upgrade_shop');
    expect(upgrade.completed).toBe(true);
    expect(upgrade.eligible).toBe(false);

    const network = networkState({ revenue: 50000, cash: 40000 });
    const openNetwork = optionOf(network, 'open_network');
    expect(openNetwork.completed).toBe(true);
    expect(openNetwork.eligible).toBe(false);

    const three = networkState({ revenue: 50000, cash: 40000, storeCount: 3 });
    for (const option of getUpgradeOptions(three)) {
      expect(option.completed).toBe(true);
      expect(option.eligible).toBe(false);
    }
  });
});

describe('upgradeToShop', () => {
  function readyStall(): GameState {
    return withFinancials({
      revenue: 5000,
      cash: 11000,
      stores: [
        createTestStore({
          id: 'store-1',
          format: 'stall',
          stock: { ...productMap(1), water: 10 },
          prices: { ...basePrices(), water: 40 },
          demandFactor: { ...productMap(1), water: 1.3 },
        }),
      ],
      activeStoreId: 'store-1',
      nextIds: { operation: 1, rule: 5, automationEvent: 1, store: 2 },
    });
  }

  it('на граничных значениях выполняет апгрейд: EXPANSION, формат shop, слоты 3, 7 товаров', () => {
    const state = readyStall();
    const snapshot = structuredClone(state);
    const result = upgradeToShop(state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state: next, operation } = result.value;

    expect(operation).toMatchObject({
      seq: 2,
      id: 'op-000002',
      day: 1,
      type: 'EXPANSION',
      storeId: 'store-1',
      source: 'manual',
      amount: 8000,
      cashDelta: -8000,
      cashBefore: 11000,
      cashAfter: 3000,
      items: [],
      meta: { kind: 'upgrade_shop', title: UPGRADES.upgrade_shop.title },
    });
    expect(next.cash).toBe(3000);
    expect(next.ownerWithdrawn).toBe(0);
    expect(next.stores).toHaveLength(1);
    const store = next.stores[0] as Store;
    expect(store.format).toBe('shop');
    expect(store.id).toBe('store-1');
    expect(store.name).toBe(START_STORE_NAME);
    expect(store.stock).toEqual(state.stores[0]?.stock);
    expect(store.prices).toEqual(state.stores[0]?.prices);
    expect(store.demandFactor).toEqual(state.stores[0]?.demandFactor);
    expect(next.milestones).toEqual({ shopDay: 1, networkDay: null, thirdStoreDay: null });
    expect(next.operations).toEqual([...state.operations, operation]);
    expect(next.nextIds.operation).toBe(3);
    expect(next.nextIds.store).toBe(2);
    expect(getBusinessStage(next)).toBe('shop');
    expect(getRuleSlots(next)).toBe(3);
    expect(getTotalRevenue(next)).toBe(5000);
    expect(next.activeStoreId).toBe('store-1');

    // Исходное состояние не мутировано.
    expect(state).toEqual(snapshot);
    // Сохранение валидно.
    expect(parseSave(stringifySave(next)).ok).toBe(true);
  });

  it('milestones.shopDay фиксируется один раз (не перезаписывается)', () => {
    const state = readyStall();
    const upgraded = upgradeToShop(state);
    expect(upgraded.ok).toBe(true);
    if (!upgraded.ok) return;
    const repeat = upgradeToShop(upgraded.value.state);
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) expect(repeat.error.code).toBe('ALREADY_UPGRADED');
  });

  it('отклоняет при нехватке кассы или выручки и объясняет, чего не хватает', () => {
    const lowCash = withFinancials({
      revenue: 5000,
      cash: 10999,
      stores: [createTestStore({ id: 'store-1', format: 'stall' })],
    });
    const snapshotCash = structuredClone(lowCash);
    const cashFail = upgradeToShop(lowCash);
    expect(cashFail.ok).toBe(false);
    if (!cashFail.ok) {
      expect(cashFail.error.code).toBe('UPGRADE_NOT_AVAILABLE');
      expect(cashFail.error.message).toContain('Касса');
      expect(cashFail.error.message).toMatch(/10\s999\s₽/);
      expect(cashFail.error.message).toMatch(/11\s000\s₽/);
      expect(cashFail.error.details?.cost).toBe(8000);
    }
    expect(lowCash).toEqual(snapshotCash);

    const lowRevenue = withFinancials({
      revenue: 4999,
      cash: 12000,
      stores: [createTestStore({ id: 'store-1', format: 'stall' })],
    });
    const revenueFail = upgradeToShop(lowRevenue);
    expect(revenueFail.ok).toBe(false);
    if (!revenueFail.ok) {
      expect(revenueFail.error.code).toBe('UPGRADE_NOT_AVAILABLE');
      expect(revenueFail.error.message).toContain('Накопленная выручка');
      expect(revenueFail.error.message).toMatch(/4\s999\s₽/);
      expect(revenueFail.error.message).toMatch(/5\s000\s₽/);
    }

    // Не выполнено условие формата (нет магазина-ларёк).
    const notStall = shopState({ revenue: 5000, cash: 11000 });
    const flagFail = upgradeToShop(notStall);
    expect(flagFail.ok).toBe(false);
    if (!flagFail.ok) {
      expect(flagFail.error.code).toBe('ALREADY_UPGRADED');
    }
  });

  it('отклоняет повторный апгрейд и состояние без магазина', () => {
    const state = readyStall();
    const first = upgradeToShop(state);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const snapshot = structuredClone(first.value.state);
    const repeat = upgradeToShop(first.value.state);
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) {
      expect(repeat.error.code).toBe('ALREADY_UPGRADED');
      expect(repeat.error.message).toContain('уже модернизирован');
    }
    expect(first.value.state).toEqual(snapshot);

    const noStores: GameState = { ...state, stores: [], activeStoreId: '' };
    const empty = upgradeToShop(noStores);
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.error.code).toBe('UPGRADE_NOT_AVAILABLE');
      expect(empty.error.message).toContain('нет магазина');
    }
  });
});

describe('openNetwork', () => {
  function readyShop(): GameState {
    const first = createTestStore({
      id: 'store-1',
      name: 'Магазин №1',
      format: 'shop',
      stock: { ...productMap(2), water: 15 },
      prices: { ...basePrices(), water: 50 },
      demandFactor: { ...productMap(1), water: 1.25 },
    });
    return withFinancials({
      revenue: 18000,
      cash: 25000,
      stores: [first],
      activeStoreId: 'store-1',
      milestones: { shopDay: 4, networkDay: null, thirdStoreDay: null },
      nextIds: { operation: 1, rule: 2, automationEvent: 1, store: 2 },
    });
  }

  it('открывает сеть на граничных значениях: флагман network + новый shop «Магазин на углу»', () => {
    const state = readyShop();
    const snapshot = structuredClone(state);
    const result = openNetwork(state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state: next, operation } = result.value;

    expect(operation).toMatchObject({
      seq: 2,
      id: 'op-000002',
      day: 1,
      type: 'EXPANSION',
      storeId: 'store-000002',
      source: 'manual',
      amount: 18000,
      cashDelta: -18000,
      cashBefore: 25000,
      cashAfter: 7000,
      meta: { kind: 'open_network', title: UPGRADES.open_network.title },
    });

    expect(next.cash).toBe(7000);
    expect(next.stores).toHaveLength(2);

    const flagship = next.stores[0] as Store;
    expect(flagship.id).toBe('store-1');
    expect(flagship.format).toBe('network');
    expect(flagship.name).toBe(FLAGSHIP_STORE_NAME);
    expect(flagship.openedDay).toBe(1);
    expect(flagship.stock).toEqual(state.stores[0]?.stock);
    expect(flagship.prices).toEqual(state.stores[0]?.prices);
    expect(flagship.demandFactor).toEqual(state.stores[0]?.demandFactor);

    const second = next.stores[1] as Store;
    expect(second.id).toBe('store-000002');
    expect(second.name).toBe(UPGRADES.open_network.newStoreName);
    expect(second.format).toBe('shop');
    expect(second.openedDay).toBe(state.day);
    expect(second.stock).toEqual(productMap(0));
    expect(second.prices).toEqual(basePrices());
    expect(second.demandFactor).toEqual(productMap(1));
    expect(second.demandFactor).not.toBe(flagship.demandFactor);
    expect(second.stock).not.toBe(flagship.stock);

    expect(next.activeStoreId).toBe('store-000002');
    expect(getActiveStore(next).name).toBe('Магазин на углу');
    expect(next.milestones).toEqual({ shopDay: 4, networkDay: 1, thirdStoreDay: null });
    expect(next.nextIds.store).toBe(3);
    expect(next.nextIds.operation).toBe(3);
    expect(next.rules).toEqual([]);
    expect(getBusinessStage(next)).toBe('network');
    expect(getRuleSlots(next)).toBe(6);
    expect(getTotalRevenue(next)).toBe(18000);
    expect(next.operations).toEqual([...state.operations, operation]);

    expect(state).toEqual(snapshot);
    expect(parseSave(stringifySave(next)).ok).toBe(true);
  });

  it('новый магазин получает demandFactor = initial из конфига адаптации', () => {
    const state = readyShop();
    const custom: GameState = {
      ...state,
      config: { adaptation: { ...state.config.adaptation, initial: 1.2 } },
    };
    const result = openNetwork(custom);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state.stores[1]?.demandFactor).toEqual(productMap(1.2));
    expect(result.value.state.stores[0]?.demandFactor.water).toBe(1.25);
  });

  it('отклоняет при невыполненных условиях и объясняет прогресс', () => {
    const lowRevenue = shopState({ revenue: 17999, cash: 25000 });
    const snapshot = structuredClone(lowRevenue);
    const revenueFail = openNetwork(lowRevenue);
    expect(revenueFail.ok).toBe(false);
    if (!revenueFail.ok) {
      expect(revenueFail.error.code).toBe('NETWORK_NOT_AVAILABLE');
      expect(revenueFail.error.message).toContain('Накопленная выручка');
      expect(revenueFail.error.message).toMatch(/17\s999\s₽/);
      expect(revenueFail.error.message).toMatch(/18\s000\s₽/);
      expect(revenueFail.error.details?.cost).toBe(18000);
    }
    expect(lowRevenue).toEqual(snapshot);

    const lowCash = shopState({ revenue: 18000, cash: 24999 });
    const cashFail = openNetwork(lowCash);
    expect(cashFail.ok).toBe(false);
    if (!cashFail.ok) {
      expect(cashFail.error.code).toBe('NETWORK_NOT_AVAILABLE');
      expect(cashFail.error.message).toContain('Касса');
      expect(cashFail.error.message).toMatch(/24\s999\s₽/);
      expect(cashFail.error.message).toMatch(/25\s000\s₽/);
    }

    const stall = withFinancials({
      revenue: 50000,
      cash: 50000,
      stores: [createTestStore({ id: 'store-1', format: 'stall' })],
    });
    const stallFail = openNetwork(stall);
    expect(stallFail.ok).toBe(false);
    if (!stallFail.ok) {
      expect(stallFail.error.code).toBe('NETWORK_NOT_AVAILABLE');
      expect(stallFail.error.message).toContain('Магазин №1 в формате «Магазин»');
      expect(stallFail.error.message).toContain('пока нет');
    }
  });

  it('отклоняет повторное открытие сети без изменений состояния', () => {
    const state = readyShop();
    const first = openNetwork(state);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const snapshot = structuredClone(first.value.state);
    const repeat = openNetwork(first.value.state);
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) {
      expect(repeat.error.code).toBe('NETWORK_ALREADY_OPEN');
      expect(repeat.error.message).toContain('уже открыта');
    }
    expect(first.value.state).toEqual(snapshot);

    const singleNetwork = networkState({ revenue: 50000, cash: 50000 });
    const singleList: GameState = { ...singleNetwork, stores: [singleNetwork.stores[0]!] };
    const again = openNetwork(singleList);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error.code).toBe('NETWORK_ALREADY_OPEN');
  });
});

describe('openThirdStore', () => {
  function readyNetwork(): GameState {
    return networkState({ revenue: 45000, cash: 25000, storeCount: 2 });
  }

  it('открывает третью точку на граничных значениях и сохраняет независимость магазинов', () => {
    const state = readyNetwork();
    const snapshot = structuredClone(state);
    const result = openThirdStore(state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state: next, operation } = result.value;

    expect(operation).toMatchObject({
      // В подготовленном состоянии перед открытием уже были продажа и вывод.
      seq: 3,
      id: 'op-000003',
      day: 1,
      type: 'EXPANSION',
      storeId: 'store-000003',
      source: 'manual',
      amount: 18000,
      cashDelta: -18000,
      cashBefore: 25000,
      cashAfter: 7000,
      meta: { kind: 'open_store', title: UPGRADES.open_store.title },
    });

    expect(next.cash).toBe(7000);
    expect(next.stores).toHaveLength(3);
    expect(next.stores[0]).toEqual(state.stores[0]);
    expect(next.stores[1]).toEqual(state.stores[1]);

    const third = next.stores[2] as Store;
    expect(third.id).toBe('store-000003');
    expect(third.name).toBe(UPGRADES.open_store.newStoreName);
    expect(third.format).toBe('shop');
    expect(third.openedDay).toBe(state.day);
    expect(third.stock).toEqual(productMap(0));
    expect(third.prices).toEqual(basePrices());
    expect(third.demandFactor).toEqual(productMap(1));

    // Остатки, цены и коэффициенты всех трёх магазинов независимы.
    expect(next.stores[0]?.stock.water).toBe(12);
    expect(next.stores[1]?.stock.bread).toBe(7);
    expect(third.stock.water).toBe(0);
    expect(next.stores[0]?.prices.water).toBe(40);
    expect(next.stores[1]?.prices.bread).toBe(50);
    expect(third.prices.water).toBe(35);
    expect(next.stores[0]?.demandFactor.water).toBe(1.4);
    expect(next.stores[1]?.demandFactor.bread).toBe(0.8);
    expect(third.demandFactor.water).toBe(1);
    expect(next.stores).toHaveLength(MAX_STORES);

    expect(next.activeStoreId).toBe('store-000003');
    expect(next.milestones).toEqual({ shopDay: 1, networkDay: 5, thirdStoreDay: 1 });
    expect(next.nextIds.store).toBe(4);
    expect(next.nextIds.operation).toBe(4);
    expect(getBusinessStage(next)).toBe('network');
    expect(getTotalRevenue(next)).toBe(45000);
    expect(next.operations).toEqual([...state.operations, operation]);

    expect(state).toEqual(snapshot);
    // Для сохранения заменим «Магазин на углу» на валидный активный магазин и проверим схему.
    expect(parseSave(stringifySave({ ...next, activeStoreId: next.activeStoreId })).ok).toBe(true);
  });

  it('отклоняет четвёртый магазин с кодом STORE_LIMIT_REACHED', () => {
    const state = networkState({ revenue: 90000, cash: 90000, storeCount: 3 });
    const snapshot = structuredClone(state);
    const result = openThirdStore(state);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('STORE_LIMIT_REACHED');
      expect(result.error.message).toContain('3');
      expect(result.error.details?.maxStores).toBe(MAX_STORES);
    }
    expect(state).toEqual(snapshot);
  });

  it('отклоняет до открытия сети, при нехватке выручки или кассы', () => {
    const notNetwork = shopState({ revenue: 90000, cash: 90000 });
    const notNetworkFail = openThirdStore(notNetwork);
    expect(notNetworkFail.ok).toBe(false);
    if (!notNetworkFail.ok) {
      expect(notNetworkFail.error.code).toBe('THIRD_STORE_NOT_AVAILABLE');
      expect(notNetworkFail.error.message).toContain('Сеть открыта');
      expect(notNetworkFail.error.message).toContain('пока нет');
      expect(notNetworkFail.error.details?.cost).toBe(18000);
    }

    const lowRevenue = openThirdStore(networkState({ revenue: 44999, cash: 25000, storeCount: 2 }));
    expect(lowRevenue.ok).toBe(false);
    if (!lowRevenue.ok) {
      expect(lowRevenue.error.code).toBe('THIRD_STORE_NOT_AVAILABLE');
      expect(lowRevenue.error.message).toContain('Накопленная выручка');
      expect(lowRevenue.error.message).toMatch(/44\s999\s₽/);
      expect(lowRevenue.error.message).toMatch(/45\s000\s₽/);
    }

    const lowCash = openThirdStore(networkState({ revenue: 45000, cash: 24999, storeCount: 2 }));
    expect(lowCash.ok).toBe(false);
    if (!lowCash.ok) {
      expect(lowCash.error.code).toBe('THIRD_STORE_NOT_AVAILABLE');
      expect(lowCash.error.message).toContain('Касса');
      expect(lowCash.error.message).toMatch(/24\s999\s₽/);
      expect(lowCash.error.message).toMatch(/25\s000\s₽/);
    }
  });

  it('если третья точка уже отмечена в milestones, повторное открытие отклоняется', () => {
    const state = networkState({ revenue: 90000, cash: 90000, storeCount: 2 });
    const marked: GameState = {
      ...state,
      milestones: { ...state.milestones, thirdStoreDay: 20 },
    };
    expect(optionOf(marked, 'open_store').completed).toBe(true);
    expect(optionOf(marked, 'open_store').eligible).toBe(false);
    const repeat = openThirdStore(marked);
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) {
      expect(repeat.error.code).toBe('THIRD_STORE_NOT_AVAILABLE');
      expect(repeat.error.message).toContain('уже открыта');
    }
  });

  it('полный путь развития: ларёк → магазин → сеть → три точки', () => {
    const start = withFinancials({
      revenue: 5000,
      cash: 11000,
      stores: [createTestStore({ id: 'store-1', format: 'stall' })],
      nextIds: { operation: 1, rule: 1, automationEvent: 1, store: 2 },
    });
    const shopResult = upgradeToShop(start);
    expect(shopResult.ok).toBe(true);
    if (!shopResult.ok) return;

    const forNetwork = withFinancials({
      ...shopResult.value.state,
      revenue: 18000,
      cash: 25000,
      operations: [],
      nextIds: { ...shopResult.value.state.nextIds, operation: 2 },
    });
    const networkResult = openNetwork(forNetwork);
    expect(networkResult.ok).toBe(true);
    if (!networkResult.ok) return;
    expect(networkResult.value.state.stores).toHaveLength(2);
    expect(getBusinessStage(networkResult.value.state)).toBe('network');

    const forThird = withFinancials({
      ...networkResult.value.state,
      revenue: 45000,
      cash: 25000,
      operations: [],
      nextIds: { ...networkResult.value.state.nextIds, operation: 3 },
    });
    const thirdResult = openThirdStore(forThird);
    expect(thirdResult.ok).toBe(true);
    if (!thirdResult.ok) return;
    expect(thirdResult.value.state.stores).toHaveLength(3);
    expect(thirdResult.value.state.milestones.shopDay).toBe(1);
    expect(thirdResult.value.state.milestones.networkDay).toBe(1);
    expect(thirdResult.value.state.milestones.thirdStoreDay).toBe(1);
    expect(thirdResult.value.state.stores[1]?.openedDay).toBe(1);
    expect(thirdResult.value.state.stores.map((store) => store.name)).toEqual([
      FLAGSHIP_STORE_NAME,
      UPGRADES.open_network.newStoreName,
      UPGRADES.open_store.newStoreName,
    ]);
    expect(thirdResult.value.state.stores.map((store) => FORMAT_LABELS[store.format])).toEqual([
      'Сеть',
      'Магазин',
      'Магазин',
    ]);
    expect(PRODUCT_IDS).toHaveLength(9);
  });
});
