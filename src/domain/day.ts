import { PRODUCT_IDS } from './config';
import { getBaseInterest, sampleInterest } from './demand';
import { getStore } from './operations';
import { getAvailableProducts } from './products';
import { buildReceipts } from './receipts';
import { rngFromState } from './rng';
import { sell } from './sales';
import type {
  AdaptationEvent,
  AutomationEvent,
  DaySummary,
  GameState,
  ProductNumberMap,
  Store,
} from './types';

/**
 * Дневной цикл игры.
 *
 * playDay(state):
 *   1. Утренний хук автоматизации (в M1 — no-op; реальные правила подключаются в T-13).
 *   2. Покупатели: по каждому магазину и доступному товару считается интерес,
 *      продано = min(интерес, остаток), упущено = max(0, интерес − остаток);
 *      проданные единицы превращаются в чеки и проводятся через `sell`.
 *   3. Хук адаптации спроса (в M1 — no-op; подключается в T-14).
 *   4. Итоги дня по каждому магазину пишутся в dailyStats, day увеличивается на 1.
 *
 * Функция чистая: входное состояние не мутируется, RNG берётся из state.rngState
 * и его новое состояние сохраняется в результате — повторный запуск с теми же
 * данными даёт тот же исход.
 */

/** Данные одного магазина за прошедший день — вход для хука адаптации. */
export interface StoreDaySales {
  storeId: string;
  day: number;
  /** Остаток на начало дня (после утренней автоматизации). */
  stockStart: ProductNumberMap;
  /** Базовое ожидание без коэффициента адаптации и шума (может быть дробным). */
  baseInterest: ProductNumberMap;
  /** Целевой интерес после коэффициента адаптации и шума, целые единицы. */
  interest: ProductNumberMap;
  /** Фактически продано, шт. */
  sold: ProductNumberMap;
  /** Упущено из-за нехватки остатка, шт. */
  lost: ProductNumberMap;
}

export interface AutomationHookResult {
  state: GameState;
  /** Только новые события автоматизации, созданные в это утро. */
  events: AutomationEvent[];
}

export interface AdaptationHookResult {
  state: GameState;
  /** Только новые сигналы адаптации, созданные после этого дня. */
  events: AdaptationEvent[];
}

export interface DayHooks {
  /** Утренняя автоматизация: вызывается до расчёта спроса (T-13). */
  runAutomation?: (state: GameState) => AutomationHookResult;
  /** Адаптация спроса: вызывается после продаж всех магазинов (T-14). */
  applyAdaptation?: (state: GameState, sales: readonly StoreDaySales[]) => AdaptationHookResult;
}

/** Заглушки хуков для M1: ничего не меняют и не создают событий. */
export const DEFAULT_DAY_HOOKS: Required<DayHooks> = {
  runAutomation: (state) => ({ state, events: [] }),
  applyAdaptation: (state) => ({ state, events: [] }),
};

function createZeroMap(): ProductNumberMap {
  const map = {} as ProductNumberMap;
  for (const productId of PRODUCT_IDS) {
    map[productId] = 0;
  }
  return map;
}

function countByStore<T extends { storeId: string }>(events: readonly T[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const event of events) {
    counts.set(event.storeId, (counts.get(event.storeId) ?? 0) + 1);
  }
  return counts;
}

function requireStore(state: GameState, storeId: string, context: string): Store {
  const store = getStore(state, storeId);
  if (!store) {
    throw new Error(`${context}: магазин «${storeId}» не найден`);
  }
  return store;
}

export function playDay(state: GameState, hooks: DayHooks = {}): GameState {
  const day = state.day;
  const runAutomation = hooks.runAutomation ?? DEFAULT_DAY_HOOKS.runAutomation;
  const applyAdaptation = hooks.applyAdaptation ?? DEFAULT_DAY_HOOKS.applyAdaptation;

  // 1. Утро: правила автоматизации (в M1 — заглушка).
  const morning = runAutomation(state);
  let current = morning.state;
  const rng = rngFromState(current.rngState);

  const salesByStore: StoreDaySales[] = [];
  const pendingSummaries: DaySummary[] = [];

  // 2. Покупатели и продажи по каждому магазину.
  for (const { id: storeId } of current.stores) {
    const store = requireStore(current, storeId, 'playDay');
    const products = getAvailableProducts(store.format);
    const stockStart = { ...store.stock };
    const baseInterest = createZeroMap();
    const interest = createZeroMap();
    const sold = createZeroMap();
    const lost = createZeroMap();

    let unitsSold = 0;
    let lostUnits = 0;
    let lostRevenue = 0;

    for (const product of products) {
      const productId = product.id;
      const base = getBaseInterest(current, store, product, day);
      const expected = sampleInterest(base, store.demandFactor[productId], rng);
      const stock = stockStart[productId];
      const soldQty = Math.min(expected, stock);
      const lostQty = Math.max(0, expected - stock);

      baseInterest[productId] = base;
      interest[productId] = expected;
      sold[productId] = soldQty;
      lost[productId] = lostQty;

      unitsSold += soldQty;
      lostUnits += lostQty;
      lostRevenue += lostQty * store.prices[productId];
    }

    const receipts = buildReceipts(sold, rng);
    let revenue = 0;
    for (const receipt of receipts) {
      const result = sell(current, {
        storeId: store.id,
        items: receipt.items,
        customer: receipt.customer,
        source: 'simulation',
      });
      if (!result.ok) {
        // Проданные единицы не могут превышать остаток, поэтому отказ здесь
        // означал бы ошибку в расчёте спроса или в applyOperation.
        throw new Error(
          `playDay: продажа не удалась (${result.error.code}): ${result.error.message}`,
        );
      }
      current = result.value.state;
      revenue += result.value.operation.amount;
    }

    // Фиксируем состояние RNG после спроса и чеков этого магазина.
    current = { ...current, rngState: rng.getState() };

    salesByStore.push({ storeId: store.id, day, stockStart, baseInterest, interest, sold, lost });
    pendingSummaries.push({
      day,
      storeId: store.id,
      receipts: receipts.length,
      unitsSold,
      revenue,
      lostUnits,
      lostRevenue,
      automationEvents: 0,
      adaptationUpdates: 0,
    });
  }

  // 3. Адаптация спроса (в M1 — заглушка).
  const adapted = applyAdaptation(current, salesByStore);
  current = adapted.state;

  // 4. Итоги дня по каждому магазину.
  const automationCounts = countByStore(morning.events);
  const adaptationCounts = countByStore(adapted.events);
  const summaries = pendingSummaries.map((summary) => ({
    ...summary,
    automationEvents: automationCounts.get(summary.storeId) ?? 0,
    adaptationUpdates: adaptationCounts.get(summary.storeId) ?? 0,
  }));

  return {
    ...current,
    day: day + 1,
    dailyStats: [...current.dailyStats, ...summaries],
  };
}
