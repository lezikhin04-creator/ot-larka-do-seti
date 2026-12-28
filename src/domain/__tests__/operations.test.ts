import { describe, expect, it } from 'vitest';
import { applyOperation, assertOperationInvariants, getStore } from '../operations';
import type {
  ExpansionOperation,
  GameState,
  ProductNumberMap,
  PurchaseOperation,
  SaleOperation,
  WithdrawalOperation,
} from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

function stateWithStock(stock: Partial<ProductNumberMap>, cash = 8000): GameState {
  const store = createTestStore({ stock: { ...productMap(0), ...stock } });
  return createTestState({ cash, stores: [store], activeStoreId: store.id });
}

function purchaseOp(overrides: Partial<PurchaseOperation> = {}): PurchaseOperation {
  return {
    id: 'op-000001',
    seq: 1,
    day: 1,
    type: 'PURCHASE',
    storeId: 'store-1',
    source: 'manual',
    items: [{ productId: 'water', qty: 5, unitCost: 20, stockBefore: 0, stockAfter: 5 }],
    amount: 100,
    cashDelta: -100,
    cashBefore: 8000,
    cashAfter: 7900,
    supplier: 'Поставщик',
    ...overrides,
  };
}

function saleOp(overrides: Partial<SaleOperation> = {}): SaleOperation {
  return {
    id: 'op-000001',
    seq: 1,
    day: 1,
    type: 'SALE',
    storeId: 'store-1',
    source: 'manual',
    items: [{ productId: 'water', qty: 2, unitPrice: 35, stockBefore: 5, stockAfter: 3 }],
    amount: 70,
    cashDelta: 70,
    cashBefore: 8000,
    cashAfter: 8070,
    customer: { name: 'Анна', avatar: '👩' },
    ...overrides,
  };
}

function withdrawalOp(overrides: Partial<WithdrawalOperation> = {}): WithdrawalOperation {
  return {
    id: 'op-000001',
    seq: 1,
    day: 1,
    type: 'WITHDRAWAL',
    storeId: null,
    source: 'manual',
    items: [],
    amount: 500,
    cashDelta: -500,
    cashBefore: 8000,
    cashAfter: 7500,
    ownerDelta: 500,
    ...overrides,
  };
}

function expansionOp(overrides: Partial<ExpansionOperation> = {}): ExpansionOperation {
  return {
    id: 'op-000001',
    seq: 1,
    day: 1,
    type: 'EXPANSION',
    storeId: 'store-1',
    source: 'manual',
    items: [],
    meta: { kind: 'upgrade_shop', title: 'Модернизировать до магазина' },
    amount: 8000,
    cashDelta: -8000,
    cashBefore: 8000,
    cashAfter: 0,
    ...overrides,
  };
}

