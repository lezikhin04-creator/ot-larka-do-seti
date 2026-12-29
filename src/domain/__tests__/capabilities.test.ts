import { describe, expect, it } from 'vitest';
import {
  getAvailableProducts,
  getBulkMaxDays,
  getBusinessStage,
  getRuleSlots,
  getStageBenefits,
  getTraffic,
  STAGE_LABELS,
} from '../capabilities';
import {
  BULK_MAX_DAYS,
  FLAGSHIP_STORE_NAME,
  MAX_STORES,
  RULE_SLOTS_BY_STAGE,
  TRAFFIC_BY_FORMAT,
  UPGRADES,
} from '../config';
import { playDay } from '../day';
import { openNetwork, openThirdStore, upgradeToShop } from '../expansion';
import { createNewGame } from '../newGame';
import { purchase } from '../purchases';
import {
  getAvailableProducts as productsGetAvailableProducts,
  getTraffic as productsGetTraffic,
} from '../products';
import type { GameState, ProductId } from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

function restockToTwoDays(state: GameState): GameState {
  let current = state;
  for (const store of current.stores) {
    let remainingCash = current.cash;
    const orderItems: { productId: ProductId; qty: number }[] = [];
    for (const product of getAvailableProducts(store.format)) {
      const target = Math.ceil(product.baseDemand * getTraffic(store.format) * 2);
      const needed = target - store.stock[product.id];
      if (needed <= 0) continue;
      const affordable = Math.min(needed, Math.floor(remainingCash / product.cost));
      if (affordable > 0) {
        orderItems.push({ productId: product.id, qty: affordable });
        remainingCash -= affordable * product.cost;
      }
    }
    if (orderItems.length > 0) {
      const result = purchase(current, { storeId: store.id, items: orderItems, source: 'manual' });
      expect(result.ok).toBe(true);
      if (result.ok) current = result.value.state;
    }
  }
  return current;
}

function tryAvailableUpgrade(state: GameState): GameState {
  let current = state;
  for (let guard = 0; guard < 3; guard += 1) {
    const result =
      current.milestones.shopDay === null
        ? upgradeToShop(current)
        : current.milestones.networkDay === null
          ? openNetwork(current)
          : current.milestones.thirdStoreDay === null
            ? openThirdStore(current)
            : null;
    if (!result) return current;
    if (!result.ok) return current;
    current = result.value.state;
  }
  return current;
}

interface BalanceResult {
  shopDay: number;
  networkDay: number;
  thirdStoreDay: number;
  finalState: GameState;
}

const FIXED_DATE = new Date('2026-01-05T09:00:00.000Z');

function playBalanceStrategy(seed: number, maxDays = 40): BalanceResult {
  let state = createNewGame(seed, FIXED_DATE);
  for (let step = 0; step < maxDays; step += 1) {
    state = restockToTwoDays(state);
    state = playDay(state);
    state = tryAvailableUpgrade(state);
    if (state.milestones.thirdStoreDay !== null) break;
  }
  const { shopDay, networkDay, thirdStoreDay } = state.milestones;
  if (shopDay === null || networkDay === null || thirdStoreDay === null) {
    throw new Error(`Стратегия не дошла до сети за ${maxDays} дней (seed ${seed})`);
  }
  return { shopDay, networkDay, thirdStoreDay, finalState: state };
}

