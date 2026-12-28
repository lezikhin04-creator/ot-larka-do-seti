import { getStore } from './operations';
import { getProduct, isProductAvailable, unavailableProductMessage } from './products';
import { fail } from './result';
import type { GameState, ProductDef, ProductId, Result, Store } from './types';

/**
 * Общая проверка строк заказа/чека для поставки и продажи.
 * Все строки проверяются до любых изменений состояния — принцип «всё или ничего».
 */

export interface OrderItemInput {
  productId: ProductId;
  qty: number;
}

export interface ValidatedOrderLine {
  product: ProductDef;
  qty: number;
}

export interface ValidatedOrder {
  store: Store;
  lines: ValidatedOrderLine[];
}

/**
 * Проверяет магазин и строки заказа: товар существует и доступен в формате
 * магазина, не повторяется в одном заказе, количество — целое больше 0.
 */
export function validateOrderLines(
  state: GameState,
  storeId: string,
  items: readonly OrderItemInput[],
  emptyError: { code: string; message: string },
): Result<ValidatedOrder> {
  const store = getStore(state, storeId);
  if (!store) {
    return fail('STORE_NOT_FOUND', 'Магазин не найден.');
  }
  if (!Array.isArray(items) || items.length === 0) {
    return fail(emptyError.code, emptyError.message);
  }

  const lines: ValidatedOrderLine[] = [];
  const seen = new Set<ProductId>();

  for (const item of items) {
    const productId = item.productId;
    const product = getProduct(productId);
    if (!product) {
      return fail('PRODUCT_UNAVAILABLE', 'Такого товара нет в каталоге.');
    }
    if (!isProductAvailable(store.format, productId)) {
      return fail('PRODUCT_UNAVAILABLE', unavailableProductMessage(product, store.format), {
        productId,
        requiredTier: product.tier,
      });
    }
    if (seen.has(productId)) {
      return fail('DUPLICATE_ITEM', `Товар «${product.name}» указан в заказе несколько раз.`, {
        productId,
      });
    }
    if (typeof item.qty !== 'number' || !Number.isSafeInteger(item.qty) || item.qty <= 0) {
      return fail(
        'INVALID_QTY',
        `Количество товара «${product.name}» должно быть целым числом больше 0.`,
        { productId },
      );
    }
    seen.add(productId);
    lines.push({ product, qty: item.qty });
  }

  return { ok: true, value: { store, lines } };
}
