import { describe, expect, it } from 'vitest';
import { PRICE_FACTOR_MAX, PRICE_FACTOR_MIN, PRODUCT_CATALOG } from '../config';
import { getBaseInterest, getDemandNoise, getPriceFactor, sampleInterest } from '../demand';
import { createRng, rngFromState, stochasticRound } from '../rng';
import type { ProductDef } from '../types';
import { basePrices, createTestState, createTestStore } from './fixtures';

function product(id: keyof typeof PRODUCT_CATALOG): ProductDef {
  return PRODUCT_CATALOG[id];
}

describe('getPriceFactor', () => {
  it('при базовой цене равен 1.0 для любого товара', () => {
    for (const def of Object.values(PRODUCT_CATALOG)) {
      expect(getPriceFactor(def, def.basePrice)).toBeCloseTo(1, 12);
    }
  });

  it('считается по формуле (price / basePrice)^(−elasticity) в пределах границ', () => {
    const water = product('water'); // basePrice 35, elasticity 1.2
    expect(getPriceFactor(water, 40)).toBeCloseTo((40 / 35) ** -1.2, 10);
    expect(getPriceFactor(water, 30)).toBeCloseTo((30 / 35) ** -1.2, 10);

    const chocolate = product('chocolate'); // elasticity 1.4
    expect(getPriceFactor(chocolate, 87.5)).toBeCloseTo(1.25 ** -1.4, 10);

    const bread = product('bread'); // elasticity 1.0
    expect(getPriceFactor(bread, 90)).toBeCloseTo(0.5, 12);
    expect(getPriceFactor(bread, 36)).toBeCloseTo(1.25, 12);
  });

  it('эластичность усиливает реакцию: при подорожании в 1.25 раза сильнее падает у шоколада, чем у хлеба', () => {
    const bread = product('bread');
    const chocolate = product('chocolate');
    const breadFactor = getPriceFactor(bread, bread.basePrice * 1.25);
    const chocolateFactor = getPriceFactor(chocolate, chocolate.basePrice * 1.25);
    expect(chocolateFactor).toBeLessThan(breadFactor);
    expect(chocolateFactor).toBeLessThan(1);
  });

  it('рост цены снижает фактор, снижение — повышает', () => {
    const water = product('water');
    const cheap = getPriceFactor(water, 25);
    const base = getPriceFactor(water, 35);
    const expensive = getPriceFactor(water, 50);
    expect(cheap).toBeGreaterThan(base);
    expect(base).toBeGreaterThan(expensive);
  });

  it('ограничивает фактор коридором [0.5, 1.6]', () => {
    const water = product('water');
    // (70/35)^-1.2 ≈ 0.435 → 0.5
    expect(getPriceFactor(water, 70)).toBe(PRICE_FACTOR_MIN);
    // (20/35)^-1.2 ≈ 1.957 → 1.6
    expect(getPriceFactor(water, 20)).toBe(PRICE_FACTOR_MAX);
    // (1/35)^-1.2 — огромное значение → 1.6
    expect(getPriceFactor(water, 1)).toBe(PRICE_FACTOR_MAX);
    // (9999/35)^-1.2 → почти 0 → 0.5
    expect(getPriceFactor(water, 9999)).toBe(PRICE_FACTOR_MIN);
  });

  it('некорректная цена (0, отрицательная, NaN, Infinity) трактуется как самая низкая — фактор 1.6', () => {
    const water = product('water');
    for (const price of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(getPriceFactor(water, price)).toBe(PRICE_FACTOR_MAX);
    }
  });
});

describe('getBaseInterest', () => {
  it('ларёк, базовая цена, понедельник: 8 × 1.0 × 1 × 0.9 = 7.2', () => {
    const state = createTestState();
    const store = createTestStore();
    expect(getBaseInterest(state, store, product('water'), 1)).toBeCloseTo(7.2, 10);
  });

  it('учитывает день недели: Пт ×1.1, Сб–Вс ×1.3, затем цикл повторяется', () => {
    const state = createTestState();
    const store = createTestStore();
    const water = product('water');

    expect(getBaseInterest(state, store, water, 2)).toBeCloseTo(7.2, 10); // Вт
    expect(getBaseInterest(state, store, water, 5)).toBeCloseTo(8.8, 10); // Пт
    expect(getBaseInterest(state, store, water, 6)).toBeCloseTo(10.4, 10); // Сб
    expect(getBaseInterest(state, store, water, 7)).toBeCloseTo(10.4, 10); // Вс
    expect(getBaseInterest(state, store, water, 8)).toBeCloseTo(7.2, 10); // снова Пн
  });

  it('учитывает трафик формата: магазин ×1.8, сеть ×2.2', () => {
    const state = createTestState();
    const water = product('water');

    expect(getBaseInterest(state, createTestStore({ format: 'stall' }), water, 1)).toBeCloseTo(
      7.2,
      10,
    );
    expect(getBaseInterest(state, createTestStore({ format: 'shop' }), water, 1)).toBeCloseTo(
      12.96,
      10,
    );
    expect(getBaseInterest(state, createTestStore({ format: 'network' }), water, 1)).toBeCloseTo(
      15.84,
      10,
    );
  });

  it('учитывает цену товара в конкретном магазине и его эластичность', () => {
    const state = createTestState();
    const prices = { ...basePrices(), water: 20 };
    const cheapStore = createTestStore({ prices });
    // 8 × 1.0 × 1.6 × 0.9 = 11.52
    expect(getBaseInterest(state, cheapStore, product('water'), 1)).toBeCloseTo(11.52, 10);

    const expensiveStore = createTestStore({ prices: { ...basePrices(), water: 70 } });
    // 8 × 1.0 × 0.5 × 0.9 = 3.6
    expect(getBaseInterest(state, expensiveStore, product('water'), 1)).toBeCloseTo(3.6, 10);

    const bread = product('bread'); // elastic 1.0, base 45
    const breadStore = createTestStore({ prices: { ...basePrices(), bread: 90 } });
    // 7 × 1.0 × 0.5 × 0.9 = 3.15
    expect(getBaseInterest(state, breadStore, bread, 1)).toBeCloseTo(3.15, 10);
  });

  it('не зависит от коэффициента адаптации спроса и не мутирует входные данные', () => {
    const state = createTestState();
    const calm = createTestStore();
    const boosted = createTestStore();
    boosted.demandFactor = { ...boosted.demandFactor, water: 2 };

    const snapshot = structuredClone(boosted);
    const base = getBaseInterest(state, calm, product('water'), 1);
    expect(getBaseInterest(state, boosted, product('water'), 1)).toBeCloseTo(base, 12);
    expect(boosted).toEqual(snapshot);
  });
});

