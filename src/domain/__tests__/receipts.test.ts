import { describe, expect, it } from 'vitest';
import { PRODUCT_IDS } from '../config';
import { CUSTOMER_AVATARS, CUSTOMER_NAMES } from '../customers';
import { buildReceipts, MAX_BASKET_SIZE, MIN_BASKET_SIZE, type ReceiptDraft } from '../receipts';
import { createRng } from '../rng';
import type { ProductId, ProductNumberMap } from '../types';
import { productMap } from './fixtures';

function soldMap(partial: Partial<ProductNumberMap>): ProductNumberMap {
  return { ...productMap(0), ...partial };
}

function countByProduct(receipts: readonly ReceiptDraft[]): ProductNumberMap {
  const counts = productMap(0);
  for (const receipt of receipts) {
    for (const item of receipt.items) {
      counts[item.productId] += item.qty;
    }
  }
  return counts;
}

function receiptSize(receipt: ReceiptDraft): number {
  return receipt.items.reduce((sum, item) => sum + item.qty, 0);
}

describe('buildReceipts', () => {
  it('пустые продажи: чеков нет, RNG не тратится', () => {
    const rng = createRng(42);
    const before = rng.getState();

    expect(buildReceipts(productMap(0), rng)).toEqual([]);
    expect(rng.getState()).toBe(before);
  });

  it('сохраняет общее количество единиц по каждому товару', () => {
    const sold = soldMap({ water: 5, bread: 3, chips: 1 });
    const receipts = buildReceipts(sold, createRng(42));

    expect(countByProduct(receipts)).toEqual(sold);
    expect(receipts.reduce((sum, receipt) => sum + receiptSize(receipt), 0)).toBe(9);
  });

  it('каждый чек содержит от 1 до 3 единиц, а позиции внутри чека уникальны', () => {
    const sold = soldMap({ water: 7, bread: 6, chocolate: 5, chips: 4 });
    const receipts = buildReceipts(sold, createRng(7));

    expect(receipts.length).toBeGreaterThanOrEqual(Math.ceil(22 / MAX_BASKET_SIZE));
    expect(receipts.length).toBeLessThanOrEqual(22 / MIN_BASKET_SIZE);

    for (const receipt of receipts) {
      const size = receiptSize(receipt);
      expect(size).toBeGreaterThanOrEqual(MIN_BASKET_SIZE);
      expect(size).toBeLessThanOrEqual(MAX_BASKET_SIZE);
      expect(receipt.items.length).toBeGreaterThan(0);
      const ids = receipt.items.map((item) => item.productId);
      expect(new Set(ids).size).toBe(ids.length);
      for (const item of receipt.items) {
        expect(Number.isInteger(item.qty)).toBe(true);
        expect(item.qty).toBeGreaterThan(0);
        expect(item.qty).toBeLessThanOrEqual(MAX_BASKET_SIZE);
      }
    }
  });

  it('каждому чеку назначается покупатель из списков', () => {
    const receipts = buildReceipts(soldMap({ water: 12 }), createRng(3));
    for (const receipt of receipts) {
      expect(CUSTOMER_NAMES).toContain(receipt.customer.name);
      expect(CUSTOMER_AVATARS).toContain(receipt.customer.avatar);
    }
  });

  it('одинаковый RNG даёт одинаковые чеки, разный — разные', () => {
    const sold = soldMap({ water: 6, bread: 4, chocolate: 3 });

    const first = buildReceipts(sold, createRng(42));
    const second = buildReceipts(sold, createRng(42));
    const different = buildReceipts(sold, createRng(43));

    expect(first).toEqual(second);
    expect(first).not.toEqual(different);
  });

  it('тратит RNG детерминированно: состояние совпадает с ручным перемешиванием и покупателями', () => {
    const sold = soldMap({ water: 3, bread: 2 });
    const rng = createRng(2026);
    buildReceipts(sold, rng);

    // Тот же алгоритм, но на отдельном экземпляре RNG: перемешивание пула,
    // затем на каждую корзину — размер (1–3) и покупатель (2 вызова pick).
    const reference = createRng(2026);
    const pool: ProductId[] = ['water', 'water', 'water', 'bread', 'bread'];
    const shuffled = reference.shuffle(pool);
    let index = 0;
    while (index < shuffled.length) {
      const size = Math.min(shuffled.length - index, reference.nextInt(1, 3));
      reference.pick(CUSTOMER_NAMES);
      reference.pick(CUSTOMER_AVATARS);
      index += size;
    }

    expect(rng.getState()).toBe(reference.getState());
  });

  it('один товар: все чеки состоят только из него, количество сходится', () => {
    const receipts = buildReceipts(soldMap({ chocolate: 10 }), createRng(9));

    expect(receipts.length).toBeGreaterThanOrEqual(4);
    expect(receipts.length).toBeLessThanOrEqual(10);
    for (const receipt of receipts) {
      expect(receipt.items).toHaveLength(1);
      expect(receipt.items[0]?.productId).toBe('chocolate');
      expect(receipt.items[0]?.qty).toBe(receiptSize(receipt));
    }
    expect(countByProduct(receipts).chocolate).toBe(10);
  });

  it('встречаются чеки с несколькими разными товарами', () => {
    const sold = soldMap({ water: 10, bread: 10, chips: 10 });
    let foundMultiProduct = false;
    for (let seed = 1; seed <= 20 && !foundMultiProduct; seed += 1) {
      const receipts = buildReceipts(sold, createRng(seed));
      foundMultiProduct = receipts.some((receipt) => receipt.items.length >= 2);
    }
    expect(foundMultiProduct).toBe(true);
  });

  it('отрицательные и дробные количества в карте продаж не ломают генерацию', () => {
    const sold = { ...productMap(0), water: -5, bread: 2.9 };
    const receipts = buildReceipts(sold, createRng(1));

    expect(countByProduct(receipts)).toEqual(soldMap({ bread: 2 }));
  });

  it('возвращает новый массив и не меняет карту продаж', () => {
    const sold = soldMap({ water: 4 });
    const snapshot = { ...sold };
    const first = buildReceipts(sold, createRng(5));
    const second = buildReceipts(sold, createRng(5));

    expect(first).not.toBe(second);
    expect(sold).toEqual(snapshot);
    expect(PRODUCT_IDS.length).toBe(9);
  });
});
