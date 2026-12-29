import { describe, expect, it } from 'vitest';
import { addRule } from '../automation';
import { playDays } from '../bulk';
import { openNetwork, openThirdStore, upgradeToShop } from '../expansion';
import { createNewGame } from '../newGame';
import { setPrice } from '../prices';
import { purchase } from '../purchases';
import {
  cashAt,
  checkCashChain,
  getCashBridge,
  getLedgerCrossCheck,
  getReconciliation,
  getStockReconciliation,
  normalizePeriod,
  stockAt,
  type ReconciliationPeriod,
} from '../reconciliation';
import type { Result } from '../types';
import { getPeriodSummary } from '../selectors';
import { sell } from '../sales';
import { withdraw } from '../withdrawals';
import type { GameState, ProductId, SaleOperation } from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

const FIXED_DATE = new Date('2026-01-05T09:00:00.000Z');

function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(`Неожиданная ошибка: ${result.error.code} — ${result.error.message}`);
  return result.value;
}

interface Scenario {
  state: GameState;
  store1Id: string;
  store2Id: string;
  store3Id: string;
  investments: number;
  withdrawals: number;
}

/**
 * Реальный сценарий через доменные экшены:
 *   день 1: закупка воды, продажа 5 шт по 9 999 ₽ (выручка 49 995 ₽),
 *           вывод 1 500 ₽ владельцу, апгрейд до магазина, открытие сети
 *           (вторая точка), открытие третьей точки; закупка товара во вторую
 *           точку; три правила автоматизации;
 *   дни 1–3: playDays(3) — продажи по всем магазинам, автоматизация, адаптация;
 *   день 4: закупки в первую и третью точки, ручная продажа, вывод 700 ₽.
 */
function buildScenario(): Scenario {
  const base = createNewGame(11, FIXED_DATE);
  const store1Id = base.stores[0]!.id;
  let state: GameState = { ...base, initialCash: 40_000, cash: 40_000 };

  state = unwrap(
    purchase(state, {
      storeId: store1Id,
      items: [{ productId: 'water', qty: 20 }],
      source: 'manual',
    }),
  ).state;
  state = unwrap(setPrice(state, store1Id, 'water', 9999));
  state = unwrap(
    sell(state, {
      storeId: store1Id,
      items: [{ productId: 'water', qty: 5 }],
      source: 'manual',
    }),
  ).state;
  state = unwrap(withdraw(state, 1500)).state;

  state = unwrap(upgradeToShop(state)).state;
  state = unwrap(openNetwork(state)).state;
  const store2Id = state.stores[1]!.id;
  state = unwrap(openThirdStore(state)).state;
  const store3Id = state.stores[2]!.id;
  expect(state.day).toBe(1);
  expect(state.stores).toHaveLength(3);
  expect(state.cash).toBe(44095);

  state = unwrap(setPrice(state, store1Id, 'water', 35));
  state = unwrap(
    purchase(state, {
      storeId: store2Id,
      items: [
        { productId: 'water', qty: 10 },
        { productId: 'bread', qty: 10 },
      ],
      source: 'manual',
    }),
  ).state;
  state = unwrap(
    addRule(state, { storeId: store2Id, productId: 'water', threshold: 1, targetStock: 5 }),
  ).state;
  state = unwrap(
    addRule(state, { storeId: store2Id, productId: 'bread', threshold: 1, targetStock: 5 }),
  ).state;
  state = unwrap(
    addRule(state, { storeId: store3Id, productId: 'water', threshold: 2, targetStock: 6 }),
  ).state;

  state = unwrap(playDays(state, 3)).state;
  expect(state.day).toBe(4);

  state = unwrap(
    purchase(state, {
      storeId: store3Id,
      items: [{ productId: 'bread', qty: 5 }],
      source: 'manual',
    }),
  ).state;
  state = unwrap(
    purchase(state, {
      storeId: store1Id,
      items: [{ productId: 'water', qty: 5 }],
      source: 'manual',
    }),
  ).state;
  state = unwrap(
    sell(state, {
      storeId: store1Id,
      items: [{ productId: 'water', qty: 1 }],
      source: 'manual',
    }),
  ).state;
  state = unwrap(withdraw(state, 700)).state;

  return {
    state,
    store1Id,
    store2Id,
    store3Id,
    investments: 8000 + 18000 + 18000,
    withdrawals: 1500 + 700,
  };
}

const scenario = buildScenario();
const state = scenario.state;

/** Независимый пересчёт кассы по журналу: старт + Σ cashDelta операций до дня включительно. */
function expectedCashAt(target: GameState, endOfDay: number): number {
  let cash = target.initialCash;
  for (const operation of target.operations) {
    if (operation.day <= endOfDay) cash += operation.cashDelta;
  }
  return cash;
}

/** Независимый пересчёт остатка по журналу: магазины открываются с нулём. */
function expectedStockAt(
  target: GameState,
  storeId: string,
  productId: ProductId,
  endOfDay: number,
): number {
  let stock = 0;
  for (const operation of target.operations) {
    if (operation.storeId !== storeId || operation.day > endOfDay) continue;
    if (operation.type !== 'PURCHASE' && operation.type !== 'SALE') continue;
    const sign = operation.type === 'PURCHASE' ? 1 : -1;
    for (const item of operation.items) {
      if (item.productId === productId) stock += sign * item.qty;
    }
  }
  return stock;
}

