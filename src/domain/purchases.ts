import { ID_PREFIXES, PRODUCT_CATALOG, SUPPLIER_NAME } from './config';
import { generateId } from './ids';
import { formatRub } from './money';
import { applyOperation } from './operations';
import { validateOrderLines, type OrderItemInput } from './order';
import { fail, ok } from './result';
import type {
  GameState,
  ProductId,
  PurchaseItem,
  PurchaseOperation,
  PurchaseSource,
  Result,
} from './types';

/**
 * Поставка товара у поставщика.
 *
 * Правило «всё или ничего»: если на весь заказ не хватает денег, не меняется
 * ничего — ни касса, ни остатки, ни журнал операций. Игроку возвращается
 * объяснение с точной суммой нехватки.
 */

export interface PurchaseInput {
  storeId: string;
  items: readonly OrderItemInput[];
  source: PurchaseSource;
  /** Обязателен для автоматических закупок (`source: 'auto'`). */
  ruleId?: string;
}

export interface PurchaseSuccess {
  state: GameState;
  operation: PurchaseOperation;
}

/** Строка предпросмотра закупки: сколько стоит позиция и сколько её можно взять. */
export interface PurchasePreviewRow {
  productId: ProductId;
  name: string;
  icon: string;
  /** Запрошенное количество (целое ≥ 0). */
  qty: number;
  unitCost: number;
  /** Стоимость запрошенного количества: qty × unitCost. */
  amount: number;
  /**
   * Сколько единиц этой позиции можно купить на кассу с учётом того, что
   * предыдущие строки предпросмотра уже «заняли» часть денег (см. previewPurchase).
   */
  affordableQty: number;
  affordableAmount: number;
}

export interface PurchasePreview {
  storeId: string;
  rows: PurchasePreviewRow[];
  /** Всего единиц в заказе. */
  totalQty: number;
  /** Стоимость всего заказа. */
  total: number;
  /** Касса бизнеса на момент расчёта. */
  cash: number;
  canAfford: boolean;
  /** Сколько денег не хватает: max(0, total − cash). */
  shortfall: number;
  /** Стоимость заказа после урезания позиций до affordableQty (≤ cash). */
  affordableTotal: number;
}

function toNonNegativeInt(value: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

/**
 * Расчёт закупки для подсказок интерфейса. В отличие от `purchase`, предпросмотр
 * никогда не отклоняет заказ: некорректное количество считается нулевым, а
 * недоступные товары просто не попадают в строки (их отклонит `purchase`).
 *
 * `affordableQty` распределяется последовательно: сначала закрывается первая
 * позиция (в пределах кассы), на следующую идут оставшиеся деньги и т. д.
 * Поэтому стоимость всех урезанных позиций (`affordableTotal`) никогда
 * не превышает кассу — это удобно для кнопки «Уменьшить до доступного».
 */
export function previewPurchase(
  state: GameState,
  storeId: string,
  items: readonly OrderItemInput[],
): PurchasePreview {
  const cash = Math.max(0, Math.trunc(state.cash));
  const sourceItems: readonly OrderItemInput[] = Array.isArray(items) ? items : [];
  const rows: PurchasePreviewRow[] = [];
  let remainingCash = cash;
  let total = 0;
  let totalQty = 0;
  let affordableTotal = 0;

  for (const item of sourceItems) {
    const product = PRODUCT_CATALOG[item.productId];
    if (!product) {
      continue;
    }
    const qty = toNonNegativeInt(item.qty);
    const unitCost = product.cost;
    const amount = qty * unitCost;
    const affordableQty = unitCost > 0 ? Math.min(qty, Math.floor(remainingCash / unitCost)) : qty;
    const affordableAmount = affordableQty * unitCost;
    remainingCash -= affordableAmount;
    total += amount;
    totalQty += qty;
    affordableTotal += affordableAmount;
    rows.push({
      productId: product.id,
      name: product.name,
      icon: product.icon,
      qty,
      unitCost,
      amount,
      affordableQty,
      affordableAmount,
    });
  }

  return {
    storeId,
    rows,
    totalQty,
    total,
    cash,
    canAfford: total <= cash,
    shortfall: Math.max(0, total - cash),
    affordableTotal,
  };
}

/**
 * Оформляет поставку в магазин.
 *
 * Успех: одна операция `PURCHASE` (касса −amount, остатки +qty по каждой
 * позиции). Ошибки: `STORE_NOT_FOUND`, `EMPTY_ORDER`, `PRODUCT_UNAVAILABLE`,
 * `DUPLICATE_ITEM`, `INVALID_QTY`, `INSUFFICIENT_FUNDS`, `INVALID_INPUT`.
 */
export function purchase(state: GameState, input: PurchaseInput): Result<PurchaseSuccess> {
  const validated = validateOrderLines(state, input.storeId, input.items, {
    code: 'EMPTY_ORDER',
    message: 'Заказ пуст: добавьте хотя бы один товар.',
  });
  if (!validated.ok) {
    return validated;
  }
  const { store, lines } = validated.value;

  if (input.source === 'auto' && !input.ruleId) {
    return fail('INVALID_INPUT', 'Автоматическая закупка должна ссылаться на правило.', {
      source: input.source,
    });
  }

  let total = 0;
  for (const line of lines) {
    total += line.qty * line.product.cost;
  }

  if (total > state.cash) {
    const shortfall = total - state.cash;
    return fail(
      'INSUFFICIENT_FUNDS',
      `Не хватает ${formatRub(shortfall)}: заказ стоит ${formatRub(total)}, в кассе ${formatRub(state.cash)}. Уменьшите количество или выберите товар дешевле.`,
      { required: total, available: state.cash, shortfall },
    );
  }

  const seq = state.nextIds.operation;
  const items: PurchaseItem[] = lines.map((line) => {
    const stockBefore = store.stock[line.product.id];
    return {
      productId: line.product.id,
      qty: line.qty,
      unitCost: line.product.cost,
      stockBefore,
      stockAfter: stockBefore + line.qty,
    };
  });

  const operation: PurchaseOperation = {
    id: generateId(ID_PREFIXES.operation, seq),
    seq,
    day: state.day,
    type: 'PURCHASE',
    storeId: store.id,
    source: input.source,
    items,
    amount: total,
    cashDelta: -total,
    cashBefore: state.cash,
    cashAfter: state.cash - total,
    supplier: SUPPLIER_NAME,
    ...(input.source === 'auto' && input.ruleId ? { ruleId: input.ruleId } : {}),
  };

  return ok({ state: applyOperation(state, operation), operation });
}
