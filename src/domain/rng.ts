/**
 * Детерминированный генератор случайных чисел (mulberry32).
 *
 * Состояние — одно 32-битное целое, которое хранится в GameState.rngState.
 * Благодаря этому массовая симуляция, сохранение и загрузка полностью
 * воспроизводимы: одинаковый seed и одинаковые действия дают одинаковый результат.
 */

export const UINT32_MAX = 0xffffffff;
const UINT32_RANGE = 0x1_0000_0000;

export interface Rng {
  /** Число из [0, 1) с 32-битной точностью. */
  next(): number;
  /** Целое из [minInclusive, maxInclusive] без смещения. */
  nextInt(minInclusive: number, maxInclusive: number): number;
  /** Вещественное из [min, max). */
  nextFloat(min?: number, max?: number): number;
  /** Случайный элемент непустого массива. */
  pick<T>(items: readonly T[]): T;
  /** Новый массив — перемешанная копия исходного (исходный не меняется). */
  shuffle<T>(items: readonly T[]): T[];
  /** Текущее состояние для сохранения (всегда uint32). */
  getState(): number;
}

function assertInteger(value: number, name: string): void {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${name} должен быть целым числом`);
  }
}

function toUint32(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} должен быть конечным числом`);
  }
  return Math.trunc(value) >>> 0;
}

/** Приводит seed к uint32 (отрицательные и большие числа тоже допустимы). */
export function normalizeSeed(seed: number): number {
  return toUint32(seed, 'seed');
}

/**
 * Создаёт RNG из сохранённого состояния.
 * Важно: это именно состояние, а не исходный seed, — продолжение последовательности
 * после загрузки совпадает с продолжением без перезапуска.
 */
export function rngFromState(state: number): Rng {
  let internal = toUint32(state, 'rngState');

  const next = (): number => {
    internal = (internal + 0x6d2b79f5) | 0;
    let t = internal;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  };

  const nextInt = (minInclusive: number, maxInclusive: number): number => {
    assertInteger(minInclusive, 'minInclusive');
    assertInteger(maxInclusive, 'maxInclusive');
    if (minInclusive > maxInclusive) {
      throw new RangeError('minInclusive не может быть больше maxInclusive');
    }
    const range = maxInclusive - minInclusive + 1;
    if (range > UINT32_RANGE) {
      throw new RangeError('Диапазон nextInt не может превышать 2^32 значений');
    }
    // Отбраковка «хвоста», чтобы распределение остатков было равномерным.
    const limit = Math.floor(UINT32_RANGE / range) * range;
    let x = Math.floor(next() * UINT32_RANGE);
    while (x >= limit) {
      x = Math.floor(next() * UINT32_RANGE);
    }
    return minInclusive + (x % range);
  };

  const nextFloat = (min = 0, max = 1): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError('Границы nextFloat должны быть конечными числами');
    }
    if (max < min) {
      throw new RangeError('max не может быть меньше min');
    }
    return min + (max - min) * next();
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new RangeError('Нельзя выбрать элемент из пустого массива');
    }
    const index = nextInt(0, items.length - 1);
    // nextInt гарантирует индекс в границах; non-null assertion безопасен.
    return items[index] as T;
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = nextInt(0, i);
      const a = copy[i] as T;
      const b = copy[j] as T;
      copy[i] = b;
      copy[j] = a;
    }
    return copy;
  };

  return { next, nextInt, nextFloat, pick, shuffle, getState: () => internal >>> 0 };
}

/** Создаёт RNG из seed (seed трактуется как стартовое состояние). */
export function createRng(seed: number): Rng {
  return rngFromState(normalizeSeed(seed));
}

/**
 * Стохастическое округление: округляет вверх с вероятностью дробной части.
 * Математическое ожидание результата равно исходному числу — это убирает
 * систематическое смещение спроса при маленьких значениях.
 */
export function stochasticRound(value: number, rng: Rng): number {
  if (!Number.isFinite(value)) {
    throw new RangeError('stochasticRound: значение должно быть конечным числом');
  }
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction === 0) {
    return floor;
  }
  return rng.next() < fraction ? floor + 1 : floor;
}

/** Случайный 32-битный seed для новой игры. */
export function generateSeed(): number {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const buffer = new Uint32Array(1);
    cryptoApi.getRandomValues(buffer);
    return (buffer[0] ?? 0) >>> 0;
  }
  return Math.floor(Math.random() * UINT32_RANGE) >>> 0;
}
