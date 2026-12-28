import type { GameError, Result } from './types';

/**
 * Маленькие конструкторы типизированного результата доменных действий.
 * Доменные функции не бросают исключений на ошибки бизнес-правил:
 * они возвращают `{ ok: false, error }` с русским сообщением для игрока.
 */

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T = never>(
  code: string,
  message: string,
  details?: Record<string, number | string>,
): Result<T> {
  const error: GameError = details ? { code, message, details } : { code, message };
  return { ok: false, error };
}
