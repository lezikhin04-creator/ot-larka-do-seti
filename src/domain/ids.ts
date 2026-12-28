/**
 * Детерминированные идентификаторы сущностей.
 *
 * Формат: `<префикс>-<номер с ведущими нулями>` — например, `op-000007`.
 * Номер совпадает с полем `seq` операции и хранится в GameState.nextIds,
 * поэтому идентификаторы не зависят от времени и seed'а.
 */

const COUNTER_WIDTH = 6;

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 1;
}

/** Собирает id из префикса и порядкового номера (1, 2, 3, …). */
export function generateId(prefix: string, counter: number): string {
  if (typeof prefix !== 'string' || prefix.trim().length === 0) {
    throw new RangeError('generateId: префикс должен быть непустой строкой');
  }
  if (!isPositiveInteger(counter)) {
    throw new RangeError('generateId: счётчик должен быть целым числом ≥ 1');
  }
  return `${prefix}-${String(counter).padStart(COUNTER_WIDTH, '0')}`;
}

/**
 * Обратная операция: достаёт номер из id.
 * Возвращает null, если строка не соответствует формату данного префикса.
 */
export function parseIdCounter(id: string, prefix: string): number | null {
  const expectedStart = `${prefix}-`;
  if (!id.startsWith(expectedStart)) {
    return null;
  }
  const digits = id.slice(expectedStart.length);
  if (!/^\d+$/.test(digits)) {
    return null;
  }
  const counter = Number(digits);
  return isPositiveInteger(counter) ? counter : null;
}
