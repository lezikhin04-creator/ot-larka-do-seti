import { describe, expect, it } from 'vitest';
import {
  CATEGORY_LABELS,
  FORMAT_LABELS,
  MAX_TIER_BY_FORMAT,
  PRODUCTS,
  TIER_LABELS,
  TRAFFIC_BY_FORMAT,
} from '../config';
import {
  getAllProducts,
  getAvailableProducts,
  getMargin,
  getMarginPercent,
  getProduct,
  getStockStatus,
  getTraffic,
  isProductAvailable,
  unavailableProductMessage,
} from '../products';
import type { ProductId, StoreFormat } from '../types';

const FORMATS: readonly StoreFormat[] = ['stall', 'shop', 'network'];

function product(id: ProductId) {
  const found = getProduct(id);
  if (!found) {
    throw new Error(`В каталоге нет товара ${id}`);
  }
  return found;
}

describe('getProduct / getAllProducts', () => {
  it('возвращает товар каталога по id', () => {
    expect(getProduct('water')).toBe(product('water'));
    expect(product('water').name).toBe('Вода 0,5 л');
    expect(product('water').icon).toBe('💧');
    expect(product('water').category).toBe('drinks');
  });

  it('неизвестный id не ломает выборку и возвращает undefined', () => {
    expect(getProduct('unknown' as ProductId)).toBeUndefined();
  });

  it('getAllProducts возвращает все 9 товаров каталога', () => {
    expect(getAllProducts()).toBe(PRODUCTS);
    expect(getAllProducts()).toHaveLength(9);
  });

  it('у каждого товара заполнены иконка, категория и название', () => {
    for (const item of getAllProducts()) {
      expect(item.icon.length).toBeGreaterThan(0);
      expect(item.name.length).toBeGreaterThan(0);
      expect(CATEGORY_LABELS[item.category]).toBeTruthy();
    }
  });
});

describe('getTraffic', () => {
  it('совпадает с TRAFFIC_BY_FORMAT: 1.0 / 1.8 / 2.2', () => {
    expect(getTraffic('stall')).toBe(1.0);
    expect(getTraffic('shop')).toBe(1.8);
    expect(getTraffic('network')).toBe(2.2);
    for (const format of FORMATS) {
      expect(getTraffic(format)).toBe(TRAFFIC_BY_FORMAT[format]);
    }
  });
});

describe('getAvailableProducts / isProductAvailable', () => {
  it('ларёк — 4 товара первого уровня', () => {
    expect(getAvailableProducts('stall').map((item) => item.id)).toEqual([
      'water',
      'bread',
      'chocolate',
      'chips',
    ]);
  });

  it('магазин — 7 товаров (добавляются Молоко, Кофе, Батарейки)', () => {
    expect(getAvailableProducts('shop').map((item) => item.id)).toEqual([
      'water',
      'bread',
      'chocolate',
      'chips',
      'milk',
      'coffee',
      'batteries',
    ]);
  });

  it('сеть — все 9 товаров (добавляются Мороженое и Энергетик)', () => {
    expect(getAvailableProducts('network')).toHaveLength(9);
    expect(getAvailableProducts('network').map((item) => item.id)).toEqual(
      PRODUCTS.map((item) => item.id),
    );
  });

  it('во всех форматах доступны только товары с tier ≤ MAX_TIER_BY_FORMAT', () => {
    for (const format of FORMATS) {
      const available = getAvailableProducts(format);
      expect(available.every((item) => item.tier <= MAX_TIER_BY_FORMAT[format])).toBe(true);
      for (const item of PRODUCTS) {
        expect(isProductAvailable(format, item.id)).toBe(item.tier <= MAX_TIER_BY_FORMAT[format]);
      }
    }
  });

  it('isProductAvailable: молоко недоступно в ларьке, энергетик — в магазине', () => {
    expect(isProductAvailable('stall', 'milk')).toBe(false);
    expect(isProductAvailable('shop', 'milk')).toBe(true);
    expect(isProductAvailable('shop', 'energy')).toBe(false);
    expect(isProductAvailable('network', 'energy')).toBe(true);
    expect(isProductAvailable('network', 'icecream')).toBe(true);
  });

  it('неизвестный товар считается недоступным и не попадает в выборку', () => {
    expect(isProductAvailable('network', 'unknown' as ProductId)).toBe(false);
    expect(getProduct('unknown' as ProductId)).toBeUndefined();
  });

  it('getAvailableProducts возвращает новый массив, не связанный с каталогом', () => {
    const first = getAvailableProducts('stall');
    first.pop();
    expect(getAvailableProducts('stall')).toHaveLength(4);
  });
});

