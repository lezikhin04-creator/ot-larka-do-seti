import { ID_PREFIXES } from './config';
import { generateId } from './ids';
import type { GameState, Operation, ProductId, ProductNumberMap, Store } from './types';

/**
 * Единая точка применения операции к состоянию игры.
 *
 * Все доменные действия (поставка, продажа, вывод, развитие) сначала собирают
 * полную запись операции со снимками «до → после», а затем применяют её здесь.
 * `applyOperation` — чистая функция: входное состояние и операция не мутируются,
 * возвращается новое состояние. Перед применением проверяются инварианты
 * (касса, остатки, суммы); их нарушение — ошибка программиста, поэтому функция
 * бросает Error, а не возвращает Result.
 */

/** Находит магазин по id (или undefined). */
export function getStore(state: GameState, storeId: string): Store | undefined {
  return state.stores.find((store) => store.id === storeId);
}

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`applyOperation: ${message}`);
  }
}

function assertInteger(value: number, label: string, min?: number): void {
  invariant(
    typeof value === 'number' && Number.isInteger(value),
    `${label} должен быть целым числом`,
  );
  if (min !== undefined) {
    invariant(value >= min, `${label} не может быть меньше ${min}`);
  }
}

function assertStoreExists(state: GameState, storeId: string): void {
  invariant(
    state.stores.some((store) => store.id === storeId),
    `магазин «${storeId}» не найден`,
  );
}

/**
 * Проверяет инварианты операции относительно текущего состояния:
 * целые суммы, связность кассы (`cashAfter = cashBefore + cashDelta`),
 * совпадение снимков остатков с текущими остатками и арифметику по позициям.
 */
export function assertOperationInvariants(state: GameState, op: Operation): void {
  assertInteger(op.seq, 'seq', 1);
  invariant(
    op.id === generateId(ID_PREFIXES.operation, op.seq),
    'id операции не совпадает с её порядковым номером',
  );
  assertInteger(op.day, 'day', 1);
  assertInteger(op.amount, 'amount', 1);
  assertInteger(op.cashBefore, 'cashBefore', 0);
  assertInteger(op.cashDelta, 'cashDelta');
  assertInteger(op.cashAfter, 'cashAfter', 0);
  invariant(
    op.cashBefore === state.cash,
    `cashBefore (${op.cashBefore}) не совпадает с кассой состояния (${state.cash})`,
  );
  invariant(op.cashAfter === op.cashBefore + op.cashDelta, 'cashAfter ≠ cashBefore + cashDelta');

  switch (op.type) {
    case 'PURCHASE': {
      assertStoreExists(state, op.storeId);
      const store = getStore(state, op.storeId);
      invariant(store !== undefined, `магазин «${op.storeId}» не найден`);
      invariant(op.items.length > 0, 'закупка без позиций');
      const seen = new Set<ProductId>();
      let total = 0;
      for (const item of op.items) {
        invariant(!seen.has(item.productId), `товар «${item.productId}» повторяется в закупке`);
        seen.add(item.productId);
        assertInteger(item.qty, 'qty', 1);
        assertInteger(item.unitCost, 'unitCost', 1);
        assertInteger(item.stockBefore, 'stockBefore', 0);
        assertInteger(item.stockAfter, 'stockAfter', 0);
        invariant(
          item.stockBefore === store.stock[item.productId],
          `stockBefore товара «${item.productId}» не совпадает с остатком магазина`,
        );
        invariant(
          item.stockAfter === item.stockBefore + item.qty,
          `stockAfter товара «${item.productId}» должен быть равен stockBefore + qty`,
        );
        total += item.qty * item.unitCost;
      }
      invariant(total === op.amount, 'сумма закупки не равна сумме по позициям');
      invariant(op.cashDelta === -op.amount, 'закупка должна уменьшать кассу на сумму закупки');
      break;
    }
    case 'SALE': {
      assertStoreExists(state, op.storeId);
      const store = getStore(state, op.storeId);
      invariant(store !== undefined, `магазин «${op.storeId}» не найден`);
      invariant(op.items.length > 0, 'продажа без позиций');
      const seen = new Set<ProductId>();
      let total = 0;
      for (const item of op.items) {
        invariant(!seen.has(item.productId), `товар «${item.productId}» повторяется в чеке`);
        seen.add(item.productId);
        assertInteger(item.qty, 'qty', 1);
        assertInteger(item.unitPrice, 'unitPrice', 1);
        assertInteger(item.stockBefore, 'stockBefore', 0);
        assertInteger(item.stockAfter, 'stockAfter', 0);
        invariant(
          item.stockBefore === store.stock[item.productId],
          `stockBefore товара «${item.productId}» не совпадает с остатком магазина`,
        );
        invariant(
          item.qty <= item.stockBefore,
          `нельзя продать ${item.qty} шт товара «${item.productId}»: в наличии ${item.stockBefore}`,
        );
        invariant(
          item.stockAfter === item.stockBefore - item.qty,
          `stockAfter товара «${item.productId}» должен быть равен stockBefore − qty`,
        );
        total += item.qty * item.unitPrice;
      }
      invariant(total === op.amount, 'сумма продажи не равна сумме по позициям');
      invariant(op.cashDelta === op.amount, 'продажа должна увеличивать кассу на сумму чека');
      break;
    }
    case 'WITHDRAWAL': {
      invariant(op.storeId === null, 'вывод владельцу не привязан к магазину');
      invariant(op.items.length === 0, 'у вывода владельцу не должно быть позиций');
      invariant(op.cashDelta === -op.amount, 'вывод должен уменьшать кассу на сумму вывода');
      invariant(op.ownerDelta === op.amount, 'ownerDelta должен совпадать с суммой вывода');
      break;
    }
    case 'EXPANSION': {
      assertStoreExists(state, op.storeId);
      invariant(op.items.length === 0, 'у инвестиции в развитие не должно быть позиций');
      invariant(op.cashDelta === -op.amount, 'инвестиция должна уменьшать кассу на свою стоимость');
      break;
    }
  }
}

/**
 * Применяет операцию к состоянию: обновляет кассу, остатки магазина (для
 * поставки и продажи), счётчик вывода владельцу, журнал операций и счётчик id.
 */
export function applyOperation(state: GameState, op: Operation): GameState {
  assertOperationInvariants(state, op);

  let stores = state.stores;
  let ownerWithdrawn = state.ownerWithdrawn;

  if (op.type === 'PURCHASE' || op.type === 'SALE') {
    const current = getStore(state, op.storeId);
    if (current) {
      const stock: ProductNumberMap = { ...current.stock };
      for (const item of op.items) {
        stock[item.productId] = item.stockAfter;
      }
      stores = state.stores.map((store) => (store.id === current.id ? { ...store, stock } : store));
    }
  } else if (op.type === 'WITHDRAWAL') {
    ownerWithdrawn += op.ownerDelta;
  }

  return {
    ...state,
    cash: op.cashAfter,
    stores,
    ownerWithdrawn,
    operations: [...state.operations, op],
    nextIds: {
      ...state.nextIds,
      operation: Math.max(state.nextIds.operation, op.seq + 1),
    },
  };
}
