import { describe, expect, it } from 'vitest';
import { previewPurchase, purchase, type PurchaseInput } from '../purchases';
import { parseSave, stringifySave } from '../save';
import type { GameState, ProductId } from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

/** Приводит любые пробелы (включая неразрывные) к обычному пробелу. */
function norm(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function waterStock(state: GameState): number | undefined {
  return state.stores[0]?.stock.water;
}

describe('purchase: успешная поставка', () => {
  it('списывает деньги, увеличивает остатки и пишет одну операцию PURCHASE', () => {
    const before = createTestState();
    const snapshot = structuredClone(before);

    const result = purchase(before, {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 10 },
        { productId: 'bread', qty: 5 },
      ],
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state, operation } = result.value;

    // 10 × 20 + 5 × 25 = 325
    expect(state.cash).toBe(8000 - 325);
    expect(waterStock(state)).toBe(10);
    expect(state.stores[0]?.stock.bread).toBe(5);
    expect(state.stores[0]?.stock.chocolate).toBe(0);

    expect(state.operations).toEqual([operation]);
    expect(operation).toMatchObject({
      id: 'op-000001',
      seq: 1,
      day: 1,
      type: 'PURCHASE',
      storeId: 'store-1',
      source: 'manual',
      amount: 325,
      cashDelta: -325,
      cashBefore: 8000,
      cashAfter: 7675,
      supplier: 'Поставщик',
    });
    expect(operation.items).toEqual([
      { productId: 'water', qty: 10, unitCost: 20, stockBefore: 0, stockAfter: 10 },
      { productId: 'bread', qty: 5, unitCost: 25, stockBefore: 0, stockAfter: 5 },
    ]);
    expect('ruleId' in operation).toBe(false);
    expect(state.nextIds.operation).toBe(2);

    // Исходное состояние не изменилось.
    expect(before).toEqual(snapshot);
  });

  it('вторая поставка продолжает нумерацию и учитывает новые остатки и кассу', () => {
    const first = purchase(createTestState(), {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 10 }],
      source: 'manual',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = purchase(first.value.state, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 4 }],
      source: 'manual',
    });

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.operation.id).toBe('op-000002');
    expect(second.value.operation.seq).toBe(2);
    expect(second.value.operation.items[0]).toEqual({
      productId: 'water',
      qty: 4,
      unitCost: 20,
      stockBefore: 10,
      stockAfter: 14,
    });
    expect(second.value.operation.cashBefore).toBe(7800);
    expect(second.value.operation.cashAfter).toBe(7720);
    expect(second.value.state.cash).toBe(7720);
    expect(waterStock(second.value.state)).toBe(14);
    expect(second.value.state.operations).toHaveLength(2);
  });

  it('граница cash === total: заказ на всю кассу проходит', () => {
    const before = createTestState({ cash: 200 });
    const result = purchase(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 10 }],
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state.cash).toBe(0);
    expect(result.value.operation.cashAfter).toBe(0);
    expect(waterStock(result.value.state)).toBe(10);
  });

  it('автоматическая закупка сохраняет source и ruleId', () => {
    const result = purchase(createTestState(), {
      storeId: 'store-1',
      items: [{ productId: 'bread', qty: 2 }],
      source: 'auto',
      ruleId: 'rule-000001',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.operation.source).toBe('auto');
    expect(result.value.operation.ruleId).toBe('rule-000001');
    expect(result.value.operation.amount).toBe(50);
  });

  it('ручная закупка игнорирует переданный ruleId', () => {
    const result = purchase(createTestState(), {
      storeId: 'store-1',
      items: [{ productId: 'bread', qty: 1 }],
      source: 'manual',
      ruleId: 'rule-000001',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect('ruleId' in result.value.operation).toBe(false);
  });

  it('результат проходит валидацию схемы сохранения', () => {
    const result = purchase(createTestState(), {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 3 },
        { productId: 'chips', qty: 2 },
      ],
      source: 'manual',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(parseSave(stringifySave(result.value.state)).ok).toBe(true);
  });

  it('поставка в магазин формата shop разрешает товары второго уровня', () => {
    const state = createTestState({
      stores: [createTestStore({ format: 'shop' })],
      activeStoreId: 'store-1',
    });
    const result = purchase(state, {
      storeId: 'store-1',
      items: [
        { productId: 'milk', qty: 2 },
        { productId: 'coffee', qty: 1 },
      ],
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 2 × 35 + 1 × 70 = 140
    expect(result.value.operation.amount).toBe(140);
    expect(result.value.state.stores[0]?.stock.milk).toBe(2);
    expect(result.value.state.stores[0]?.stock.coffee).toBe(1);
  });
});

describe('purchase: нехватка денег («всё или ничего»)', () => {
  it('не хватает 1 ₽ — отказ, состояние не меняется, операция не создана', () => {
    const before = createTestState({ cash: 199 });
    const snapshot = structuredClone(before);

    const result = purchase(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 10 }],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(result.error.details).toEqual({ required: 200, available: 199, shortfall: 1 });
    expect(norm(result.error.message)).toBe(
      'Не хватает 1 ₽: заказ стоит 200 ₽, в кассе 199 ₽. Уменьшите количество или выберите товар дешевле.',
    );
    expect(before).toEqual(snapshot);
    expect(before.operations).toEqual([]);
  });

  it('объяснение нехватки содержит точные суммы (пример из ТЗ)', () => {
    const before = createTestState({ cash: 1280 });
    const result = purchase(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 80 }],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(result.error.details).toEqual({ required: 1600, available: 1280, shortfall: 320 });
    expect(norm(result.error.message)).toBe(
      'Не хватает 320 ₽: заказ стоит 1 600 ₽, в кассе 1 280 ₽. Уменьшите количество или выберите товар дешевле.',
    );
  });

  it('многопозиционный заказ отклоняется целиком, если не хватает даже на часть', () => {
    const before = createTestState({ cash: 300 });
    const snapshot = structuredClone(before);

    // water 10 × 20 = 200 (хватило бы), bread 5 × 25 = 125 → всего 325 > 300
    const result = purchase(before, {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 10 },
        { productId: 'bread', qty: 5 },
      ],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(result.error.details).toEqual({ required: 325, available: 300, shortfall: 25 });
    expect(before).toEqual(snapshot);
    expect(waterStock(before)).toBe(0);
  });

  it('после отказа уменьшенный по подсказке заказ проходит', () => {
    const before = createTestState({ cash: 300 });
    const preview = previewPurchase(before, 'store-1', [
      { productId: 'water', qty: 10 },
      { productId: 'bread', qty: 5 },
    ]);

    const result = purchase(before, {
      storeId: 'store-1',
      items: preview.rows.map((row) => ({ productId: row.productId, qty: row.affordableQty })),
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.operation.amount).toBe(300);
    expect(result.value.state.cash).toBe(0);
    expect(waterStock(result.value.state)).toBe(10);
    expect(result.value.state.stores[0]?.stock.bread).toBe(4);
  });
});

describe('purchase: валидация', () => {
  it('пустой список товаров — EMPTY_ORDER', () => {
    const before = createTestState();
    const result = purchase(before, { storeId: 'store-1', items: [], source: 'manual' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('EMPTY_ORDER');
      expect(result.error.message).toBe('Заказ пуст: добавьте хотя бы один товар.');
    }
    expect(before).toEqual(createTestState());
  });

  it.each([
    ['ноль', 0],
    ['отрицательное', -3],
    ['дробное', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('некорректное количество (%s) — INVALID_QTY', (_label, qty) => {
    const before = createTestState();
    const result = purchase(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty }],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INVALID_QTY');
    expect(result.error.message).toBe(
      'Количество товара «Вода 0,5 л» должно быть целым числом больше 0.',
    );
    expect(before).toEqual(createTestState());
  });

  it('дубликат товара в одном заказе — DUPLICATE_ITEM', () => {
    const result = purchase(createTestState(), {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 2 },
        { productId: 'water', qty: 3 },
      ],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('DUPLICATE_ITEM');
      expect(result.error.message).toBe('Товар «Вода 0,5 л» указан в заказе несколько раз.');
      expect(result.error.details).toEqual({ productId: 'water' });
    }
  });

  it('недоступный в ларьке товар — PRODUCT_UNAVAILABLE с пояснением', () => {
    const before = createTestState();
    const result = purchase(before, {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 1 },
        { productId: 'icecream', qty: 1 },
      ],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect(result.error.message).toBe(
      'Товар «Мороженое» недоступен в формате «Ларёк»: он откроется на этапе «Сеть».',
    );
    expect(result.error.details).toEqual({ productId: 'icecream', requiredTier: 3 });
    expect(before).toEqual(createTestState());
  });

  it('энергетик недоступен в магазине формата shop', () => {
    const state = createTestState({
      stores: [createTestStore({ format: 'shop' })],
      activeStoreId: 'store-1',
    });
    const result = purchase(state, {
      storeId: 'store-1',
      items: [{ productId: 'energy', qty: 1 }],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
      expect(result.error.message).toBe(
        'Товар «Энергетик» недоступен в формате «Магазин»: он откроется на этапе «Сеть».',
      );
    }
  });

  it('несуществующий магазин — STORE_NOT_FOUND', () => {
    const result = purchase(createTestState(), {
      storeId: 'store-404',
      items: [{ productId: 'water', qty: 1 }],
      source: 'manual',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('STORE_NOT_FOUND');
    }
  });

  it('неизвестный товар — PRODUCT_UNAVAILABLE', () => {
    const result = purchase(createTestState(), {
      storeId: 'store-1',
      items: [{ productId: 'unknown' as ProductId, qty: 1 }],
      source: 'manual',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
      expect(result.error.message).toBe('Такого товара нет в каталоге.');
    }
  });

  it('автоматическая закупка без ruleId отклоняется', () => {
    const before = createTestState();
    const input: PurchaseInput = {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 1 }],
      source: 'auto',
    };
    const result = purchase(before, input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_INPUT');
      expect(result.error.details).toEqual({ source: 'auto' });
    }
    expect(before).toEqual(createTestState());
  });
});

describe('previewPurchase', () => {
  it('считает строки, итог и нехватку для заказа больше кассы', () => {
    const state = createTestState({ cash: 1280 });
    const preview = previewPurchase(state, 'store-1', [
      { productId: 'water', qty: 80 },
      { productId: 'bread', qty: 10 },
    ]);

    expect(preview.storeId).toBe('store-1');
    expect(preview.cash).toBe(1280);
    expect(preview.canAfford).toBe(false);
    expect(preview.total).toBe(1600 + 250);
    expect(preview.totalQty).toBe(90);
    expect(preview.shortfall).toBe(570);

    expect(preview.rows).toEqual([
      {
        productId: 'water',
        name: 'Вода 0,5 л',
        icon: '💧',
        qty: 80,
        unitCost: 20,
        amount: 1600,
        affordableQty: 64,
        affordableAmount: 1280,
      },
      {
        productId: 'bread',
        name: 'Хлеб',
        icon: '🍞',
        qty: 10,
        unitCost: 25,
        amount: 250,
        affordableQty: 0,
        affordableAmount: 0,
      },
    ]);
    expect(preview.affordableTotal).toBe(1280);
    expect(preview.affordableTotal).toBeLessThanOrEqual(preview.cash);
  });

  it('распределяет кассу последовательно: сумма урезанных позиций не превышает кассу', () => {
    const state = createTestState({ cash: 300 });
    const items = [
      { productId: 'water' as const, qty: 10 },
      { productId: 'bread' as const, qty: 5 },
    ];
    const preview = previewPurchase(state, 'store-1', items);

    expect(preview.total).toBe(325);
    expect(preview.shortfall).toBe(25);
    expect(preview.canAfford).toBe(false);
    expect(preview.rows.map((row) => row.affordableQty)).toEqual([10, 4]);
    expect(preview.rows.map((row) => row.affordableAmount)).toEqual([200, 100]);
    expect(preview.affordableTotal).toBe(300);

    const cost = preview.rows.reduce((sum, row) => sum + row.affordableQty * row.unitCost, 0);
    expect(cost).toBe(preview.affordableTotal);
    expect(cost).toBeLessThanOrEqual(state.cash);
  });

  it('на разные наборы позиций и кассу сумма урезанных позиций всегда ≤ кассы', () => {
    const catalogs = [
      [
        { productId: 'water' as const, qty: 7 },
        { productId: 'bread' as const, qty: 4 },
        { productId: 'chocolate' as const, qty: 3 },
        { productId: 'chips' as const, qty: 2 },
      ],
      [
        { productId: 'chips' as const, qty: 9 },
        { productId: 'water' as const, qty: 1 },
      ],
      [{ productId: 'chocolate' as const, qty: 5 }],
    ];

    for (const cash of [0, 1, 19, 20, 39, 45, 99, 150, 333, 1000]) {
      for (const items of catalogs) {
        const preview = previewPurchase(createTestState({ cash }), 'store-1', items);
        const cost = preview.rows.reduce((sum, row) => sum + row.affordableQty * row.unitCost, 0);
        expect(cost).toBe(preview.affordableTotal);
        expect(cost).toBeLessThanOrEqual(cash);
        for (const row of preview.rows) {
          expect(Number.isInteger(row.affordableQty)).toBe(true);
          expect(row.affordableQty).toBeGreaterThanOrEqual(0);
          expect(row.affordableQty).toBeLessThanOrEqual(row.qty);
        }
        expect(preview.canAfford).toBe(preview.total <= cash);
        expect(preview.shortfall).toBe(Math.max(0, preview.total - cash));
      }
    }
  });

  it('если денег достаточно, affordableQty совпадает с запрошенным количеством', () => {
    const preview = previewPurchase(createTestState(), 'store-1', [
      { productId: 'water', qty: 10 },
      { productId: 'chips', qty: 3 },
    ]);

    expect(preview.canAfford).toBe(true);
    expect(preview.shortfall).toBe(0);
    expect(preview.total).toBe(10 * 20 + 3 * 45);
    expect(preview.rows.map((row) => row.affordableQty)).toEqual([10, 3]);
    expect(preview.affordableTotal).toBe(preview.total);
  });

  it('пустой заказ: нули, canAfford = true', () => {
    const preview = previewPurchase(createTestState(), 'store-1', []);
    expect(preview).toEqual({
      storeId: 'store-1',
      rows: [],
      totalQty: 0,
      total: 0,
      cash: 8000,
      canAfford: true,
      shortfall: 0,
      affordableTotal: 0,
    });
  });

  it('при нулевой кассе ничего нельзя позволить, кроме нулевых количеств', () => {
    const preview = previewPurchase(createTestState({ cash: 0 }), 'store-1', [
      { productId: 'water', qty: 3 },
    ]);
    expect(preview.canAfford).toBe(false);
    expect(preview.shortfall).toBe(60);
    expect(preview.rows[0]?.affordableQty).toBe(0);
    expect(preview.affordableTotal).toBe(0);
  });

  it('некорректные количества и неизвестные товары не ломают предпросмотр', () => {
    const preview = previewPurchase(createTestState({ cash: 100 }), 'store-1', [
      { productId: 'water', qty: 2.9 },
      { productId: 'bread', qty: -5 },
      { productId: 'chocolate', qty: Number.NaN },
      { productId: 'unknown' as ProductId, qty: 4 },
      { productId: 'chips', qty: 1 },
    ]);

    expect(preview.rows.map((row) => [row.productId, row.qty, row.affordableQty])).toEqual([
      ['water', 2, 2],
      ['bread', 0, 0],
      ['chocolate', 0, 0],
      ['chips', 1, 1],
    ]);
    // 2 × 20 + 1 × 45 = 85 ≤ 100
    expect(preview.total).toBe(85);
    expect(preview.canAfford).toBe(true);
    expect(preview.affordableTotal).toBe(85);
  });

  it('предпросмотр согласован с purchase и не меняет состояние', () => {
    const state = createTestState({ cash: 1000 });
    const snapshot = structuredClone(state);
    const items = [
      { productId: 'water' as const, qty: 12 },
      { productId: 'bread' as const, qty: 6 },
    ];

    const preview = previewPurchase(state, 'store-1', items);
    const result = purchase(state, { storeId: 'store-1', items, source: 'manual' });

    expect(preview.total).toBe(12 * 20 + 6 * 25);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.operation.amount).toBe(preview.total);
      expect(result.value.state.cash).toBe(preview.cash - preview.total);
    }
    expect(state).toEqual(snapshot);
  });

  it('пустая карта остатков в состоянии не влияет на предпросмотр', () => {
    const state = createTestState({
      cash: 50,
      stores: [createTestStore({ stock: productMap(0) })],
    });
    const preview = previewPurchase(state, 'store-1', [{ productId: 'bread', qty: 2 }]);
    expect(preview.total).toBe(50);
    expect(preview.canAfford).toBe(true);
    expect(preview.rows[0]?.affordableQty).toBe(2);
  });
});
