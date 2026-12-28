import { describe, expect, it, vi } from 'vitest';
import {
  createRng,
  generateSeed,
  normalizeSeed,
  rngFromState,
  stochasticRound,
  UINT32_MAX,
} from '../rng';

describe('createRng / mulberry32', () => {
  it('одинаковый seed даёт одинаковую последовательность', () => {
    const a = createRng(42);
    const b = createRng(42);

    const seqA = Array.from({ length: 25 }, () => a.next());
    const seqB = Array.from({ length: 25 }, () => b.next());

    expect(seqA).toEqual(seqB);
    expect(new Set(seqA).size).toBe(25);
  });

  it('разные seed дают разные последовательности', () => {
    const a = createRng(1);
    const b = createRng(2);
    expect(a.next()).not.toBe(b.next());
  });

  it('продолжает последовательность из сохранённого состояния', () => {
    const original = createRng(2026);
    original.next();
    original.next();
    const savedState = original.getState();

    const restored = rngFromState(savedState);

    const expected = [original.next(), original.next(), original.nextInt(0, 1000)];
    const actual = [restored.next(), restored.next(), restored.nextInt(0, 1000)];
    expect(actual).toEqual(expected);
  });

  it('getState всегда возвращает uint32', () => {
    const rng = createRng(-1);
    for (let i = 0; i < 10; i += 1) {
      rng.next();
      const state = rng.getState();
      expect(Number.isInteger(state)).toBe(true);
      expect(state).toBeGreaterThanOrEqual(0);
      expect(state).toBeLessThanOrEqual(UINT32_MAX);
    }
  });

  it('нормализует seed: отрицательные и дробные значения', () => {
    expect(normalizeSeed(-1)).toBe(UINT32_MAX);
    expect(normalizeSeed(1.9)).toBe(1);
    expect(normalizeSeed(0x1_0000_0001)).toBe(1);

    const fromNegative = createRng(-1);
    const fromMax = createRng(UINT32_MAX);
    expect(fromNegative.next()).toBe(fromMax.next());
  });

  it('seed 0 — допустимое значение', () => {
    const rng = createRng(0);
    const value = rng.next();
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
    expect(rng.getState()).not.toBe(0);
  });

  it('next() возвращает числа из [0, 1)', () => {
    const rng = createRng(7);
    let min = 1;
    let max = 0;
    let sum = 0;
    const count = 5000;
    for (let i = 0; i < count; i += 1) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      min = Math.min(min, value);
      max = Math.max(max, value);
      sum += value;
    }
    expect(min).toBeLessThan(0.01);
    expect(max).toBeGreaterThan(0.99);
    expect(sum / count).toBeCloseTo(0.5, 1);
  });

  it('бросает ошибку на некорректном seed/состоянии', () => {
    expect(() => createRng(Number.NaN)).toThrow(RangeError);
    expect(() => createRng(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => rngFromState(Number.NaN)).toThrow(RangeError);
  });
});

describe('nextInt', () => {
  it('возвращает целые в заданных границах', () => {
    const rng = createRng(123);
    for (let i = 0; i < 500; i += 1) {
      const value = rng.nextInt(-3, 4);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(-3);
      expect(value).toBeLessThanOrEqual(4);
    }
  });

  it('умеет вернуть единственное значение, когда min === max', () => {
    const rng = createRng(5);
    expect(rng.nextInt(7, 7)).toBe(7);
    expect(rng.nextInt(-2, -2)).toBe(-2);
  });

  it('поддерживает полный диапазон uint32', () => {
    const rng = createRng(99);
    for (let i = 0; i < 20; i += 1) {
      const value = rng.nextInt(0, UINT32_MAX);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(UINT32_MAX);
    }
  });

  it('распределение близко к равномерному (без заметного смещения)', () => {
    const rng = createRng(2024);
    const counts = [0, 0, 0];
    const total = 12_000;
    for (let i = 0; i < total; i += 1) {
      const bucket = rng.nextInt(0, 2);
      counts[bucket] = (counts[bucket] ?? 0) + 1;
    }
    for (const count of counts) {
      expect(Math.abs(count - total / 3)).toBeLessThan(250);
    }
  });

  it('отклоняет нецелые, перевёрнутые и слишком широкие границы', () => {
    const rng = createRng(1);
    expect(() => rng.nextInt(0.5, 2)).toThrow(RangeError);
    expect(() => rng.nextInt(0, 2.5)).toThrow(RangeError);
    expect(() => rng.nextInt(5, 4)).toThrow(RangeError);
    expect(() => rng.nextInt(0, 0x1_0000_0000)).toThrow(RangeError);
  });

  it('детерминирован для одинакового seed', () => {
    const a = createRng(77);
    const b = createRng(77);
    const seqA = Array.from({ length: 15 }, () => a.nextInt(1, 6));
    const seqB = Array.from({ length: 15 }, () => b.nextInt(1, 6));
    expect(seqA).toEqual(seqB);
  });
});

