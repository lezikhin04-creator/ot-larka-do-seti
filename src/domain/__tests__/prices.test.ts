import { describe, expect, it } from 'vitest';
import { PRICE_MAX, PRICE_MIN } from '../config';
import { setPrice } from '../prices';
import { parseSave, stringifySave } from '../save';
import type { ProductId } from '../types';
import { basePrices, createTestState, createTestStore } from './fixtures';

function waterPrice(state: ReturnType<typeof createTestState>): number | undefined {
  return state.stores[0]?.prices.water;
}

describe('setPrice', () => {
  it('меняет цену товара в выбранном магазине, не трогая остальное', () => {
    const before = createTestState();
    const snapshot = structuredClone(before);

    const result = setPrice(before, 'store-1', 'water', 50);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const after = result.value;
    expect(after).not.toBe(before);
    expect(waterPrice(after)).toBe(50);
    expect(after.stores[0]?.prices.bread).toBe(45);
    expect(after.cash).toBe(before.cash);
    expect(after.stores[0]?.stock).toEqual(before.stores[0]?.stock);
    expect(after.operations).toEqual([]);
    expect(after.nextIds).toEqual(before.nextIds);
    // Исходное состояние не изменилось.
    expect(before).toEqual(snapshot);
  });

  it('меняет цену только в выбранном магазине сети', () => {
    const first = createTestStore({ id: 'store-1', format: 'network' });
    const second = createTestStore({
      id: 'store-2',
      name: 'Второй',
      format: 'shop',
      prices: basePrices(),
    });
    const before = createTestState({ stores: [first, second], activeStoreId: 'store-1' });

    const result = setPrice(before, 'store-2', 'milk', 75);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.stores[0]).toBe(first);
    expect(result.value.stores[1]?.prices.milk).toBe(75);
    expect(result.value.stores[1]?.prices.water).toBe(35);
    // Остатки не копируются: меняется только карта цен выбранного магазина.
    expect(result.value.stores[1]?.stock).toBe(second.stock);
  });

  it('допускает граничные цены 1 и 9 999 ₽', () => {
    const low = setPrice(createTestState(), 'store-1', 'water', PRICE_MIN);
    const high = setPrice(createTestState(), 'store-1', 'chips', PRICE_MAX);

    expect(low.ok && low.value.stores[0]?.prices.water).toBe(1);
    expect(high.ok && high.value.stores[0]?.prices.chips).toBe(9999);
  });

  it('если цена не изменилась, возвращает то же состояние', () => {
    const before = createTestState();
    const result = setPrice(before, 'store-1', 'water', 35);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe(before);
    }
  });

  it('результат сохраняется и проходит схему сохранения', () => {
    const result = setPrice(createTestState(), 'store-1', 'chocolate', 99);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const parsed = parseSave(stringifySave(result.value));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state.stores[0]?.prices.chocolate).toBe(99);
    }
  });

  it.each([
    ['0', 0],
    ['отрицательная', -10],
    ['дробная', 49.5],
    ['больше 9 999', 10000],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['строка', '50' as unknown as number],
  ])('отклоняет некорректную цену (%s) с кодом INVALID_PRICE', (_label, price) => {
    const before = createTestState();
    const snapshot = structuredClone(before);

    const result = setPrice(before, 'store-1', 'water', price);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INVALID_PRICE');
    expect(result.error.message).toMatch(/Цена должна быть целым числом от 1\s₽ до 9\s999\s₽/);
    expect(result.error.details).toEqual({ min: PRICE_MIN, max: PRICE_MAX });
    expect(before).toEqual(snapshot);
  });

  it('отклоняет товар выше доступного этапа с пояснением', () => {
    const before = createTestState();
    const result = setPrice(before, 'store-1', 'icecream', 80);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect(result.error.message).toBe(
      'Товар «Мороженое» недоступен в формате «Ларёк»: он откроется на этапе «Сеть».',
    );
    expect(result.error.details).toEqual({ productId: 'icecream', requiredTier: 3 });
    expect(before).toEqual(createTestState());
  });

  it('отклоняет недоступный товар и в магазине (энергетик — только сеть)', () => {
    const state = createTestState({
      stores: [createTestStore({ format: 'shop' })],
      activeStoreId: 'store-1',
    });

    const result = setPrice(state, 'store-1', 'energy', 110);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
      expect(result.error.message).toContain('Энергетик');
      expect(result.error.message).toContain('Сеть');
    }
  });

  it('отклоняет несуществующий магазин', () => {
    const result = setPrice(createTestState(), 'store-404', 'water', 40);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('STORE_NOT_FOUND');
    }
  });

  it('отклоняет неизвестный товар', () => {
    const result = setPrice(createTestState(), 'store-1', 'unknown' as ProductId, 40);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
      expect(result.error.message).toContain('нет в каталоге');
    }
  });
});
