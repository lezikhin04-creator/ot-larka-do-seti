import { describe, expect, it } from 'vitest';
import { purchase } from '../purchases';
import { sell } from '../sales';
import { parseSave, stringifySave } from '../save';
import { getMaxWithdrawable, withdraw } from '../withdrawals';
import type { GameState, ProductNumberMap } from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

function norm(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function stateWithStock(stock: Partial<ProductNumberMap>, cash = 8000): GameState {
  const store = createTestStore({ stock: { ...productMap(0), ...stock } });
  return createTestState({ cash, stores: [store], activeStoreId: store.id });
}

function sumByType(state: GameState, type: 'SALE' | 'PURCHASE' | 'WITHDRAWAL'): number {
  return state.operations
    .filter((operation) => operation.type === type)
    .reduce((sum, operation) => sum + operation.amount, 0);
}

describe('withdraw: вывод денег владельцу', () => {
  it('уменьшает кассу, увеличивает ownerWithdrawn и пишет операцию WITHDRAWAL без привязки к магазину', () => {
    const before = stateWithStock({ water: 5 });
    const snapshot = structuredClone(before);

    const result = withdraw(before, 1500);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state, operation } = result.value;

    expect(state.cash).toBe(6500);
    expect(state.ownerWithdrawn).toBe(1500);
    expect(state.stores).toEqual(before.stores);
    expect(state.operations).toEqual([operation]);
    expect(operation).toEqual({
      id: 'op-000001',
      seq: 1,
      day: 1,
      type: 'WITHDRAWAL',
      storeId: null,
      source: 'manual',
      items: [],
      amount: 1500,
      cashDelta: -1500,
      cashBefore: 8000,
      cashAfter: 6500,
      ownerDelta: 1500,
    });
    expect(state.nextIds.operation).toBe(2);
    expect(before).toEqual(snapshot);
  });

  it('граница amount === cash: можно вывести всю кассу', () => {
    const result = withdraw(stateWithStock({}, 3200), 3200);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state.cash).toBe(0);
    expect(result.value.state.ownerWithdrawn).toBe(3200);
    expect(result.value.operation.cashAfter).toBe(0);
    expect(getMaxWithdrawable(result.value.state)).toBe(0);
  });

  it('getMaxWithdrawable возвращает всю кассу', () => {
    expect(getMaxWithdrawable(stateWithStock({}, 777))).toBe(777);
    expect(getMaxWithdrawable(stateWithStock({}, 0))).toBe(0);
  });

  it('несколько выводов накапливаются в ownerWithdrawn', () => {
    const first = withdraw(stateWithStock({}, 8000), 1000);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = withdraw(first.value.state, 500);
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    const third = withdraw(second.value.state, 2500);
    expect(third.ok).toBe(true);
    if (!third.ok) return;

    expect(third.value.state.cash).toBe(4000);
    expect(third.value.state.ownerWithdrawn).toBe(4000);
    expect(third.value.state.operations.map((op) => op.id)).toEqual([
      'op-000001',
      'op-000002',
      'op-000003',
    ]);
    expect(third.value.state.operations.map((op) => op.amount)).toEqual([1000, 500, 2500]);
  });

  it('вывод не меняет итоги продаж и закупок и не является расходом', () => {
    const purchased = purchase(createTestState(), {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 10 }],
      source: 'manual',
    });
    expect(purchased.ok).toBe(true);
    if (!purchased.ok) return;

    const sold = sell(purchased.value.state, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 3 }],
      customer: { name: 'Анна', avatar: '👩' },
      source: 'manual',
    });
    expect(sold.ok).toBe(true);
    if (!sold.ok) return;

    const beforeWithdraw = sold.value.state;
    const revenueBefore = sumByType(beforeWithdraw, 'SALE');
    const purchasesBefore = sumByType(beforeWithdraw, 'PURCHASE');
    const stockBefore = beforeWithdraw.stores[0]?.stock;

    const result = withdraw(beforeWithdraw, 700);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const state = result.value.state;

    expect(revenueBefore).toBe(105);
    expect(purchasesBefore).toBe(200);
    expect(sumByType(state, 'SALE')).toBe(revenueBefore);
    expect(sumByType(state, 'PURCHASE')).toBe(purchasesBefore);
    expect(sumByType(state, 'WITHDRAWAL')).toBe(700);
    expect(state.stores[0]?.stock).toEqual(stockBefore);
    expect(state.cash).toBe(beforeWithdraw.cash - 700);
    expect(state.ownerWithdrawn).toBe(700);
    // Операционный результат (выручка − закупки) не изменился выводом.
    expect(sumByType(state, 'SALE') - sumByType(state, 'PURCHASE')).toBe(105 - 200);
    // Касса сходится: initialCash + Σ cashDelta.
    expect(state.cash).toBe(
      state.initialCash + state.operations.reduce((sum, op) => sum + op.cashDelta, 0),
    );
  });

  it('результат проходит валидацию схемы сохранения', () => {
    const result = withdraw(createTestState(), 1000);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(parseSave(stringifySave(result.value.state)).ok).toBe(true);
    }
  });
});

describe('withdraw: ошибки', () => {
  it.each([
    ['ноль', 0],
    ['отрицательное', -100],
    ['дробное', 10.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['строка', '100' as unknown as number],
  ])('некорректная сумма (%s) — INVALID_AMOUNT, состояние не меняется', (_label, amount) => {
    const before = stateWithStock({ water: 5 });
    const snapshot = structuredClone(before);

    const result = withdraw(before, amount);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INVALID_AMOUNT');
    expect(result.error.message).toBe('Сумма вывода должна быть целым числом больше 0 ₽.');
    expect(result.error.details).toEqual({ min: 1 });
    expect(before).toEqual(snapshot);
  });

  it('сумма больше кассы — INSUFFICIENT_CASH с объяснением нехватки', () => {
    const before = stateWithStock({}, 8000);
    const snapshot = structuredClone(before);

    const result = withdraw(before, 8001);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INSUFFICIENT_CASH');
    expect(norm(result.error.message)).toBe(
      'Не хватает 1 ₽: вы хотите вывести 8 001 ₽, а в кассе 8 000 ₽.',
    );
    expect(result.error.details).toEqual({ required: 8001, available: 8000, shortfall: 1 });
    expect(before).toEqual(snapshot);
    expect(before.operations).toEqual([]);
    expect(before.ownerWithdrawn).toBe(0);
  });

  it('при пустой кассе вывод 1 ₽ отклоняется как INSUFFICIENT_CASH', () => {
    const result = withdraw(stateWithStock({}, 0), 1);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INSUFFICIENT_CASH');
      expect(result.error.details).toEqual({ required: 1, available: 0, shortfall: 1 });
    }
  });

  it('после неудачной попытки можно вывести доступную сумму', () => {
    const before = stateWithStock({}, 500);
    const failed = withdraw(before, 600);
    expect(failed.ok).toBe(false);

    const success = withdraw(before, 500);
    expect(success.ok).toBe(true);
    if (success.ok) {
      expect(success.value.state.cash).toBe(0);
      expect(success.value.state.ownerWithdrawn).toBe(500);
    }
  });
});
