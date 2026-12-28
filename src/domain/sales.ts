import { ID_PREFIXES } from './config';
import { makeCustomer } from './customers';
import { generateId } from './ids';
import { applyOperation } from './operations';
import { validateOrderLines, type OrderItemInput } from './order';
import { fail, ok } from './result';
import { rngFromState } from './rng';
import type { Customer, GameState, Result, SaleItem, SaleOperation, SaleSource } from './types';

/**
 * Продажа товара покупателю (вручную или в ходе симуляции дня).
 *
 * Оверселл запрещён: если хотя бы одной позиции не хватает на складе, чек
 * отклоняется целиком, состояние не меняется, операция в журнал не пишется.
 * Цена берётся из магазина на момент продажи и фиксируется в строке чека.
 */

export interface SellInput {
  storeId: string;
  items: readonly OrderItemInput[];
  /** Если не передан — покупатель генерируется через RNG состояния. */
  customer?: Customer;
  source: SaleSource;
}

export interface SaleSuccess {
  state: GameState;
  operation: SaleOperation;
}

interface StockDeficit {
  productId: string;
  name: string;
  available: number;
  requested: number;
}

function isValidCustomer(customer: Customer): boolean {
  return (
    typeof customer === 'object' &&
    customer !== null &&
    typeof customer.name === 'string' &&
    customer.name.trim().length > 0 &&
    typeof customer.avatar === 'string' &&
    customer.avatar.trim().length > 0
  );
}

function describeDeficit(deficit: StockDeficit): string {
  return `${deficit.name} — в наличии ${deficit.available} шт, запрошено ${deficit.requested} шт`;
}

/**
 * Продаёт товары из магазина.
 *
 * Успех: одна операция `SALE` (касса +amount, остатки −qty по каждой позиции).
 * Ошибки: `STORE_NOT_FOUND`, `EMPTY_SALE`, `PRODUCT_UNAVAILABLE`,
 * `DUPLICATE_ITEM`, `INVALID_QTY`, `INVALID_CUSTOMER`, `INSUFFICIENT_STOCK`.
 */
export function sell(state: GameState, input: SellInput): Result<SaleSuccess> {
  const validated = validateOrderLines(state, input.storeId, input.items, {
    code: 'EMPTY_SALE',
    message: 'Чек пуст: добавьте хотя бы один товар.',
  });
  if (!validated.ok) {
    return validated;
  }
  const { store, lines } = validated.value;

  if (input.customer !== undefined && !isValidCustomer(input.customer)) {
    return fail('INVALID_CUSTOMER', 'У покупателя должны быть имя и аватар.');
  }

  // Сначала проверяем все позиции и собираем список дефицитов.
  const deficits: StockDeficit[] = [];
  for (const line of lines) {
    const available = store.stock[line.product.id];
    if (line.qty > available) {
      deficits.push({
        productId: line.product.id,
        name: line.product.name,
        available,
        requested: line.qty,
      });
    }
  }

  if (deficits.length > 0) {
    const first = deficits[0] as StockDeficit;
    return fail(
      'INSUFFICIENT_STOCK',
      `Недостаточно товара: ${deficits.map(describeDeficit).join('; ')}.`,
      {
        productId: first.productId,
        available: first.available,
        requested: first.requested,
        deficits: deficits.map((deficit) => deficit.name).join(', '),
      },
    );
  }

  // Покупатель: переданный или сгенерированный. RNG тратится только после
  // успешной валидации, чтобы отказ не сдвигал случайную последовательность.
  let customer = input.customer;
  let rngState = state.rngState;
  if (customer === undefined) {
    const rng = rngFromState(state.rngState);
    customer = makeCustomer(rng);
    rngState = rng.getState();
  }

  const seq = state.nextIds.operation;
  const items: SaleItem[] = lines.map((line) => {
    const stockBefore = store.stock[line.product.id];
    return {
      productId: line.product.id,
      qty: line.qty,
      unitPrice: store.prices[line.product.id],
      stockBefore,
      stockAfter: stockBefore - line.qty,
    };
  });
  const amount = items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0);

  const operation: SaleOperation = {
    id: generateId(ID_PREFIXES.operation, seq),
    seq,
    day: state.day,
    type: 'SALE',
    storeId: store.id,
    source: input.source,
    items,
    amount,
    cashDelta: amount,
    cashBefore: state.cash,
    cashAfter: state.cash + amount,
    customer,
  };

  const baseState = rngState === state.rngState ? state : { ...state, rngState };
  return ok({ state: applyOperation(baseState, operation), operation });
}