describe('applyOperation: применение операций', () => {
  it('PURCHASE: касса уменьшается, остаток растёт, операция попадает в журнал', () => {
    const before = stateWithStock({});
    const op = purchaseOp();

    const after = applyOperation(before, op);

    expect(after.cash).toBe(7900);
    expect(getStore(after, 'store-1')?.stock.water).toBe(5);
    expect(getStore(after, 'store-1')?.stock.bread).toBe(0);
    expect(after.operations).toEqual([op]);
    expect(after.nextIds.operation).toBe(2);
    expect(after.ownerWithdrawn).toBe(0);

    // Исходное состояние не мутировано.
    expect(before.cash).toBe(8000);
    expect(getStore(before, 'store-1')?.stock.water).toBe(0);
    expect(before.operations).toEqual([]);
    expect(before.nextIds.operation).toBe(1);
  });

  it('SALE: касса растёт, остаток уменьшается', () => {
    const before = stateWithStock({ water: 5 });
    const op = saleOp();

    const after = applyOperation(before, op);

    expect(after.cash).toBe(8070);
    expect(getStore(after, 'store-1')?.stock.water).toBe(3);
    expect(after.operations).toEqual([op]);
    expect(before.cash).toBe(8000);
    expect(getStore(before, 'store-1')?.stock.water).toBe(5);
  });

  it('WITHDRAWAL: касса уменьшается, ownerWithdrawn растёт, остатки не меняются', () => {
    const before = stateWithStock({ water: 5 });
    const after = applyOperation(before, withdrawalOp());

    expect(after.cash).toBe(7500);
    expect(after.ownerWithdrawn).toBe(500);
    expect(getStore(after, 'store-1')).toBe(getStore(before, 'store-1'));
    expect(after.nextIds.operation).toBe(2);
    expect(before.ownerWithdrawn).toBe(0);
  });

  it('EXPANSION: касса уменьшается на стоимость, остатки и владелец не меняются', () => {
    const before = stateWithStock({ water: 5 });
    const after = applyOperation(before, expansionOp());

    expect(after.cash).toBe(0);
    expect(after.ownerWithdrawn).toBe(0);
    expect(getStore(after, 'store-1')).toBe(getStore(before, 'store-1'));
    expect(after.operations).toHaveLength(1);
  });

  it('не трогает остатки других магазинов и сохраняет их объекты', () => {
    const first = createTestStore({ id: 'store-1', stock: productMap(0) });
    const second = createTestStore({ id: 'store-2', name: 'Второй', stock: productMap(3) });
    const before = createTestState({ stores: [first, second], activeStoreId: first.id });

    const after = applyOperation(before, purchaseOp());

    expect(getStore(after, 'store-1')?.stock.water).toBe(5);
    expect(getStore(after, 'store-2')).toBe(second);
    expect(getStore(after, 'store-2')?.stock.water).toBe(3);
  });

  it('обновляет nextIds.operation по номеру операции и не уменьшает счётчик', () => {
    const before = stateWithStock({ water: 5 });
    const second = saleOp({ id: 'op-000002', seq: 2 });
    const after = applyOperation(before, second);
    expect(after.nextIds.operation).toBe(3);

    const earlier = purchaseOp({ id: 'op-000001', seq: 1 });
    const afterEarlier = applyOperation(
      { ...stateWithStock({}), nextIds: { ...before.nextIds, operation: 10 } },
      earlier,
    );
    expect(afterEarlier.nextIds.operation).toBe(10);
  });
});

