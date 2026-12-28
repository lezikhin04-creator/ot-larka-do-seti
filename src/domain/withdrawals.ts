import { ID_PREFIXES } from './config';
import { generateId } from './ids';
import { formatRub } from './money';
import { applyOperation } from './operations';
import { fail, ok } from './result';
import type { GameState, Result, WithdrawalOperation } from './types';

/**
 * Вывод денег владельцу.
 *
 * Вывод — это распределение заработанного, а не расход бизнеса: он уменьшает
 * кассу и увеличивает отдельный счётчик `ownerWithdrawn`, но не входит
 * в расходы периода и не уменьшает операционный результат.
 */

export interface WithdrawSuccess {
  state: GameState;
  operation: WithdrawalOperation;
}

/** Максимум, который можно вывести прямо сейчас (вся касса). */
export function getMaxWithdrawable(state: GameState): number {
  return state.cash;
}

/**
 * Выводит деньги владельцу: целое число от 1 ₽ до всей кассы.
 * Ошибки: `INVALID_AMOUNT` (0, отрицательное, дробное, не число),
 * `INSUFFICIENT_CASH` (больше кассы). При ошибке состояние не меняется.
 */
export function withdraw(state: GameState, amount: number): Result<WithdrawSuccess> {
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 1) {
    return fail('INVALID_AMOUNT', 'Сумма вывода должна быть целым числом больше 0 ₽.', {
      min: 1,
    });
  }

  if (amount > state.cash) {
    const shortfall = amount - state.cash;
    return fail(
      'INSUFFICIENT_CASH',
      `Не хватает ${formatRub(shortfall)}: вы хотите вывести ${formatRub(amount)}, а в кассе ${formatRub(state.cash)}.`,
      { required: amount, available: state.cash, shortfall },
    );
  }

  const seq = state.nextIds.operation;
  const operation: WithdrawalOperation = {
    id: generateId(ID_PREFIXES.operation, seq),
    seq,
    day: state.day,
    type: 'WITHDRAWAL',
    storeId: null,
    source: 'manual',
    items: [],
    amount,
    cashDelta: -amount,
    cashBefore: state.cash,
    cashAfter: state.cash - amount,
    ownerDelta: amount,
  };

  return ok({ state: applyOperation(state, operation), operation });
}
