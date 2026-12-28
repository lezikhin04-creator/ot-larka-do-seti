import { describe, expect, it } from 'vitest';
import { CUSTOMER_AVATARS, CUSTOMER_NAMES, makeCustomer } from '../customers';
import { setPrice } from '../prices';
import { parseSave, stringifySave } from '../save';
import { sell, type SellInput } from '../sales';
import { createRng, rngFromState } from '../rng';
import type { GameState, ProductId, ProductNumberMap } from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

const ANNA = { name: 'Анна', avatar: '👩' };

function norm(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function stateWithStock(
  stock: Partial<ProductNumberMap>,
  overrides: Partial<GameState> = {},
): GameState {
  const store = createTestStore({ stock: { ...productMap(0), ...stock } });
  return createTestState({ stores: [store], activeStoreId: store.id, ...overrides });
}

describe('makeCustomer', () => {
  it('выбирает имя и аватар из фиксированных списков', () => {
    const rng = createRng(42);
    for (let index = 0; index < 100; index += 1) {
      const customer = makeCustomer(rng);
      expect(CUSTOMER_NAMES).toContain(customer.name);
      expect(CUSTOMER_AVATARS).toContain(customer.avatar);
    }
  });

  it('детерминирован: одинаковое состояние RNG даёт одинаковых покупателей', () => {
    const first = createRng(2026);
    const second = createRng(2026);
    const a = Array.from({ length: 10 }, () => makeCustomer(first));
    const b = Array.from({ length: 10 }, () => makeCustomer(second));
    expect(a).toEqual(b);
  });

  it('разные seed дают разные последовательности покупателей', () => {
    const first = Array.from({ length: 5 }, (_, i) => {
      const rng = createRng(1);
      for (let skip = 0; skip < i; skip += 1) makeCustomer(rng);
      return makeCustomer(rng);
    });
    const second = Array.from({ length: 5 }, (_, i) => {
      const rng = createRng(2);
      for (let skip = 0; skip < i; skip += 1) makeCustomer(rng);
      return makeCustomer(rng);
    });
    expect(first).not.toEqual(second);
  });

  it('тратит ровно два вызова pick (продвигает состояние RNG)', () => {
    const rng = createRng(7);
    const before = rng.getState();
    const customer = makeCustomer(rng);
    expect(rng.getState()).not.toBe(before);

    const reference = rngFromState(before);
    expect(customer).toEqual({
      name: reference.pick(CUSTOMER_NAMES),
      avatar: reference.pick(CUSTOMER_AVATARS),
    });
  });
});

describe('sell: успешная продажа', () => {
  it('уменьшает остаток, увеличивает кассу и пишет операцию SALE со снимками', () => {
    const before = stateWithStock({ water: 10 });
    const snapshot = structuredClone(before);

    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 3 }],
      customer: ANNA,
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state, operation } = result.value;

    expect(state.cash).toBe(8000 + 105);
    expect(state.stores[0]?.stock.water).toBe(7);
    expect(state.stores[0]?.stock.bread).toBe(0);
    expect(state.operations).toEqual([operation]);
    expect(operation).toEqual({
      id: 'op-000001',
      seq: 1,
      day: 1,
      type: 'SALE',
      storeId: 'store-1',
      source: 'manual',
      items: [{ productId: 'water', qty: 3, unitPrice: 35, stockBefore: 10, stockAfter: 7 }],
      amount: 105,
      cashDelta: 105,
      cashBefore: 8000,
      cashAfter: 8105,
      customer: ANNA,
    });
    expect(state.nextIds.operation).toBe(2);
    expect(before).toEqual(snapshot);
  });

  it('мультипозиционный чек: суммы и остатки по всем позициям', () => {
    const before = stateWithStock({ water: 5, bread: 4, chips: 2 });

    const result = sell(before, {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 2 },
        { productId: 'bread', qty: 1 },
        { productId: 'chips', qty: 2 },
      ],
      customer: ANNA,
      source: 'simulation',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { state, operation } = result.value;

    // 2 × 35 + 1 × 45 + 2 × 80 = 70 + 45 + 160 = 275
    expect(operation.amount).toBe(275);
    expect(operation.source).toBe('simulation');
    expect(operation.items).toEqual([
      { productId: 'water', qty: 2, unitPrice: 35, stockBefore: 5, stockAfter: 3 },
      { productId: 'bread', qty: 1, unitPrice: 45, stockBefore: 4, stockAfter: 3 },
      { productId: 'chips', qty: 2, unitPrice: 80, stockBefore: 2, stockAfter: 0 },
    ]);
    expect(state.cash).toBe(8275);
    expect(state.stores[0]?.stock).toMatchObject({ water: 3, bread: 3, chips: 0, chocolate: 0 });
  });

  it('можно продать весь остаток без остатка (граница qty === stock)', () => {
    const before = stateWithStock({ water: 3 });
    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 3 }],
      customer: ANNA,
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state.stores[0]?.stock.water).toBe(0);
    expect(result.value.operation.items[0]?.stockAfter).toBe(0);
    expect(result.value.state.cash).toBe(8000 + 105);
  });

  it('использует новую цену, если её изменили перед продажей', () => {
    const before = stateWithStock({ water: 4 });
    const repriced = setPrice(before, 'store-1', 'water', 50);
    expect(repriced.ok).toBe(true);
    if (!repriced.ok) return;

    const result = sell(repriced.value, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 2 }],
      customer: ANNA,
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.operation.items[0]).toEqual({
      productId: 'water',
      qty: 2,
      unitPrice: 50,
      stockBefore: 4,
      stockAfter: 2,
    });
    expect(result.value.operation.amount).toBe(100);
    expect(result.value.state.cash).toBe(8100);
    // Исходная (до изменения цены) цена в старом состоянии не поменялась.
    expect(before.stores[0]?.prices.water).toBe(35);
  });

  it('если покупатель не передан, генерирует его через RNG состояния и сохраняет новое состояние RNG', () => {
    const before = stateWithStock({ water: 10 });
    const reference = rngFromState(before.rngState);
    const expectedCustomer = makeCustomer(reference);

    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 1 }],
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.operation.customer).toEqual(expectedCustomer);
    expect(result.value.state.rngState).toBe(reference.getState());
    expect(result.value.state.rngState).not.toBe(before.rngState);
  });

  it('переданный покупатель не тратит RNG', () => {
    const before = stateWithStock({ water: 10 });
    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 1 }],
      customer: ANNA,
      source: 'manual',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state.rngState).toBe(before.rngState);
  });

  it('неудачная продажа без покупателя не сдвигает RNG: следующая удачная получает того же покупателя', () => {
    const before = stateWithStock({ water: 1 });
    const reference = rngFromState(before.rngState);
    const expectedCustomer = makeCustomer(reference);

    const failed = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 5 }],
      source: 'manual',
    });
    expect(failed.ok).toBe(false);

    const ok = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 1 }],
      source: 'manual',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.operation.customer).toEqual(expectedCustomer);
      expect(ok.value.state.rngState).toBe(reference.getState());
    }
  });

  it('вторая продажа продолжает нумерацию и цепочку кассы', () => {
    const first = sell(stateWithStock({ water: 10 }), {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 2 }],
      customer: ANNA,
      source: 'manual',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = sell(first.value.state, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 3 }],
      customer: { name: 'Борис', avatar: '👨' },
      source: 'manual',
    });

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.operation.id).toBe('op-000002');
    expect(second.value.operation.seq).toBe(2);
    expect(second.value.operation.cashBefore).toBe(first.value.operation.cashAfter);
    expect(second.value.operation.items[0]).toMatchObject({ stockBefore: 8, stockAfter: 5 });
    expect(second.value.state.cash).toBe(8000 + 70 + 105);
  });

  it('результат проходит валидацию схемы сохранения', () => {
    const result = sell(stateWithStock({ water: 10, bread: 5 }), {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 2 },
        { productId: 'bread', qty: 1 },
      ],
      source: 'manual',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(parseSave(stringifySave(result.value.state)).ok).toBe(true);
    }
  });
});

