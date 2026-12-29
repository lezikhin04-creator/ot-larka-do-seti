import { describe, expect, it } from 'vitest';
import { playDay } from '../day';
import { createNewGame } from '../newGame';
import { setPrice } from '../prices';
import { purchase } from '../purchases';
import { parseSave, stringifySave } from '../save';
import { sell } from '../sales';
import { withdraw } from '../withdrawals';
import type { GameState, Operation, ProductNumberMap } from '../types';
import { productMap } from './fixtures';

/**
 * Сквозной сценарий M1: старт → поставка → изменение цены → ручная продажа →
 * вывод владельцу → игровой день → сверка всех итогов.
 * Проверяет, что денежные потоки, остатки, журнал операций и итоги дня
 * сходятся между собой, а вывод владельцу не смешивается с расходами.
 */

const FIXED_DATE = new Date('2026-01-05T09:00:00.000Z');

function sumByType(state: GameState, type: Operation['type']): number {
  return state.operations
    .filter((operation) => operation.type === type)
    .reduce((sum, operation) => sum + operation.amount, 0);
}

function soldByStore(state: GameState, storeId: string): ProductNumberMap {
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

function assertLedger(state: GameState): void {
  // Непрерывная цепочка кассы по журналу: каждая операция начинается с той
  // суммы, на которой закончилась предыдущая.
  let expectedCash = state.initialCash;
  for (const operation of state.operations) {
    expect(operation.cashBefore).toBe(expectedCash);
    expect(operation.cashAfter).toBe(operation.cashBefore + operation.cashDelta);
    expect(operation.cashAfter).toBeGreaterThanOrEqual(0);
    expectedCash = operation.cashAfter;
  }
  expect(state.cash).toBe(expectedCash);
  expect(state.cash).toBe(
    state.initialCash + state.operations.reduce((sum, operation) => sum + operation.cashDelta, 0),
  );

  // Сквозная нумерация операций без пропусков и дублей.
  state.operations.forEach((operation, index) => {
    expect(operation.seq).toBe(index + 1);
    expect(operation.id).toBe(`op-${String(index + 1).padStart(6, '0')}`);
  });
  expect(state.nextIds.operation).toBe(state.operations.length + 1);

  // Остатки не отрицательны.
  for (const store of state.stores) {
    for (const value of Object.values(store.stock)) {
      expect(value).toBeGreaterThanOrEqual(0);
    }
  }

  // Журнал и состояние — валидное сохранение.
  expect(parseSave(stringifySave(state)).ok).toBe(true);
}

describe('сквозной сценарий M1: поставка → продажа → вывод → день', () => {
  it('все шаги проходят, деньги и остатки сходятся, вывод отделён от расходов', () => {
    // 1. Старт.
    const start = createNewGame(42, FIXED_DATE);
    expect(start.cash).toBe(8000);
    expect(start.day).toBe(1);
    const snapshotStart = structuredClone(start);

    // 2. Поставка: 80 воды, 40 хлеба, 20 шоколада, 20 чипсов.
    //    80×20 + 40×25 + 20×40 + 20×45 = 1600 + 1000 + 800 + 900 = 4300.
    const bought = purchase(start, {
      storeId: 'store-000001',
      items: [
        { productId: 'water', qty: 80 },
        { productId: 'bread', qty: 40 },
        { productId: 'chocolate', qty: 20 },
        { productId: 'chips', qty: 20 },
      ],
      source: 'manual',
    });
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    let state = bought.value.state;
    expect(state.cash).toBe(8000 - 4300);
    expect(state.stores[0]?.stock).toMatchObject({
      water: 80,
      bread: 40,
      chocolate: 20,
      chips: 20,
    });

    // 3. Отказ: заказ дороже кассы не меняет ни кассу, ни остатки, ни журнал.
    const snapshotBeforeRefusal = structuredClone(state);
    const refused = purchase(state, {
      storeId: 'store-000001',
      items: [{ productId: 'water', qty: 1000 }],
      source: 'manual',
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error.code).toBe('INSUFFICIENT_FUNDS');
      expect(refused.error.details).toEqual({ required: 20000, available: 3700, shortfall: 16300 });
    }
    expect(state).toEqual(snapshotBeforeRefusal);

    // 4. Цена воды 35 → 40 ₽ (деньги не двигаются).
    const priced = setPrice(state, 'store-000001', 'water', 40);
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;
    state = priced.value;
    expect(state.cash).toBe(3700);
    expect(state.stores[0]?.prices.water).toBe(40);

    // 5. Ручная продажа: 3 воды по 40 ₽ + 2 хлеба по 45 ₽ = 210 ₽.
    const sold = sell(state, {
      storeId: 'store-000001',
      items: [
        { productId: 'water', qty: 3 },
        { productId: 'bread', qty: 2 },
      ],
      customer: { name: 'Анна', avatar: '👩' },
      source: 'manual',
    });
    expect(sold.ok).toBe(true);
    if (!sold.ok) return;
    state = sold.value.state;
    expect(state.cash).toBe(3910);
    expect(state.stores[0]?.stock.water).toBe(77);
    expect(state.stores[0]?.stock.bread).toBe(38);

    // 6. Отказ по остатку: нельзя продать 1000 воды, состояние не меняется.
    const snapshotBeforeOversell = structuredClone(state);
    const oversell = sell(state, {
      storeId: 'store-000001',
      items: [{ productId: 'water', qty: 1000 }],
      source: 'manual',
    });
    expect(oversell.ok).toBe(false);
    if (!oversell.ok) {
      expect(oversell.error.code).toBe('INSUFFICIENT_STOCK');
    }
    expect(state).toEqual(snapshotBeforeOversell);

    // 7. Вывод владельцу: 1000 ₽.
    const withdrawn = withdraw(state, 1000);
    expect(withdrawn.ok).toBe(true);
    if (!withdrawn.ok) return;
    state = withdrawn.value.state;
    expect(state.cash).toBe(2910);
    expect(state.ownerWithdrawn).toBe(1000);
    expect(state.operations.map((operation) => operation.type)).toEqual([
      'PURCHASE',
      'SALE',
      'WITHDRAWAL',
    ]);

    const cashBeforeDay = state.cash;
    const withdrawnBeforeDay = state.ownerWithdrawn;
    const purchasesBeforeDay = sumByType(state, 'PURCHASE');
    const revenueBeforeDay = sumByType(state, 'SALE');
    const stockBeforeDay = { ...state.stores[0]?.stock };

    // 8. Игровой день.
    const next = playDay(state);
    state = next;

    expect(state.day).toBe(2);
    const summary = state.dailyStats[0];
    expect(summary).toBeDefined();
    if (!summary) return;
    expect(summary.day).toBe(1);
    expect(summary.storeId).toBe('store-000001');

    // 9. Сверка: касса, выручка, расходы, результат, выводы.
    const daySales = state.operations.filter(
      (operation) => operation.type === 'SALE' && operation.source === 'simulation',
    );
    expect(state.operations).toHaveLength(3 + daySales.length);
    expect(summary.receipts).toBe(daySales.length);
    expect(
      daySales.reduce(
        (sum, operation) => sum + (operation.type === 'SALE' ? operation.amount : 0),
        0,
      ),
    ).toBe(summary.revenue);
    expect(
      daySales.reduce(
        (sum, operation) =>
          sum +
          (operation.type === 'SALE'
            ? operation.items.reduce((items, item) => items + item.qty, 0)
            : 0),
        0,
      ),
    ).toBe(summary.unitsSold);

    // Выручка выросла только на выручку дня; касса — на неё же.
    expect(sumByType(state, 'SALE')).toBe(revenueBeforeDay + summary.revenue);
    expect(state.cash).toBe(cashBeforeDay + summary.revenue);
    // Закупок в этот день не было — расходы не изменились.
    expect(sumByType(state, 'PURCHASE')).toBe(purchasesBeforeDay);
    expect(summary.automationEvents).toBe(0);
    // Все 4 товара ларька были в наличии и без дефицита — адаптация обновила каждый.
    expect(summary.adaptationUpdates).toBe(4);
    expect(summary.adaptationChanges).toHaveLength(4);

    // Вывод владельцу — не расход и не часть операционного результата:
    // он не изменился за день, а расходы периода — это только закупки.
    expect(state.ownerWithdrawn).toBe(withdrawnBeforeDay);
    expect(sumByType(state, 'WITHDRAWAL')).toBe(1000);
    const expenses = sumByType(state, 'PURCHASE');
    const revenue = sumByType(state, 'SALE');
    const operatingResult = revenue - expenses;
    expect(expenses).toBe(4300);
    expect(operatingResult).toBe(revenue - 4300);
    // Операционный результат не зависит от вывода.
    expect(operatingResult).toBe(210 + summary.revenue - 4300);
    // Денежный мост: касса = старт + выручка − закупки − выводы.
    expect(state.cash).toBe(state.initialCash + revenue - expenses - 1000);

    // День не тронул ручные операции: первыми в журнале идут поставка,
    // ручная продажа и вывод, дальше — только продажи симуляции.
    const manualOperations = state.operations.filter((operation) => operation.source === 'manual');
    expect(manualOperations.map((operation) => operation.type)).toEqual([
      'PURCHASE',
      'SALE',
      'WITHDRAWAL',
    ]);
    expect(state.operations.slice(0, 3).map((operation) => operation.source)).toEqual([
      'manual',
      'manual',
      'manual',
    ]);
    expect(state.operations.slice(3).every((operation) => operation.source === 'simulation')).toBe(
      true,
    );
    expect(daySales).toHaveLength(state.operations.length - 3);

    // Цена ручной продажи зафиксирована в чеке и не изменилась от симуляции.
    const manualSale = state.operations.find(
      (operation) => operation.type === 'SALE' && operation.source === 'manual',
    );
    expect(manualSale).toMatchObject({ amount: 210, day: 1 });
    if (manualSale && manualSale.type === 'SALE') {
      expect(manualSale.items.map((item) => item.unitPrice)).toEqual([40, 45]);
    }

    // Остатки: снимок перед началом дня минус проданное симуляцией за день.
    const daySold = productMap(0);
    for (const operation of daySales) {
      if (operation.type === 'SALE') {
        for (const item of operation.items) {
          daySold[item.productId] += item.qty;
        }
      }
    }
    const stock = state.stores[0]?.stock;
    expect(stock).toBeDefined();
    if (!stock || !stockBeforeDay) return;
    for (const productId of Object.keys(productMap(0)) as (keyof ProductNumberMap)[]) {
      expect(stock[productId]).toBe((stockBeforeDay[productId] ?? 0) - daySold[productId]);
      expect(stock[productId]).toBeGreaterThanOrEqual(0);
    }
    // Полный расход по журналу: ручная продажа + продажи симуляции.
    const soldTotal = soldByStore(state, 'store-000001');
    expect(soldTotal.water).toBe(3 + daySold.water);
    expect(soldTotal.bread).toBe(2 + daySold.bread);
    expect(stock.water).toBe(80 - soldTotal.water);
    expect(stock.bread).toBe(40 - soldTotal.bread);
    expect(stock.chocolate).toBe(20 - daySold.chocolate);
    expect(stock.chips).toBe(20 - daySold.chips);

    // Итоговая целостность журнала и сохранения.
    assertLedger(state);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
    // Исходное состояние старта не мутировано.
    expect(start).toEqual(snapshotStart);
  });

  it('несколько дней после опустошения полок: продаж нет, растут только потери', () => {
    const start = createNewGame(7, FIXED_DATE);
    const bought = purchase(start, {
      storeId: 'store-000001',
      items: [{ productId: 'water', qty: 5 }],
      source: 'manual',
    });
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;

    let state = bought.value.state;
    for (let index = 0; index < 4; index += 1) {
      state = playDay(state);
    }

    expect(state.day).toBe(5);
    expect(state.dailyStats).toHaveLength(4);
    expect(state.stores[0]?.stock.water).toBe(0);

    // Первый день распродал все 5 бутылок воды по 35 ₽ (175 ₽ выручки).
    const first = state.dailyStats[0];
    expect(first).toMatchObject({ day: 1, unitsSold: 5, revenue: 175 });
    // 5 единиц в корзинах по 1–3 штуки — от 2 до 5 чеков.
    expect(first?.receipts).toBeGreaterThanOrEqual(2);
    expect(first?.receipts).toBeLessThanOrEqual(5);
    // Полки пусты: все следующие дни — только упущенный спрос без продаж.
    for (const summary of state.dailyStats.slice(1)) {
      expect(summary.unitsSold).toBe(0);
      expect(summary.receipts).toBe(0);
      expect(summary.revenue).toBe(0);
      expect(summary.lostUnits).toBeGreaterThan(0);
      expect(summary.lostRevenue).toBeGreaterThan(0);
    }
    // Выручка первого дня целиком пополнила кассу.
    expect(state.cash).toBe(start.cash - 100 + 175);
    expect(sumByType(state, 'SALE')).toBe(175);
    expect(sumByType(state, 'PURCHASE')).toBe(100);
    // Каждый день даёт ровно один итог по магазину.
    expect(state.dailyStats.map((summary) => summary.day)).toEqual([1, 2, 3, 4]);
    assertLedger(state);
  });
});
