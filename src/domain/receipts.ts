import { PRODUCT_IDS } from './config';
import { makeCustomer } from './customers';
import type { Rng } from './rng';
import type { Customer, ProductId, ProductNumberMap } from './types';

/**
 * Генерация чеков покупателей из проданных за день единиц.
 *
 * Все проданные единицы (товар × количество) попадают в общий пул и
 * перемешиваются, затем пул разбивается на корзины размером 1–3 единицы.
 * Каждая корзина получает покупателя (имя + аватар) и становится чеком.
 * Одинаковые товары внутри корзины схлопываются в одну позицию с количеством.
 * Количество чеков равно числу покупателей, совершивших покупку.
 */

export interface ReceiptDraftItem {
  productId: ProductId;
  qty: number;
}

/** Черновик чека: позиции и покупатель. Ещё не операция — её создаст `sell`. */
export interface ReceiptDraft {
  items: ReceiptDraftItem[];
  customer: Customer;
}

export const MIN_BASKET_SIZE = 1;
export const MAX_BASKET_SIZE = 3;

/**
 * Строит чеки по карте проданных единиц и переданному RNG.
 * Чистая функция: состояние и RNG меняются только через вызовы `rng`.
 * Если продавать нечего — возвращает пустой список и не тратит RNG.
 */
export function buildReceipts(sold: ProductNumberMap, rng: Rng): ReceiptDraft[] {
  const pool: ProductId[] = [];
  for (const productId of PRODUCT_IDS) {
    const qty = Math.max(0, Math.trunc(sold[productId] || 0));
    for (let unit = 0; unit < qty; unit += 1) {
      pool.push(productId);
    }
  }
  if (pool.length === 0) {
    return [];
  }

  const shuffled = rng.shuffle(pool);
  const receipts: ReceiptDraft[] = [];
  let index = 0;

  while (index < shuffled.length) {
    const remaining = shuffled.length - index;
    const basketSize = Math.min(remaining, rng.nextInt(MIN_BASKET_SIZE, MAX_BASKET_SIZE));

    const counts = new Map<ProductId, number>();
    for (let offset = 0; offset < basketSize; offset += 1) {
      const productId = shuffled[index + offset] as ProductId;
      counts.set(productId, (counts.get(productId) ?? 0) + 1);
    }

    const items: ReceiptDraftItem[] = [];
    for (const [productId, qty] of counts) {
      items.push({ productId, qty });
    }

    receipts.push({ items, customer: makeCustomer(rng) });
    index += basketSize;
  }

  return receipts;
}