function rawPeriodSums(target: GameState, period: ReconciliationPeriod, storeId?: string) {
  const result = { revenue: 0, purchases: 0, investments: 0, withdrawals: 0, count: 0 };
  for (const operation of target.operations) {
    if (operation.day < period.fromDay || operation.day > period.toDay) continue;
    if (storeId !== undefined && operation.storeId !== storeId) continue;
    result.count += 1;
    if (operation.type === 'SALE') result.revenue += operation.amount;
    else if (operation.type === 'PURCHASE') result.purchases += operation.amount;
    else if (operation.type === 'EXPANSION') result.investments += operation.amount;
    else result.withdrawals += operation.amount;
  }
  return result;
}

describe('сценарий для сверки', () => {
  it('содержит все четыре типа операций, три магазина и события автоматизации и адаптации', () => {
    expect(state.day).toBe(4);
    expect(state.stores.map((store) => store.format)).toEqual(['network', 'shop', 'shop']);
    const types = new Set(state.operations.map((operation) => operation.type));
    expect(types).toEqual(new Set(['PURCHASE', 'SALE', 'WITHDRAWAL', 'EXPANSION']));
    expect(state.operations.filter((operation) => operation.type === 'EXPANSION')).toHaveLength(3);
    expect(state.operations.filter((operation) => operation.type === 'WITHDRAWAL')).toHaveLength(2);
    expect(
      state.operations.filter(
        (operation) => operation.type === 'PURCHASE' && operation.source === 'auto',
      ).length,
    ).toBeGreaterThan(0);
    expect(
      state.operations.filter(
        (operation) => operation.type === 'SALE' && operation.source === 'simulation',
      ).length,
    ).toBeGreaterThan(0);
    expect(state.automationEvents.length).toBeGreaterThan(0);
    expect(state.adaptationEvents.length).toBeGreaterThan(0);
    expect(state.ownerWithdrawn).toBe(scenario.withdrawals);
    expect(scenario.withdrawals).toBe(2200);
    expect(scenario.investments).toBe(44000);
  });
});

describe('normalizePeriod', () => {
  it('принимает корректный период и обрезает будущие дни до текущего дня', () => {
    expect(unwrap(normalizePeriod(state, { fromDay: 1, toDay: 4 }))).toEqual({
      fromDay: 1,
      toDay: 4,
    });
    expect(unwrap(normalizePeriod(state, { fromDay: 2, toDay: 3 }))).toEqual({
      fromDay: 2,
      toDay: 3,
    });
    expect(unwrap(normalizePeriod(state, { fromDay: 1, toDay: 100 }))).toEqual({
      fromDay: 1,
      toDay: 4,
    });
    expect(unwrap(normalizePeriod(state, { fromDay: 4, toDay: 4 }))).toEqual({
      fromDay: 4,
      toDay: 4,
    });
  });

  it('отклоняет пустой, нецелый, неположительный и целиком будущий период', () => {
    const cases: { period: unknown; messagePart: string }[] = [
      { period: null, messagePart: 'Не задан период' },
      { period: undefined, messagePart: 'Не задан период' },
      { period: { fromDay: 3, toDay: 2 }, messagePart: 'Период пуст' },
      { period: { fromDay: 1.5, toDay: 3 }, messagePart: 'целыми числами' },
      { period: { fromDay: 1, toDay: 2.5 }, messagePart: 'целыми числами' },
      { period: { fromDay: 0, toDay: 2 }, messagePart: 'не меньше 1' },
      { period: { fromDay: -1, toDay: 2 }, messagePart: 'не меньше 1' },
      { period: { fromDay: 1, toDay: 0 }, messagePart: 'не меньше 1' },
      { period: { fromDay: Number.NaN, toDay: 2 }, messagePart: 'целыми числами' },
      { period: { fromDay: 1, toDay: Number.POSITIVE_INFINITY }, messagePart: 'целыми числами' },
      { period: { fromDay: 5, toDay: 10 }, messagePart: 'с будущего дня 5' },
      { period: { fromDay: 5, toDay: 5 }, messagePart: 'сейчас идёт день 4' },
    ];
    for (const { period, messagePart } of cases) {
      const result = normalizePeriod(state, period as ReconciliationPeriod);
      expect(result.ok, JSON.stringify(period)).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_PERIOD');
        expect(result.error.message).toContain(messagePart);
      }
    }

    const empty = normalizePeriod(state, { fromDay: 3, toDay: 2 });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.details).toEqual({ fromDay: 3, toDay: 2 });

    const future = normalizePeriod(state, { fromDay: 7, toDay: 9 });
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.error.details).toEqual({ fromDay: 7, currentDay: 4 });

    const fractional = normalizePeriod(state, { fromDay: Number.NaN, toDay: 2 });
    expect(fractional.ok).toBe(false);
    if (!fractional.ok) expect(fractional.error.details).toEqual({ fromDay: 'NaN', toDay: 2 });
  });
});