describe('getDemandNoise', () => {
  it('равен 0.75 + 0.25 × (rng() + rng()) и тратит ровно два значения RNG', () => {
    const rng = createRng(42);
    const reference = createRng(42);
    const first = reference.next();
    const second = reference.next();

    const noise = getDemandNoise(rng);

    expect(noise).toBe(0.75 + 0.25 * (first + second));
    expect(rng.getState()).toBe(reference.getState());
  });

  it('лежит в диапазоне [0.75, 1.25] и в среднем близок к 1.0', () => {
    const rng = createRng(123);
    let sum = 0;
    const samples = 2000;
    for (let i = 0; i < samples; i += 1) {
      const noise = getDemandNoise(rng);
      expect(noise).toBeGreaterThanOrEqual(0.75);
      expect(noise).toBeLessThanOrEqual(1.25);
      sum += noise;
    }
    expect(Math.abs(sum / samples - 1)).toBeLessThan(0.02);
  });
});

describe('sampleInterest', () => {
  it('округляет baseInterest × demandFactor × noise стохастически и совпадает с ручным расчётом', () => {
    const rng = createRng(99);
    const reference = createRng(99);
    const noise = getDemandNoise(reference);
    const expected = stochasticRound(10.4 * 1.3 * noise, reference);

    const actual = sampleInterest(10.4, 1.3, rng);

    expect(actual).toBe(expected);
    expect(rng.getState()).toBe(reference.getState());
  });

  it('неположительное ожидание или коэффициент дают 0 и не тратят RNG', () => {
    const rng = createRng(5);
    const before = rng.getState();

    expect(sampleInterest(0, 1, rng)).toBe(0);
    expect(sampleInterest(-3, 1, rng)).toBe(0);
    expect(sampleInterest(10, 0, rng)).toBe(0);
    expect(sampleInterest(10, -0.5, rng)).toBe(0);
    expect(sampleInterest(Number.NaN, 1, rng)).toBe(0);
    expect(rng.getState()).toBe(before);
  });

  it('в среднем равно baseInterest × demandFactor (стохастическое округление без смещения)', () => {
    const rngBase = createRng(2026);
    let sumBase = 0;
    let sumDoubled = 0;
    const samples = 3000;
    for (let i = 0; i < samples; i += 1) {
      sumBase += sampleInterest(10.4, 1, rngBase);
    }
    expect(Math.abs(sumBase / samples - 10.4)).toBeLessThan(0.1);

    const rngDoubled = createRng(2026);
    for (let i = 0; i < samples; i += 1) {
      sumDoubled += sampleInterest(10.4, 2, rngDoubled);
    }
    expect(Math.abs(sumDoubled / samples - 20.8)).toBeLessThan(0.15);
  });

  it('дробное маленькое ожидание даёт то 0, то 1', () => {
    const rng = createRng(11);
    const values = new Set<number>();
    let sum = 0;
    const samples = 300;
    for (let i = 0; i < samples; i += 1) {
      const value = sampleInterest(0.3, 1, rng);
      values.add(value);
      sum += value;
    }
    expect(values).toEqual(new Set([0, 1]));
    expect(sum / samples).toBeGreaterThan(0.15);
    expect(sum / samples).toBeLessThan(0.45);
  });

  it('детерминирован при одинаковом состоянии RNG', () => {
    const first = rngFromState(777);
    const second = rngFromState(777);
    const a = Array.from({ length: 20 }, () => sampleInterest(7.2, 1.2, first));
    const b = Array.from({ length: 20 }, () => sampleInterest(7.2, 1.2, second));
    expect(a).toEqual(b);
    expect(first.getState()).toBe(second.getState());
  });
});