describe('sell: запрет оверселла', () => {
  it('нельзя продать больше, чем есть: ошибка с остатком и запросом, состояние не меняется', () => {
    const before = stateWithStock({ water: 3 });
    const snapshot = structuredClone(before);
    const reference = rngFromState(before.rngState);

    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 5 }],
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INSUFFICIENT_STOCK');
    expect(norm(result.error.message)).toBe(
      'Недостаточно товара: Вода 0,5 л — в наличии 3 шт, запрошено 5 шт.',
    );
    expect(result.error.details).toEqual({
      productId: 'water',
      available: 3,
      requested: 5,
      deficits: 'Вода 0,5 л',
    });
    expect(before).toEqual(snapshot);
    expect(before.operations).toEqual([]);
    // RNG не сдвинулся: покупатель не генерировался.
    expect(rngFromState(before.rngState).getState()).toBe(reference.getState());
  });

  it('при нулевом остатке продажа невозможна', () => {
    const before = stateWithStock({});
    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 1 }],
      customer: ANNA,
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INSUFFICIENT_STOCK');
    expect(norm(result.error.message)).toBe(
      'Недостаточно товара: Вода 0,5 л — в наличии 0 шт, запрошено 1 шт.',
    );
    expect(before).toEqual(stateWithStock({}));
  });

  it('мультипозиционный чек с нехваткой по одной позиции отклоняется целиком', () => {
    const before = stateWithStock({ water: 5, bread: 2 });
    const snapshot = structuredClone(before);

    const result = sell(before, {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 2 },
        { productId: 'bread', qty: 3 },
      ],
      customer: ANNA,
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('INSUFFICIENT_STOCK');
    expect(result.error.details).toEqual({
      productId: 'bread',
      available: 2,
      requested: 3,
      deficits: 'Хлеб',
    });
    expect(norm(result.error.message)).toBe(
      'Недостаточно товара: Хлеб — в наличии 2 шт, запрошено 3 шт.',
    );
    expect(before).toEqual(snapshot);
    expect(before.operations).toEqual([]);
  });

  it('перечисляет все дефициты в одном сообщении', () => {
    const before = stateWithStock({ water: 5, bread: 2, chips: 1 });
    const result = sell(before, {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 6 },
        { productId: 'chips', qty: 1 },
        { productId: 'bread', qty: 3 },
      ],
      customer: ANNA,
      source: 'manual',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(norm(result.error.message)).toBe(
      'Недостаточно товара: Вода 0,5 л — в наличии 5 шт, запрошено 6 шт; Хлеб — в наличии 2 шт, запрошено 3 шт.',
    );
    expect(result.error.details).toEqual({
      productId: 'water',
      available: 5,
      requested: 6,
      deficits: 'Вода 0,5 л, Хлеб',
    });
  });

  it('продажа в одном магазине не трогает остатки другого', () => {
    const first = createTestStore({ id: 'store-1', stock: { ...productMap(0), water: 5 } });
    const second = createTestStore({
      id: 'store-2',
      name: 'Второй',
      stock: { ...productMap(0), water: 5 },
    });
    const before = createTestState({ stores: [first, second], activeStoreId: 'store-1' });

    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 2 }],
      customer: ANNA,
      source: 'manual',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state.stores[0]?.stock.water).toBe(3);
    expect(result.value.state.stores[1]).toBe(second);
    expect(result.value.state.stores[1]?.stock.water).toBe(5);
  });
});