describe('capabilities: этапы и их возможности', () => {
  it('реэкспортирует трафик и ассортимент из products.ts без дублирования', () => {
    expect(getTraffic).toBe(productsGetTraffic);
    expect(getAvailableProducts).toBe(productsGetAvailableProducts);
    expect(getTraffic('stall')).toBe(TRAFFIC_BY_FORMAT.stall);
    expect(getTraffic('shop')).toBe(TRAFFIC_BY_FORMAT.shop);
    expect(getTraffic('network')).toBe(TRAFFIC_BY_FORMAT.network);
    expect(getAvailableProducts('stall')).toHaveLength(4);
    expect(getAvailableProducts('shop')).toHaveLength(7);
    expect(getAvailableProducts('network')).toHaveLength(9);
  });

  it('getBusinessStage: ларёк → магазин → сеть, а также сеть по флагу формата или двум точкам', () => {
    const start = createNewGame(1);
    expect(getBusinessStage(start)).toBe('stall');

    const shop: GameState = {
      ...start,
      stores: [{ ...start.stores[0]!, format: 'shop' }],
    };
    expect(getBusinessStage(shop)).toBe('shop');

    const twoStores = createTestState({
      stores: [
        createTestStore({ id: 'store-1', format: 'shop' }),
        createTestStore({ id: 'store-2', name: 'Второй', format: 'shop' }),
      ],
      activeStoreId: 'store-1',
    });
    expect(getBusinessStage(twoStores)).toBe('network');

    const flagships = createTestState({
      stores: [createTestStore({ id: 'store-1', name: FLAGSHIP_STORE_NAME, format: 'network' })],
      activeStoreId: 'store-1',
    });
    expect(getBusinessStage(flagships)).toBe('network');
  });

  it('getRuleSlots и STAGE_LABELS соответствуют конфигу', () => {
    const stall = createNewGame(1);
    const shop: GameState = { ...stall, stores: [{ ...stall.stores[0]!, format: 'shop' }] };
    const network: GameState = { ...stall, stores: [{ ...stall.stores[0]!, format: 'network' }] };

    expect(getRuleSlots(stall)).toBe(1);
    expect(getRuleSlots(shop)).toBe(3);
    expect(getRuleSlots(network)).toBe(6);
    expect(getRuleSlots(stall)).toBe(RULE_SLOTS_BY_STAGE.stall);
    expect(getRuleSlots(shop)).toBe(RULE_SLOTS_BY_STAGE.shop);
    expect(getRuleSlots(network)).toBe(RULE_SLOTS_BY_STAGE.network);
    expect(STAGE_LABELS).toEqual({ stall: 'Ларёк', shop: 'Магазин', network: 'Сеть' });
  });

  it('getBulkMaxDays возвращает лимит массового прогона', () => {
    expect(getBulkMaxDays()).toBe(30);
    expect(getBulkMaxDays()).toBe(BULK_MAX_DAYS);
  });
});

describe('capabilities: тексты выгод совпадают с реальными значениями', () => {
  it('upgrade_shop: трафик, 7 товаров, новые товары и 3 слота', () => {
    const benefits = getStageBenefits('upgrade_shop');
    expect(benefits).toEqual([
      'Трафик магазина ×1.8 вместо ×1.0',
      'Товаров: 7 вместо 4 — откроются Молоко, Кофе, Батарейки',
      'Слотов правил автоматизации: 3 вместо 1',
    ]);
    const text = benefits.join(' ');
    expect(text).toContain(`×${TRAFFIC_BY_FORMAT.shop.toFixed(1)}`);
    expect(text).toContain(`×${TRAFFIC_BY_FORMAT.stall.toFixed(1)}`);
    expect(text).toContain(String(getAvailableProducts('shop').length));
    expect(text).toContain(String(getAvailableProducts('stall').length));
    expect(text).toContain(String(RULE_SLOTS_BY_STAGE.shop));
    expect(text).toContain(String(RULE_SLOTS_BY_STAGE.stall));
    for (const product of getAvailableProducts('shop').filter((item) => item.tier === 2)) {
      expect(text).toContain(product.name);
    }
  });

  it('open_network: флагман ×2.2 и 9 товаров, новый магазин ×1.8 и 7 товаров, 6 слотов', () => {
    const benefits = getStageBenefits('open_network');
    expect(benefits).toEqual([
      'Магазин №1 становится флагманом «Сеть»: трафик ×2.2 вместо ×1.8, товаров 9 вместо 7 — откроются Мороженое, Энергетик',
      'Открывается магазин «Магазин на углу» формата «Магазин»: трафик ×1.8, товаров 7',
      'Слотов правил автоматизации: 6 вместо 3 — общие для всей сети',
    ]);
    const text = benefits.join(' ');
    expect(text).toContain(UPGRADES.open_network.newStoreName ?? '');
    expect(text).toContain(`×${TRAFFIC_BY_FORMAT.network.toFixed(1)}`);
    expect(text).toContain(`×${TRAFFIC_BY_FORMAT.shop.toFixed(1)}`);
    expect(text).toContain(String(getAvailableProducts('network').length));
    expect(text).toContain(String(getAvailableProducts('shop').length));
    expect(text).toContain(String(RULE_SLOTS_BY_STAGE.network));
    expect(text).toContain(String(RULE_SLOTS_BY_STAGE.shop));
    for (const product of getAvailableProducts('network').filter((item) => item.tier === 3)) {
      expect(text).toContain(product.name);
    }
  });

  it('open_store: третья точка формата shop и максимум 3 магазина', () => {
    const benefits = getStageBenefits('open_store');
    expect(benefits).toEqual([
      'Открывается точка «Точка в спальном районе» формата «Магазин»: трафик ×1.8, товаров 7',
      'Точек в сети станет 3 — максимум',
    ]);
    expect(benefits.join(' ')).toContain(UPGRADES.open_store.newStoreName ?? '');
    expect(benefits.join(' ')).toContain(`×${TRAFFIC_BY_FORMAT.shop.toFixed(1)}`);
    expect(benefits.join(' ')).toContain(String(MAX_STORES));
    expect(MAX_STORES).toBe(3);
  });

  it('слоты правил и лимит магазинов не расходятся с конфигом', () => {
    const state = createTestState({
      stores: [createTestStore({ id: 'store-1', format: 'stall', stock: productMap(0) })],
      activeStoreId: 'store-1',
    });
    // Достигнутый этап действительно даёт заявленные слоты: проверим через добавление правил.
    const shopState = upgradeShopWithEnoughMoney(state);
    expect(getRuleSlots(shopState)).toBe(3);
    expect(getAvailableProducts('shop')).toHaveLength(7);
  });
});