describe('nextFloat', () => {
  it('возвращает значения в [min, max)', () => {
    const rng = createRng(321);
    for (let i = 0; i < 200; i += 1) {
      const value = rng.nextFloat(2, 5);
      expect(value).toBeGreaterThanOrEqual(2);
      expect(value).toBeLessThan(5);
    }
  });

  it('по умолчанию работает как next()', () => {
    const a = createRng(10);
    const b = createRng(10);
    expect(a.nextFloat()).toBe(b.next());
  });

  it('отклоняет некорректные границы', () => {
    const rng = createRng(1);
    expect(() => rng.nextFloat(5, 2)).toThrow(RangeError);
    expect(() => rng.nextFloat(Number.NaN, 2)).toThrow(RangeError);
    expect(() => rng.nextFloat(0, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('pick и shuffle', () => {
  it('pick возвращает элементы массива и не падает на одном элементе', () => {
    const rng = createRng(55);
    const items = ['а', 'б', 'в'];
    for (let i = 0; i < 50; i += 1) {
      expect(items).toContain(rng.pick(items));
    }
    expect(rng.pick(['единственный'])).toBe('единственный');
  });

  it('pick бросает ошибку на пустом массиве', () => {
    const rng = createRng(1);
    expect(() => rng.pick([])).toThrow(RangeError);
  });

  it('shuffle возвращает перестановку и не мутирует исходный массив', () => {
    const rng = createRng(8);
    const source = [1, 2, 3, 4, 5, 6, 7, 8];
    const snapshot = [...source];
    const shuffled = rng.shuffle(source);

    expect(source).toEqual(snapshot);
    expect(shuffled).not.toBe(source);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(snapshot);
    expect(rng.shuffle([])).toEqual([]);
  });

  it('shuffle детерминирован для одинакового seed', () => {
    const a = createRng(4);
    const b = createRng(4);
    const items = Array.from({ length: 10 }, (_, index) => index);
    expect(a.shuffle(items)).toEqual(b.shuffle(items));
  });
});

describe('stochasticRound', () => {
  it('целые числа возвращает как есть и не тратит случайность', () => {
    const rng = createRng(11);
    const stateBefore = rng.getState();
    expect(stochasticRound(0, rng)).toBe(0);
    expect(stochasticRound(5, rng)).toBe(5);
    expect(stochasticRound(-3, rng)).toBe(-3);
    expect(rng.getState()).toBe(stateBefore);
  });

  it('округляет вверх только когда случайное число меньше дробной части', () => {
    const rng = createRng(1);
    const spy = vi.spyOn(rng, 'next');

    spy.mockReturnValueOnce(0.49);
    expect(stochasticRound(2.5, rng)).toBe(3);

    // Случайное число, равное дробной части, округляет вниз: условие строгое «<».
    spy.mockReturnValueOnce(0.5);
    expect(stochasticRound(2.5, rng)).toBe(2);

    spy.mockReturnValueOnce(0.99);
    expect(stochasticRound(2.01, rng)).toBe(2);

    spy.mockReturnValueOnce(0);
    expect(stochasticRound(2.01, rng)).toBe(3);
  });

  it('математическое ожидание совпадает с исходным числом', () => {
    const rng = createRng(2025);
    const samples = 20_000;
    let sum = 0;
    for (let i = 0; i < samples; i += 1) {
      sum += stochasticRound(0.37, rng);
    }
    expect(sum / samples).toBeCloseTo(0.37, 1);
  });

  it('работает для отрицательных значений без смещения', () => {
    const rng = createRng(5);
    const samples = 20_000;
    let sum = 0;
    for (let i = 0; i < samples; i += 1) {
      const value = stochasticRound(-0.3, rng);
      expect(value === 0 || value === -1).toBe(true);
      sum += value;
    }
    expect(sum / samples).toBeCloseTo(-0.3, 1);
  });

  it('отклоняет нечисловые значения', () => {
    const rng = createRng(1);
    expect(() => stochasticRound(Number.NaN, rng)).toThrow(RangeError);
    expect(() => stochasticRound(Number.POSITIVE_INFINITY, rng)).toThrow(RangeError);
  });
});

describe('generateSeed', () => {
  it('возвращает целое uint32', () => {
    for (let i = 0; i < 20; i += 1) {
      const seed = generateSeed();
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThanOrEqual(UINT32_MAX);
    }
  });
});