describe('sell: валидация', () => {
  it('пустой чек — EMPTY_SALE', () => {
    const before = stateWithStock({ water: 5 });
    const result = sell(before, { storeId: 'store-1', items: [], source: 'manual' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('EMPTY_SALE');
      expect(result.error.message).toBe('Чек пуст: добавьте хотя бы один товар.');
    }
    expect(before).toEqual(stateWithStock({ water: 5 }));
  });

  it.each([
    ['ноль', 0],
    ['отрицательное', -2],
    ['дробное', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('некорректное количество (%s) — INVALID_QTY', (_label, qty) => {
    const before = stateWithStock({ water: 5 });
    const result = sell(before, {
      storeId: 'store-1',
      items: [{ productId: 'water', qty }],
      customer: ANNA,
      source: 'manual',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_QTY');
      expect(result.error.message).toBe(
        'Количество товара «Вода 0,5 л» должно быть целым числом больше 0.',
      );
    }
    expect(before.operations).toEqual([]);
  });

  it('дубликат товара в чеке — DUPLICATE_ITEM', () => {
    const result = sell(stateWithStock({ water: 5 }), {
      storeId: 'store-1',
      items: [
        { productId: 'water', qty: 1 },
        { productId: 'water', qty: 2 },
      ],
      customer: ANNA,
      source: 'manual',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('DUPLICATE_ITEM');
      expect(result.error.message).toContain('Вода 0,5 л');
    }
  });

  it('недоступный товар — PRODUCT_UNAVAILABLE с пояснением этапа', () => {
    const before = stateWithStock({});
    for (const productId of ['milk', 'icecream'] as const) {
      const result = sell(before, {
        storeId: 'store-1',
        items: [{ productId, qty: 1 }],
        customer: ANNA,
        source: 'manual',
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
        expect(result.error.message).toContain('недоступен в формате «Ларёк»');
      }
    }
    expect(before.operations).toEqual([]);
  });

  it('несуществующий магазин — STORE_NOT_FOUND', () => {
    const result = sell(stateWithStock({ water: 5 }), {
      storeId: 'store-404',
      items: [{ productId: 'water', qty: 1 }],
      customer: ANNA,
      source: 'manual',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('STORE_NOT_FOUND');
    }
  });

  it('неизвестный товар — PRODUCT_UNAVAILABLE', () => {
    const result = sell(stateWithStock({ water: 5 }), {
      storeId: 'store-1',
      items: [{ productId: 'unicorn' as ProductId, qty: 1 }],
      customer: ANNA,
      source: 'manual',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PRODUCT_UNAVAILABLE');
      expect(result.error.message).toBe('Такого товара нет в каталоге.');
    }
  });

  it.each([
    ['пустое имя', { name: '', avatar: '👩' }],
    ['имя из пробелов', { name: '   ', avatar: '👩' }],
    ['пустой аватар', { name: 'Анна', avatar: '' }],
    ['аватар из пробелов', { name: 'Анна', avatar: '  ' }],
  ])('некорректный покупатель (%s) — INVALID_CUSTOMER', (_label, customer) => {
    const before = stateWithStock({ water: 5 });
    const input: SellInput = {
      storeId: 'store-1',
      items: [{ productId: 'water', qty: 1 }],
      customer,
      source: 'manual',
    };
    const result = sell(before, input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_CUSTOMER');
      expect(result.error.message).toBe('У покупателя должны быть имя и аватар.');
    }
    expect(before.operations).toEqual([]);
  });
});