describe('cashAt и stockAt: восстановление состояния на конец дня', () => {
  it('cashAt: до первого дня — стартовая касса, с текущего дня — касса состояния, в прошлом — пересчёт по журналу', () => {
    for (const endOfDay of [0, -1, -100, Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(cashAt(state, endOfDay)).toBe(state.initialCash);
      expect(cashAt(state, endOfDay)).toBe(40_000);
    }
    for (const endOfDay of [4, 5, 100, Number.POSITIVE_INFINITY]) {
      expect(cashAt(state, endOfDay), String(endOfDay)).toBe(state.cash);
    }
    for (let day = 1; day <= 4; day += 1) {
      expect(cashAt(state, day)).toBe(expectedCashAt(state, day));
    }
    // Дробный день: операции следующего дня ещё не произошли.
    expect(cashAt(state, 2.5)).toBe(expectedCashAt(state, 2));
    expect(cashAt(state, 4.5)).toBe(state.cash);
    // На конец последнего дня касса равна кассе состояния.
    expect(cashAt(state, 4)).toBe(state.cash);
  });

  it('stockAt: пересчитывает остаток каждого магазина и товара на любой прошедший день', () => {
    for (const store of state.stores) {
      for (const productId of [
        'water',
        'bread',
        'chocolate',
        'chips',
        'milk',
        'coffee',
        'batteries',
        'icecream',
        'energy',
      ] as const) {
        for (let day = 0; day <= 5; day += 1) {
          expect(stockAt(state, store.id, productId, day), `${store.id}/${productId}/${day}`).toBe(
            expectedStockAt(state, store.id, productId, day),
          );
        }
      }
    }
    // День 0 — магазины открываются пустыми.
    for (const store of state.stores) {
      expect(stockAt(state, store.id, 'water', 0)).toBe(0);
      expect(stockAt(state, store.id, 'water', -1)).toBe(0);
    }
    // С текущего дня и для нечислового значения — фактический остаток состояния.
    const store1 = state.stores[0]!;
    expect(stockAt(state, store1.id, 'water', state.day)).toBe(store1.stock.water);
    expect(stockAt(state, store1.id, 'water', 100)).toBe(store1.stock.water);
    expect(stockAt(state, store1.id, 'water', Number.NaN)).toBe(store1.stock.water);
    expect(stockAt(state, store1.id, 'water', 2.5)).toBe(
      expectedStockAt(state, store1.id, 'water', 2),
    );
    // Несуществующий магазин или товар — 0.
    expect(stockAt(state, 'store-404', 'water', 1)).toBe(0);
    expect(stockAt(state, store1.id, 'unicorn' as ProductId, 1)).toBe(0);
    // На конец последнего дня остаток сходится с фактическим.
    for (const store of state.stores) {
      for (const productId of ['water', 'bread', 'milk', 'coffee', 'energy'] as const) {
        expect(stockAt(state, store.id, productId, 4)).toBe(store.stock[productId]);
      }
    }
  });
});

describe('checkCashChain: цепочка кассы по журналу', () => {
  it('на корректном состоянии ошибок нет', () => {
    expect(checkCashChain(state)).toEqual([]);
    expect(checkCashChain(createNewGame(1, FIXED_DATE))).toEqual([]);
  });

  it('ловит разрыв последовательности операций и несовпадение кассы', () => {
    const firstOp = state.operations[0]!;
    const secondOp = state.operations[1]!;

    const badSeq: GameState = {
      ...state,
      operations: [firstOp, { ...secondOp, seq: 99 }, ...state.operations.slice(2)],
    };
    const seqErrors = checkCashChain(badSeq);
    expect(seqErrors.some((error) => error.includes('порядковый номер 99, ожидался 2'))).toBe(true);
    // Остальные проверки цепочки не задеты.
    expect(seqErrors).toHaveLength(1);

    const badBefore: GameState = {
      ...state,
      operations: [
        firstOp,
        { ...secondOp, cashBefore: secondOp.cashBefore + 5 },
        ...state.operations.slice(2),
      ],
    };
    const beforeErrors = checkCashChain(badBefore);
    expect(beforeErrors.some((error) => error.includes('касса до операции'))).toBe(true);
    expect(beforeErrors.some((error) => error.includes('касса после'))).toBe(true);
    // cashAfter второй операции не менялся, поэтому итоговая касса состояния остаётся верной.
    expect(
      beforeErrors.some((error) =>
        error.includes('не совпадает с кассой после последней операции'),
      ),
    ).toBe(false);

    const badAfter: GameState = {
      ...state,
      operations: [{ ...firstOp, cashAfter: firstOp.cashAfter - 10 }, ...state.operations.slice(1)],
    };
    const afterErrors = checkCashChain(badAfter);
    expect(
      afterErrors.some((error) => error.includes('касса после') && error.includes('не равна')),
    ).toBe(true);
    // Следующая операция ждёт прежнюю кассу — ловится разрыв «до операции».
    expect(afterErrors.some((error) => error.includes('касса до операции'))).toBe(true);
    // Дальше цепочка восстанавливается по cashAfter следующих операций, итог состояния не затронут.
    expect(
      afterErrors.some((error) => error.includes('не совпадает с кассой после последней операции')),
    ).toBe(false);

    // Порча кассы после последней операции даёт расхождение с кассой состояния.
    const lastOp = state.operations[state.operations.length - 1]!;
    const badLast: GameState = {
      ...state,
      operations: [
        ...state.operations.slice(0, -1),
        { ...lastOp, cashAfter: lastOp.cashAfter + 1 },
      ],
    };
    const lastErrors = checkCashChain(badLast);
    expect(
      lastErrors.some((error) => error.includes('касса после') && error.includes('не равна')),
    ).toBe(true);
    expect(
      lastErrors.some((error) => error.includes('не совпадает с кассой после последней операции')),
    ).toBe(true);

    const negative: GameState = {
      ...state,
      operations: [{ ...firstOp, cashAfter: -1 }, ...state.operations.slice(1)],
    };
    expect(checkCashChain(negative).some((error) => error.includes('отрицательна'))).toBe(true);

    const mismatch: GameState = { ...state, cash: state.cash + 1 };
    const mismatchErrors = checkCashChain(mismatch);
    expect(mismatchErrors).toHaveLength(1);
    expect(mismatchErrors[0]).toContain('не совпадает с кассой после последней операции');
  });
});

describe('getCashBridge: денежный мост периода', () => {
  it.each([
    { fromDay: 1, toDay: 1 },
    { fromDay: 2, toDay: 2 },
    { fromDay: 2, toDay: 3 },
    { fromDay: 4, toDay: 4 },
    { fromDay: 1, toDay: 4 },
    { fromDay: 1, toDay: 100 },
    { fromDay: 3, toDay: 100 },
  ])('период $fromDay…$toDay сходится: discrepancy = 0, цепочка кассы верна', (period) => {
    const result = getCashBridge(state, period);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const bridge = result.value;
    const effectiveTo = Math.min(period.toDay, state.day);
    const sums = rawPeriodSums(state, { fromDay: period.fromDay, toDay: effectiveTo });

    expect(bridge.fromDay).toBe(period.fromDay);
    expect(bridge.toDay).toBe(effectiveTo);
    expect(bridge.cashStart).toBe(expectedCashAt(state, period.fromDay - 1));
    expect(bridge.actualEnd).toBe(expectedCashAt(state, effectiveTo));
    expect(bridge.revenue).toBe(sums.revenue);
    expect(bridge.purchases).toBe(sums.purchases);
    expect(bridge.investments).toBe(sums.investments);
    expect(bridge.withdrawals).toBe(sums.withdrawals);
    expect(bridge.calculatedEnd).toBe(
      bridge.cashStart +
        bridge.revenue -
        bridge.purchases -
        bridge.investments -
        bridge.withdrawals,
    );
    expect(bridge.calculatedEnd).toBe(bridge.actualEnd);
    expect(bridge.discrepancy).toBe(0);
    expect(bridge.chainOk).toBe(true);
    expect(bridge.chainErrors).toEqual([]);
    expect(bridge.ok).toBe(true);
  });

  it('весь период: инвестиции 44 000 ₽ и выводы 2 200 ₽; касса сходится от старта до конца', () => {
    const bridge = unwrap(getCashBridge(state, { fromDay: 1, toDay: 4 }));
    expect(bridge.cashStart).toBe(40_000);
    expect(bridge.actualEnd).toBe(state.cash);
    expect(bridge.investments).toBe(scenario.investments);
    expect(bridge.withdrawals).toBe(scenario.withdrawals);
    expect(bridge.revenue).toBeGreaterThan(49_995);
    expect(bridge.purchases).toBeGreaterThan(0);
    expect(
      bridge.cashStart +
        bridge.revenue -
        bridge.purchases -
        bridge.investments -
        bridge.withdrawals,
    ).toBe(state.cash);
    expect(bridge.ok).toBe(true);
  });

  it('день 4: ручные закупки, продажа и вывод владельца', () => {
    const bridge = unwrap(getCashBridge(state, { fromDay: 4, toDay: 4 }));
    expect(bridge.revenue).toBe(35);
    expect(bridge.purchases).toBe(5 * 25 + 5 * 20);
    expect(bridge.investments).toBe(0);
    expect(bridge.withdrawals).toBe(700);
    expect(bridge.cashStart).toBe(expectedCashAt(state, 3));
    expect(bridge.actualEnd).toBe(state.cash);
    expect(bridge.discrepancy).toBe(0);
  });

  it('пустая игра: нулевые обороты, касса не меняется', () => {
    const empty = createNewGame(5, FIXED_DATE);
    const bridge = unwrap(getCashBridge(empty, { fromDay: 1, toDay: 1 }));
    expect(bridge).toMatchObject({
      fromDay: 1,
      toDay: 1,
      cashStart: 8000,
      revenue: 0,
      purchases: 0,
      investments: 0,
      withdrawals: 0,
      calculatedEnd: 8000,
      actualEnd: 8000,
      discrepancy: 0,
      chainOk: true,
      chainErrors: [],
      ok: true,
    });
  });

  it('возвращает INVALID_PERIOD для некорректного периода', () => {
    for (const period of [
      { fromDay: 5, toDay: 9 },
      { fromDay: 3, toDay: 2 },
      { fromDay: 0, toDay: 1 },
      { fromDay: 1.5, toDay: 2 },
    ]) {
      const result = getCashBridge(state, period);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('INVALID_PERIOD');
    }
  });

  it('подмена кассы в состоянии даёт ненулевое расхождение и провал цепочки', () => {
    const corrupted: GameState = { ...state, cash: state.cash + 1 };
    const bridge = unwrap(getCashBridge(corrupted, { fromDay: 1, toDay: 4 }));
    expect(bridge.discrepancy).toBe(1);
    expect(bridge.actualEnd).toBe(state.cash + 1);
    expect(bridge.calculatedEnd).toBe(state.cash);
    expect(bridge.chainOk).toBe(false);
    expect(bridge.chainErrors.length).toBeGreaterThan(0);
    expect(bridge.ok).toBe(false);

    const pastBridge = unwrap(getCashBridge(corrupted, { fromDay: 1, toDay: 2 }));
    expect(pastBridge.discrepancy).toBe(1);
    expect(pastBridge.ok).toBe(false);

    // Тот же сценарий с минусом — расхождение −5.
    const less: GameState = { ...state, cash: state.cash - 5 };
    const lessBridge = unwrap(getCashBridge(less, { fromDay: 1, toDay: 4 }));
    expect(lessBridge.discrepancy).toBe(-5);
    expect(lessBridge.ok).toBe(false);
  });
});

describe('getLedgerCrossCheck: сверка показателей с журналом', () => {
  it('весь бизнес: все строки сходятся и совпадают с getPeriodSummary', () => {
    const result = getLedgerCrossCheck(state, { fromDay: 1, toDay: 4 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const check = result.value;
    expect(check.fromDay).toBe(1);
    expect(check.toDay).toBe(4);
    expect(check.storeId).toBeNull();
    expect(check.ok).toBe(true);
    expect(check.rows.map((row) => row.key)).toEqual([
      'revenue',
      'purchases',
      'investments',
      'withdrawals',
      'operations',
    ]);
    expect(check.rows.map((row) => row.label)).toEqual([
      'Выручка',
      'Расходы на закупку',
      'Инвестиции в развитие',
      'Вывод владельцу',
      'Количество операций',
    ]);
    const summary = getPeriodSummary(state, { fromDay: 1, toDay: 4 });
    const byKey = new Map(check.rows.map((row) => [row.key, row]));
    expect(byKey.get('revenue')?.summary).toBe(summary.revenue);
    expect(byKey.get('purchases')?.summary).toBe(summary.purchases);
    expect(byKey.get('investments')?.summary).toBe(summary.investments);
    expect(byKey.get('withdrawals')?.summary).toBe(summary.withdrawals);
    expect(byKey.get('operations')?.summary).toBe(summary.operationsCount);
    expect(byKey.get('investments')?.operations).toBe(44_000);
    expect(byKey.get('withdrawals')?.operations).toBe(2_200);
    expect(byKey.get('operations')?.operations).toBe(state.operations.length);
    for (const row of check.rows) {
      expect(row.summary).toBe(row.operations);
      expect(row.discrepancy).toBe(0);
      expect(row.ok).toBe(true);
    }
  });

  it('по каждому магазину: свои суммы, выводы владельцу в охват магазина не входят', () => {
    for (const store of state.stores) {
      const result = getLedgerCrossCheck(state, { fromDay: 1, toDay: 4 }, store.id);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      const check = result.value;
      expect(check.storeId).toBe(store.id);
      expect(check.ok).toBe(true);
      const summary = getPeriodSummary(state, { fromDay: 1, toDay: 4, storeId: store.id });
      const byKey = new Map(check.rows.map((row) => [row.key, row]));
      expect(byKey.get('revenue')).toMatchObject({
        summary: summary.revenue,
        operations: summary.revenue,
        discrepancy: 0,
        ok: true,
      });
      expect(byKey.get('purchases')?.summary).toBe(summary.purchases);
      expect(byKey.get('investments')?.summary).toBe(summary.investments);
      expect(byKey.get('withdrawals')).toMatchObject({
        summary: 0,
        operations: 0,
        discrepancy: 0,
        ok: true,
      });
      const storeOps = state.operations.filter((operation) => operation.storeId === store.id);
      expect(byKey.get('operations')?.operations).toBe(storeOps.length);
      expect(byKey.get('operations')?.summary).toBe(storeOps.length);
      for (const row of check.rows) {
        expect(row.summary).toBe(row.operations);
      }
    }

    // У первой точки (сеть) три инвестиции: апгрейд и два открытия.
    const store1 = unwrap(getLedgerCrossCheck(state, { fromDay: 1, toDay: 4 }, scenario.store1Id));
    expect(store1.rows.find((row) => row.key === 'investments')?.operations).toBe(8_000);
  });

  it('будущие дни обрезаются, пустой день даёт нулевые строки, ошибки периода пробрасываются', () => {
    const clipped = unwrap(getLedgerCrossCheck(state, { fromDay: 1, toDay: 100 }));
    expect(clipped.toDay).toBe(4);
    const full = unwrap(getLedgerCrossCheck(state, { fromDay: 1, toDay: 4 }));
    expect(clipped.rows).toEqual(full.rows);

    // День 5 ещё не наступил, а день 6 — уже будущее.
    const day5 = getLedgerCrossCheck(state, { fromDay: 5, toDay: 5 });
    expect(day5.ok).toBe(false);

    // День, в который у магазина 2 не было операций: строки нулевые, но сверка успешна.
    const quietStoreDay = unwrap(
      getLedgerCrossCheck(state, { fromDay: 4, toDay: 4 }, scenario.store2Id),
    );
    expect(quietStoreDay.ok).toBe(true);
    expect(
      quietStoreDay.rows.every(
        (row) => row.summary === 0 && row.operations === 0 && row.discrepancy === 0,
      ),
    ).toBe(true);

    const empty = getLedgerCrossCheck(state, { fromDay: 4, toDay: 3 });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.code).toBe('INVALID_PERIOD');

    const future = getLedgerCrossCheck(state, { fromDay: 6, toDay: 8 });
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.error.code).toBe('INVALID_PERIOD');
  });
});

describe('getStockReconciliation: сверка остатков', () => {
  it('весь бизнес за 1…4: 23 строки (9 + 7 + 7), каждая сходится и совпадает с журналом', () => {
    const result = getStockReconciliation(state, { fromDay: 1, toDay: 4 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const stock = result.value;
    expect(stock.fromDay).toBe(1);
    expect(stock.toDay).toBe(4);
    expect(stock.storeId).toBeNull();
    expect(stock.productId).toBeNull();
    expect(stock.rows).toHaveLength(9 + 7 + 7);
    expect(stock.ok).toBe(true);
    expect(stock.rows.filter((row) => row.storeId === scenario.store1Id)).toHaveLength(9);
    expect(stock.rows.filter((row) => row.storeId === scenario.store2Id)).toHaveLength(7);
    expect(stock.rows.filter((row) => row.storeId === scenario.store3Id)).toHaveLength(7);

    for (const row of stock.rows) {
      const store = state.stores.find((candidate) => candidate.id === row.storeId)!;
      expect(row.storeName).toBe(store.name);
      expect(row.productName.length).toBeGreaterThan(0);
      expect(row.stockStart).toBe(0);
      expect(row.calculatedEnd).toBe(row.stockStart + row.purchased - row.sold);
      expect(row.actualEnd).toBe(store.stock[row.productId]);
      expect(row.actualEnd).toBe(expectedStockAt(state, row.storeId, row.productId, 4));
      expect(row.discrepancy).toBe(0);
      expect(row.ok).toBe(true);
      expect(row.actualEnd).toBeGreaterThanOrEqual(0);
    }
    // Вода была и закуплена, и продана; у третьей точки тоже есть продажи воды.
    const thirdWater = stock.rows.find(
      (row) => row.storeId === scenario.store3Id && row.productId === 'water',
    )!;
    expect(thirdWater.purchased).toBeGreaterThan(0);
    expect(thirdWater.sold).toBeGreaterThan(0);
  });

  it.each([
    { fromDay: 2, toDay: 3 },
    { fromDay: 4, toDay: 4 },
    { fromDay: 1, toDay: 1 },
    { fromDay: 2, toDay: 100 },
  ])(
    'период $fromDay…$toDay: начальный и конечный остатки восстанавливаются из журнала',
    (period) => {
      const effectiveTo = Math.min(period.toDay, state.day);
      const stock = unwrap(getStockReconciliation(state, period));
      expect(stock.toDay).toBe(effectiveTo);
      expect(stock.ok).toBe(true);
      for (const row of stock.rows) {
        expect(row.stockStart).toBe(
          expectedStockAt(state, row.storeId, row.productId, period.fromDay - 1),
        );
        expect(row.actualEnd).toBe(expectedStockAt(state, row.storeId, row.productId, effectiveTo));
        expect(row.calculatedEnd).toBe(row.stockStart + row.purchased - row.sold);
        expect(row.calculatedEnd).toBe(row.actualEnd);
        expect(row.discrepancy).toBe(0);
        expect(row.ok).toBe(true);
      }
    },
  );

  it('фильтры по магазину и товару, пустой охват', () => {
    const store2 = unwrap(
      getStockReconciliation(state, { fromDay: 1, toDay: 4, storeId: scenario.store2Id }),
    );
    expect(store2.storeId).toBe(scenario.store2Id);
    expect(store2.rows).toHaveLength(7);
    expect(store2.rows.every((row) => row.storeId === scenario.store2Id)).toBe(true);
    expect(store2.ok).toBe(true);

    const water = unwrap(
      getStockReconciliation(state, { fromDay: 1, toDay: 4, productId: 'water' }),
    );
    expect(water.productId).toBe('water');
    expect(water.rows.map((row) => row.storeId)).toEqual([
      scenario.store1Id,
      scenario.store2Id,
      scenario.store3Id,
    ]);
    expect(water.rows.every((row) => row.productId === 'water')).toBe(true);

    const icecream = unwrap(
      getStockReconciliation(state, { fromDay: 1, toDay: 4, productId: 'icecream' }),
    );
    expect(icecream.rows).toHaveLength(1);
    expect(icecream.rows[0]?.storeId).toBe(scenario.store1Id);

    const store2Water = unwrap(
      getStockReconciliation(state, {
        fromDay: 1,
        toDay: 4,
        storeId: scenario.store2Id,
        productId: 'water',
      }),
    );
    expect(store2Water.rows).toHaveLength(1);
    expect(store2Water.rows[0]).toMatchObject({
      storeId: scenario.store2Id,
      storeName: 'Магазин на углу',
      productId: 'water',
      productName: 'Вода 0,5 л',
    });

    const unknownStore = unwrap(
      getStockReconciliation(state, { fromDay: 1, toDay: 4, storeId: 'store-404' }),
    );
    expect(unknownStore.rows).toEqual([]);
    expect(unknownStore.ok).toBe(true);
    expect(unknownStore.storeId).toBe('store-404');

    const unknownProduct = unwrap(
      getStockReconciliation(state, { fromDay: 1, toDay: 4, productId: 'unicorn' as ProductId }),
    );
    expect(unknownProduct.rows).toEqual([]);
    expect(unknownProduct.ok).toBe(true);
  });

  it('некорректный период даёт INVALID_PERIOD', () => {
    const result = getStockReconciliation(state, { fromDay: 5, toDay: 6 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID_PERIOD');
  });

  it('подмена остатка в состоянии ловится расхождением', () => {
    const corrupted = structuredClone(state);
    const store1 = corrupted.stores[0]!;
    store1.stock.water += 3;
    const stock = unwrap(getStockReconciliation(corrupted, { fromDay: 1, toDay: 4 }));
    expect(stock.ok).toBe(false);
    const row = stock.rows.find(
      (candidate) => candidate.storeId === scenario.store1Id && candidate.productId === 'water',
    )!;
    expect(row.discrepancy).toBe(3);
    expect(row.ok).toBe(false);
    expect(row.calculatedEnd).toBe(row.actualEnd - 3);
    // Остальные строки не затронуты.
    const otherRows = stock.rows.filter((candidate) => candidate !== row);
    expect(otherRows.every((candidate) => candidate.ok && candidate.discrepancy === 0)).toBe(true);

    // Если остаток в состоянии урезан, расхождение отрицательное.
    const reduced = structuredClone(state);
    reduced.stores[0]!.stock.water -= 2;
    const reducedStock = unwrap(getStockReconciliation(reduced, { fromDay: 1, toDay: 4 }));
    const reducedRow = reducedStock.rows.find(
      (candidate) => candidate.storeId === scenario.store1Id && candidate.productId === 'water',
    )!;
    expect(reducedRow.discrepancy).toBe(-2);
    expect(reducedRow.ok).toBe(false);
    expect(reducedStock.ok).toBe(false);
  });

  it('отрицательный фактический остаток при нулевом расхождении всё равно не ok', () => {
    const sale: SaleOperation = {
      id: 'op-000001',
      seq: 1,
      day: 1,
      type: 'SALE',
      storeId: 'store-1',
      source: 'manual',
      items: [{ productId: 'water', qty: 2, unitPrice: 35, stockBefore: 2, stockAfter: 0 }],
      amount: 70,
      cashDelta: 70,
      cashBefore: 1000,
      cashAfter: 1070,
      customer: { name: 'Гость', avatar: '🙂' },
    };
    const synthetic = createTestState({
      day: 2,
      cash: 1070,
      initialCash: 1000,
      stores: [createTestStore({ stock: { ...productMap(0), water: -2 } })],
      operations: [sale],
    });
    const stock = unwrap(getStockReconciliation(synthetic, { fromDay: 1, toDay: 1 }));
    const water = stock.rows.find((row) => row.productId === 'water')!;
    expect(water).toMatchObject({
      stockStart: 0,
      purchased: 0,
      sold: 2,
      calculatedEnd: -2,
      actualEnd: -2,
      discrepancy: 0,
    });
    expect(water.ok).toBe(false);
    expect(stock.ok).toBe(false);
  });
});

describe('getReconciliation: сводная сверка периода', () => {
  it('весь бизнес: overallOk, владелец, денежный мост и охваты', () => {
    const result = getReconciliation(state, { fromDay: 1, toDay: 4 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const recon = result.value;
    expect(recon.fromDay).toBe(1);
    expect(recon.toDay).toBe(4);
    expect(recon.storeId).toBeNull();
    expect(recon.overallOk).toBe(true);
    expect(recon.cashBridge.ok).toBe(true);
    expect(recon.cashBridge.discrepancy).toBe(0);
    expect(recon.crossCheck.ok).toBe(true);
    expect(recon.crossCheck.storeId).toBeNull();
    expect(recon.stock.ok).toBe(true);
    expect(recon.stock.rows).toHaveLength(23);
    expect(recon.owner).toEqual({ period: 2200, total: 2200 });
    expect(recon.owner.total).toBe(state.ownerWithdrawn);
  });

  it('выводы владельца за период меняются, общий итог остаётся прежним', () => {
    const firstThree = unwrap(getReconciliation(state, { fromDay: 1, toDay: 3 }));
    expect(firstThree.overallOk).toBe(true);
    expect(firstThree.owner).toEqual({ period: 1500, total: 2200 });

    const day4 = unwrap(getReconciliation(state, { fromDay: 4, toDay: 4 }));
    expect(day4.overallOk).toBe(true);
    expect(day4.owner).toEqual({ period: 700, total: 2200 });

    // День 3 без выводов: за период — 0, всего у владельца — по-прежнему 2200.
    const quiet = unwrap(getReconciliation(state, { fromDay: 3, toDay: 3 }));
    expect(quiet.overallOk).toBe(true);
    expect(quiet.owner).toEqual({ period: 0, total: 2200 });
    expect(quiet.stock.rows.every((row) => row.discrepancy === 0 && row.ok)).toBe(true);
    expect(quiet.cashBridge.discrepancy).toBe(0);

    const empty = getReconciliation(state, { fromDay: 4, toDay: 3 });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.code).toBe('INVALID_PERIOD');
  });

  it('по магазину: сверка остатков и показателей ограничена магазином, мост и владелец — по всему бизнесу', () => {
    const business = unwrap(getReconciliation(state, { fromDay: 1, toDay: 4 }));
    for (const store of state.stores) {
      const recon = unwrap(getReconciliation(state, { fromDay: 1, toDay: 4 }, store.id));
      expect(recon.storeId).toBe(store.id);
      expect(recon.overallOk).toBe(true);
      expect(recon.crossCheck.storeId).toBe(store.id);
      expect(recon.stock.storeId).toBe(store.id);
      expect(recon.stock.rows.every((row) => row.storeId === store.id)).toBe(true);
      expect(recon.stock.rows).toHaveLength(store.format === 'network' ? 9 : 7);
      expect(recon.cashBridge).toEqual(business.cashBridge);
      expect(recon.owner).toEqual({ period: 2200, total: 2200 });
      expect(recon.crossCheck.rows.find((row) => row.key === 'withdrawals')).toMatchObject({
        summary: 0,
        operations: 0,
      });
    }
    // День 4 по магазину 2: у магазина нет операций в этот день, но мост всё равно общий.
    const day4Store2 = unwrap(
      getReconciliation(state, { fromDay: 4, toDay: 4 }, scenario.store2Id),
    );
    expect(day4Store2.overallOk).toBe(true);
    expect(day4Store2.owner.period).toBe(700);
    expect(day4Store2.cashBridge.withdrawals).toBe(700);
    expect(day4Store2.stock.rows).toHaveLength(7);
  });

  it('будущие дни обрезаются, а некорректный период возвращает INVALID_PERIOD', () => {
    const clipped = unwrap(getReconciliation(state, { fromDay: 1, toDay: 30 }));
    expect(clipped.toDay).toBe(4);
    const full = unwrap(getReconciliation(state, { fromDay: 1, toDay: 4 }));
    expect(clipped).toEqual(full);

    for (const period of [
      { fromDay: 5, toDay: 6 },
      { fromDay: 3, toDay: 2 },
      { fromDay: 1.2, toDay: 2 },
      { fromDay: 0, toDay: 1 },
    ]) {
      const result = getReconciliation(state, period);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('INVALID_PERIOD');
    }
  });

  it('порча кассы или остатка делает overallOk = false, показывая источник проблемы', () => {
    const badCash: GameState = { ...state, cash: state.cash + 1 };
    const cashRecon = unwrap(getReconciliation(badCash, { fromDay: 1, toDay: 4 }));
    expect(cashRecon.overallOk).toBe(false);
    expect(cashRecon.cashBridge.ok).toBe(false);
    expect(cashRecon.cashBridge.discrepancy).toBe(1);
    expect(cashRecon.crossCheck.ok).toBe(true);
    expect(cashRecon.stock.ok).toBe(true);

    const badStock = structuredClone(state);
    badStock.stores[1]!.stock.water += 4;
    const stockRecon = unwrap(getReconciliation(badStock, { fromDay: 1, toDay: 4 }));
    expect(stockRecon.overallOk).toBe(false);
    expect(stockRecon.cashBridge.ok).toBe(true);
    expect(stockRecon.crossCheck.ok).toBe(true);
    expect(stockRecon.stock.ok).toBe(false);
    expect(stockRecon.stock.rows.find((row) => row.discrepancy !== 0)).toMatchObject({
      storeId: scenario.store2Id,
      productId: 'water',
      discrepancy: 4,
    });

    // По магазину без испорченного остатка сверка остаётся успешной.
    const otherStore = unwrap(
      getReconciliation(badStock, { fromDay: 1, toDay: 4 }, scenario.store3Id),
    );
    expect(otherStore.overallOk).toBe(true);

    // Обе поломки одновременно.
    const both = structuredClone(state);
    both.cash -= 3;
    both.stores[0]!.stock.bread += 1;
    const bothRecon = unwrap(getReconciliation(both, { fromDay: 1, toDay: 4 }));
    expect(bothRecon.overallOk).toBe(false);
    expect(bothRecon.cashBridge.ok).toBe(false);
    expect(bothRecon.stock.ok).toBe(false);
    expect(bothRecon.crossCheck.ok).toBe(true);
    expect(bothRecon.owner.total).toBe(both.ownerWithdrawn);
  });
});