describe('getMargin / getMarginPercent', () => {
  it('маржа в рублях — это цена минус закупка', () => {
    expect(getMargin(product('water'), 35)).toBe(15);
    expect(getMargin(product('water'), 20)).toBe(0);
    expect(getMargin(product('water'), 15)).toBe(-5);
  });

  it('маржа в процентах считается от цены продажи', () => {
    expect(getMarginPercent(product('water'), 50)).toBeCloseTo(60, 10);
    expect(getMarginPercent(product('water'), 35)).toBeCloseTo((15 / 35) * 100, 10);
    expect(getMarginPercent(product('water'), 20)).toBe(0);
    expect(getMarginPercent(product('bread'), 45)).toBeCloseTo((20 / 45) * 100, 10);
  });

  it('при неположительной цене процент маржи равен 0', () => {
    expect(getMarginPercent(product('water'), 0)).toBe(0);
    expect(getMarginPercent(product('water'), -10)).toBe(0);
  });
});

describe('getStockStatus', () => {
  const water = product('water'); // baseDemand 8

  it('нулевой и отрицательный остаток — out', () => {
    expect(getStockStatus(0, water, 1)).toBe('out');
    expect(getStockStatus(-3, water, 1)).toBe('out');
    expect(getStockStatus(0, water, 5)).toBe('out');
  });

  it('остаток меньше дневного ожидания — low, равный или больше — ok', () => {
    expect(getStockStatus(7, water, 1)).toBe('low');
    expect(getStockStatus(8, water, 1)).toBe('ok');
    expect(getStockStatus(100, water, 1)).toBe('ok');
  });

  it('коэффициент адаптации масштабирует ожидаемый дневной интерес', () => {
    // 8 × 2.0 = 16
    expect(getStockStatus(15, water, 2)).toBe('low');
    expect(getStockStatus(16, water, 2)).toBe('ok');
    // 8 × 0.5 = 4
    expect(getStockStatus(3, water, 0.5)).toBe('low');
    expect(getStockStatus(4, water, 0.5)).toBe('ok');
  });

  it('у разных товаров свой порог низкого остатка', () => {
    const chocolate = product('chocolate'); // baseDemand 4
    expect(getStockStatus(3, chocolate, 1)).toBe('low');
    expect(getStockStatus(4, chocolate, 1)).toBe('ok');
    const bread = product('bread'); // baseDemand 7
    expect(getStockStatus(6, bread, 1)).toBe('low');
    expect(getStockStatus(7, bread, 1)).toBe('ok');
  });

  it('по умолчанию коэффициент равен 1.0', () => {
    expect(getStockStatus(7, water)).toBe('low');
    expect(getStockStatus(8, water)).toBe('ok');
  });

  it('некорректный коэффициент трактуется как 1.0 и не прячет низкий остаток', () => {
    expect(getStockStatus(7, water, 0)).toBe('low');
    expect(getStockStatus(7, water, -2)).toBe('low');
    expect(getStockStatus(7, water, Number.NaN)).toBe('low');
    expect(getStockStatus(8, water, 0)).toBe('ok');
  });
});

describe('подписи и пояснения', () => {
  it('подписи форматов и этапов заданы для всех значений', () => {
    expect(FORMAT_LABELS).toEqual({ stall: 'Ларёк', shop: 'Магазин', network: 'Сеть' });
    expect(TIER_LABELS).toEqual({ 1: 'Ларёк', 2: 'Магазин', 3: 'Сеть' });
    for (const format of FORMATS) {
      expect(FORMAT_LABELS[format].length).toBeGreaterThan(0);
    }
  });

  it('unavailableProductMessage объясняет, на каком этапе откроется товар', () => {
    expect(unavailableProductMessage(product('icecream'), 'stall')).toBe(
      'Товар «Мороженое» недоступен в формате «Ларёк»: он откроется на этапе «Сеть».',
    );
    expect(unavailableProductMessage(product('energy'), 'shop')).toBe(
      'Товар «Энергетик» недоступен в формате «Магазин»: он откроется на этапе «Сеть».',
    );
    expect(unavailableProductMessage(product('milk'), 'stall')).toBe(
      'Товар «Молоко» недоступен в формате «Ларёк»: он откроется на этапе «Магазин».',
    );
  });
});