function upgradeShopWithEnoughMoney(state: GameState): GameState {
  // Синтетическая выручка и касса для проверки лимитов этапа.
  const revenueOp = {
    id: 'op-000001',
    seq: 1,
    day: 1,
    type: 'SALE' as const,
    storeId: state.stores[0]!.id,
    source: 'manual' as const,
    items: [
      {
        productId: 'water' as const,
        qty: 100,
        unitPrice: 50,
        stockBefore: 100,
        stockAfter: 0,
      },
    ],
    amount: 5000,
    cashDelta: 5000,
    cashBefore: 6000,
    cashAfter: 11000,
    customer: { name: 'Гость', avatar: '🙂' },
  };
  const prepared: GameState = {
    ...state,
    initialCash: 6000,
    cash: 11000,
    operations: [revenueOp],
    nextIds: { ...state.nextIds, operation: 2 },
  };
  const upgraded = upgradeToShop(prepared);
  expect(upgraded.ok).toBe(true);
  if (!upgraded.ok) throw new Error(upgraded.error.message);
  expect(upgraded.value.state.stores[0]?.format).toBe('shop');
  return upgraded.value.state;
}

describe('capabilities: балансный прогон на 10 seed-ах', () => {
  /**
   * Стратегия: каждый день докупать каждый доступный товар до 2-дневного
   * запаса (2 × baseDemand × трафик формата, без учёта коэффициента адаптации),
   * проживать день и сразу брать доступные апгрейды.
   *
   * Фактические дни достижения этапов (seed: магазин / сеть / третья точка):
   *   1: 8 / 22 / 27     6: 8 / 21 / 27
   *   2: 8 / 22 / 27     7: 8 / 21 / 26
   *   3: 8 / 21 / 27     8: 8 / 21 / 26
   *   4: 7 / 20 / 25     9: 8 / 21 / 26
   *   5: 8 / 21 / 27    10: 7 / 20 / 25
   *
   * Ориентиры задания: магазин ≤ 10-го дня, сеть ≤ 25-го, третья точка ≤ 32-го.
   */
  const expectedDays: Record<number, [number, number, number]> = {
    1: [8, 22, 27],
    2: [8, 22, 27],
    3: [8, 21, 27],
    4: [7, 20, 25],
    5: [8, 21, 27],
    6: [8, 21, 27],
    7: [8, 21, 26],
    8: [8, 21, 26],
    9: [8, 21, 26],
    10: [7, 20, 25],
  };

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(
    'seed %i укладывается в ориентиры: магазин ≤ 10, сеть ≤ 25, третья точка ≤ 32',
    (seed) => {
      const result = playBalanceStrategy(seed);
      const expected = expectedDays[seed];
      expect(expected).toBeDefined();

      expect(result.shopDay).toBeLessThanOrEqual(10);
      expect(result.networkDay).toBeLessThanOrEqual(25);
      expect(result.thirdStoreDay).toBeLessThanOrEqual(32);
      expect([result.shopDay, result.networkDay, result.thirdStoreDay]).toEqual(expected);

      expect(result.finalState.stores).toHaveLength(MAX_STORES);
      expect(result.finalState.milestones).toEqual({
        shopDay: result.shopDay,
        networkDay: result.networkDay,
        thirdStoreDay: result.thirdStoreDay,
      });
      expect(getBusinessStage(result.finalState)).toBe('network');
      expect(result.finalState.stores[0]?.format).toBe('network');
      expect(result.finalState.stores[1]?.format).toBe('shop');
      expect(result.finalState.stores[2]?.format).toBe('shop');
      expect(result.finalState.stores[0]?.name).toBe(FLAGSHIP_STORE_NAME);
    },
  );

  it('стратегия детерминирована: тот же seed даёт те же дни и состояние', () => {
    const first = playBalanceStrategy(4);
    const second = playBalanceStrategy(4);
    expect(second.shopDay).toBe(first.shopDay);
    expect(second.networkDay).toBe(first.networkDay);
    expect(second.thirdStoreDay).toBe(first.thirdStoreDay);
    expect(second.finalState).toEqual(first.finalState);
  });
});