describe('assertOperationInvariants: защита от повреждённых операций', () => {
  const cases: Array<
    [
      string,
      GameState,
      PurchaseOperation | SaleOperation | WithdrawalOperation | ExpansionOperation,
    ]
  > = [];

  cases.push(
    ['cashBefore не совпадает с кассой', stateWithStock({}), purchaseOp({ cashBefore: 7999 })],
    ['cashAfter ≠ cashBefore + cashDelta', stateWithStock({}), purchaseOp({ cashAfter: 7899 })],
    ['id не совпадает с seq', stateWithStock({}), purchaseOp({ id: 'op-000002' })],
    ['seq меньше 1', stateWithStock({}), purchaseOp({ id: 'op-000000', seq: 0 })],
    ['stockBefore не совпадает с остатком', stateWithStock({ water: 1 }), purchaseOp()],
    [
      'stockAfter ≠ stockBefore + qty',
      stateWithStock({}),
      purchaseOp({
        items: [{ productId: 'water', qty: 5, unitCost: 20, stockBefore: 0, stockAfter: 4 }],
      }),
    ],
    [
      'сумма закупки не равна позициям',
      stateWithStock({}),
      purchaseOp({ amount: 101, cashDelta: -101, cashAfter: 7899 }),
    ],
    [
      'закупка увеличивает кассу',
      stateWithStock({}),
      purchaseOp({ cashDelta: 100, cashAfter: 8100 }),
    ],
    ['магазин не найден', stateWithStock({}), purchaseOp({ storeId: 'store-404' })],
    [
      'дубликат товара в закупке',
      stateWithStock({}),
      purchaseOp({
        items: [
          { productId: 'water', qty: 1, unitCost: 20, stockBefore: 0, stockAfter: 1 },
          { productId: 'water', qty: 1, unitCost: 20, stockBefore: 0, stockAfter: 1 },
        ],
        amount: 40,
        cashDelta: -40,
        cashAfter: 7960,
      }),
    ],
    [
      'дробное количество',
      stateWithStock({}),
      purchaseOp({
        items: [{ productId: 'water', qty: 1.5, unitCost: 20, stockBefore: 0, stockAfter: 1.5 }],
        amount: 30,
        cashDelta: -30,
        cashAfter: 7970,
      }),
    ],
    ['закупка без позиций', stateWithStock({}), purchaseOp({ items: [], amount: 100 })],
    [
      'продажа больше остатка',
      stateWithStock({ water: 5 }),
      saleOp({
        items: [{ productId: 'water', qty: 6, unitPrice: 35, stockBefore: 5, stockAfter: -1 }],
        amount: 210,
        cashDelta: 210,
        cashAfter: 8210,
      }),
    ],
    [
      'stockAfter продажи не равен stockBefore − qty',
      stateWithStock({ water: 5 }),
      saleOp({
        items: [{ productId: 'water', qty: 2, unitPrice: 35, stockBefore: 5, stockAfter: 4 }],
      }),
    ],
    ['stockBefore продажи не совпадает с остатком', stateWithStock({ water: 1 }), saleOp()],
    [
      'сумма продажи не равна позициям',
      stateWithStock({ water: 5 }),
      saleOp({ amount: 71, cashDelta: 71, cashAfter: 8071 }),
    ],
    [
      'продажа уменьшает кассу',
      stateWithStock({ water: 5 }),
      saleOp({ cashDelta: -70, cashAfter: 7930 }),
    ],
    [
      'вывод привязан к магазину',
      stateWithStock({}),
      withdrawalOp({ storeId: 'store-1' as never }),
    ],
    [
      'у вывода есть позиции',
      stateWithStock({}),
      withdrawalOp({ items: [{ productId: 'water', qty: 1 }] as never }),
    ],
    [
      'ownerDelta не совпадает с суммой вывода',
      stateWithStock({}),
      withdrawalOp({ ownerDelta: 400 }),
    ],
    [
      'вывод больше кассы (отрицательная касса)',
      stateWithStock({}, 100),
      withdrawalOp({
        amount: 500,
        cashDelta: -500,
        cashBefore: 100,
        cashAfter: -400,
        ownerDelta: 500,
      }),
    ],
    [
      'инвестиция с позициями',
      stateWithStock({}),
      expansionOp({ items: [{ productId: 'water', qty: 1 }] as never }),
    ],
    [
      'инвестиция увеличивает кассу',
      stateWithStock({}),
      expansionOp({ cashDelta: 8000, cashAfter: 16000 }),
    ],
    ['дробная касса', stateWithStock({}), purchaseOp({ cashBefore: 8000.5, cashAfter: 7900.5 })],
  );

  it.each(cases)('%s — бросает ошибку и не применяется', (_label, state, op) => {
    expect(() => applyOperation(state, op)).toThrow(/applyOperation/);
    expect(() => assertOperationInvariants(state, op)).toThrow();
  });

  it('корректные операции всех типов проходят проверку без ошибок', () => {
    expect(() => assertOperationInvariants(stateWithStock({}), purchaseOp())).not.toThrow();
    expect(() => assertOperationInvariants(stateWithStock({ water: 5 }), saleOp())).not.toThrow();
    expect(() => assertOperationInvariants(stateWithStock({}), withdrawalOp())).not.toThrow();
    expect(() => assertOperationInvariants(stateWithStock({}), expansionOp())).not.toThrow();
  });

  it('getStore возвращает магазин по id или undefined', () => {
    const state = createTestState();
    expect(getStore(state, 'store-1')).toBe(state.stores[0]);
    expect(getStore(state, 'nope')).toBeUndefined();
  });
});
