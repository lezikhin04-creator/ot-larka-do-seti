import { ADAPTATION_BUFFER_LIMIT, PRODUCT_IDS } from './config';
import { getStore } from './operations';
import { getAvailableProducts } from './products';
import type {
  AdaptationChange,
  AdaptationConfig,
  AdaptationEvent,
  AdaptationHookResult,
  GameState,
  ProductId,
  ProductNumberMap,
  Store,
  StoreDaySales,
} from './types';

/**
 * Адаптация спроса по накопленным продажам.
 *
 * Для каждого магазина и доступного товара после дня:
 *   baseInterest = baseDemand × traffic × priceFactor × dowFactor   (без f и шума)
 *   ratio        = sold / baseInterest
 *   f_new        = clamp(f + α × (ratio − f) + β × (1 − f), min, max)
 *
 * Если товар был в дефиците (на начало дня остаток 0 или lost > 0), день
 * цензурируется: коэффициент не меняется, но в журнал пишется событие с
 * `censored: true`, чтобы игрок видел, какие дни исключены из обучения.
 *
 * Журнал сигналов — кольцевой буфер на последние 500 записей. Сброс возвращает
 * все коэффициенты к initial (1.0), очищает журнал сигналов и не трогает
 * операции, кассу, остатки, правила и события автоматизации.
 */

const EPSILON = 1e-9;

function createFactorMap(value: number): ProductNumberMap {
  const map = {} as ProductNumberMap;
  for (const productId of PRODUCT_IDS) {
    map[productId] = value;
  }
  return map;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Формула шага адаптации без цензурирования (вынесена для тестов и читаемости). */
export function nextDemandFactor(factor: number, ratio: number, config: AdaptationConfig): number {
  const raw = factor + config.alpha * (ratio - factor) + config.beta * (1 - factor);
  return clamp(raw, config.min, config.max);
}

/**
 * Обновляет коэффициенты одного магазина за один прошедший день.
 * Возвращает новое состояние и только что созданные события (для DaySummary).
 */
export function updateAdaptation(
  state: GameState,
  day: number,
  storeId: string,
  daySales: StoreDaySales,
): AdaptationHookResult {
  const store = getStore(state, storeId);
  if (!store) {
    throw new Error(`updateAdaptation: магазин «${storeId}» не найден`);
  }
  const config = state.config.adaptation;
  const nextFactors: ProductNumberMap = { ...store.demandFactor };
  const newEvents: AdaptationEvent[] = [];

  for (const product of getAvailableProducts(store.format)) {
    const productId = product.id;
    const factorBefore = store.demandFactor[productId] ?? config.initial;
    const stockStart = daySales.stockStart[productId] ?? 0;
    const sold = daySales.sold[productId] ?? 0;
    const lost = daySales.lost[productId] ?? 0;
    const baseInterest = daySales.baseInterest[productId] ?? 0;
    const ratio = baseInterest > 0 ? sold / baseInterest : 0;
    const censored = stockStart <= 0 || lost > 0;
    const factorAfter = censored ? factorBefore : nextDemandFactor(factorBefore, ratio, config);

    nextFactors[productId] = factorAfter;
    newEvents.push({
      day,
      storeId,
      productId,
      sold,
      baseInterest,
      ratio,
      factorBefore,
      factorAfter,
      censored,
    });
  }

  const stores = state.stores.map((candidate) =>
    candidate.id === store.id ? { ...candidate, demandFactor: nextFactors } : candidate,
  );
  const combined = [...state.adaptationEvents, ...newEvents];
  const adaptationEvents =
    combined.length > ADAPTATION_BUFFER_LIMIT
      ? combined.slice(combined.length - ADAPTATION_BUFFER_LIMIT)
      : combined;

  return {
    state: { ...state, stores, adaptationEvents },
    events: newEvents,
  };
}

/** Хук адаптации для playDay: обновляет все магазины после продаж дня. */
export function applyAdaptation(
  state: GameState,
  sales: readonly StoreDaySales[],
): AdaptationHookResult {
  let current = state;
  const events: AdaptationEvent[] = [];
  for (const daySales of sales) {
    const updated = updateAdaptation(current, daySales.day, daySales.storeId, daySales);
    current = updated.state;
    events.push(...updated.events);
  }
  return { state: current, events };
}

/**
 * Сбрасывает накопленную адаптацию: все коэффициенты → initial (1.0),
 * журнал сигналов очищается, в adaptationResets добавляется запись { day }.
 * Операции, касса, остатки, правила и события автоматизации не меняются.
 */
export function resetAdaptation(state: GameState): GameState {
  const initial = state.config.adaptation.initial;
  const stores = state.stores.map((store) => ({
    ...store,
    demandFactor: createFactorMap(initial),
  }));
  return {
    ...state,
    stores,
    adaptationEvents: [],
    adaptationResets: [...state.adaptationResets, { day: state.day }],
  };
}

// ── Селекторы адаптации ──────────────────────────────────────────────────────

export interface AdaptationSummary {
  /** Пары магазин×товар с наибольшим ростом коэффициента (до 5). */
  topGrowth: AdaptationChange[];
  /** Пары магазин×товар с наибольшим падением коэффициента (до 5). */
  topDecline: AdaptationChange[];
  /** Все пары с ненулевым изменением за период журнала, по убыванию |delta|. */
  changes: AdaptationChange[];
  /** Число нецензурированных обновлений в журнале. */
  updates: number;
  /** Число цензурированных сигналов (дефицит) в журнале. */
  censored: number;
  resets: number;
  /** Границы периода, покрытого текущим журналом сигналов. */
  fromDay: number | null;
  toDay: number | null;
}

function pairKey(storeId: string, productId: ProductId): string {
  return `${storeId}\u0000${productId}`;
}

/**
 * Сводка адаптации: изменение коэффициентов за период текущего журнала
 * (от factorBefore первого сохранённого события до текущего значения; если
 * событий нет — от initial), топ роста и падения.
 */
export function getAdaptationSummary(state: GameState): AdaptationSummary {
  const initial = state.config.adaptation.initial;
  const firstEventByPair = new Map<string, AdaptationEvent>();
  let updates = 0;
  let censored = 0;
  for (const event of state.adaptationEvents) {
    const key = pairKey(event.storeId, event.productId);
    if (!firstEventByPair.has(key)) {
      firstEventByPair.set(key, event);
    }
    if (event.censored) censored += 1;
    else updates += 1;
  }

  const changes: AdaptationChange[] = [];
  for (const store of state.stores) {
    for (const product of getAvailableProducts(store.format)) {
      const first = firstEventByPair.get(pairKey(store.id, product.id));
      const factorBefore = first ? first.factorBefore : initial;
      const factorAfter = store.demandFactor[product.id] ?? initial;
      const delta = factorAfter - factorBefore;
      if (Math.abs(delta) > EPSILON) {
        changes.push({
          storeId: store.id,
          productId: product.id,
          factorBefore,
          factorAfter,
          delta,
        });
      }
    }
  }

  const byMagnitude = (a: AdaptationChange, b: AdaptationChange): number => {
    const diff = Math.abs(b.delta) - Math.abs(a.delta);
    if (diff !== 0) return diff;
    if (a.storeId !== b.storeId) return a.storeId < b.storeId ? -1 : 1;
    return a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0;
  };

  const topGrowth = changes
    .filter((change) => change.delta > 0)
    .sort(byMagnitude)
    .slice(0, 5);
  const topDecline = changes
    .filter((change) => change.delta < 0)
    .sort(byMagnitude)
    .slice(0, 5);

  const firstDay = state.adaptationEvents[0]?.day ?? null;
  const lastDay = state.adaptationEvents[state.adaptationEvents.length - 1]?.day ?? null;

  return {
    topGrowth,
    topDecline,
    changes: [...changes].sort(byMagnitude),
    updates,
    censored,
    resets: state.adaptationResets.length,
    fromDay: firstDay,
    toDay: lastDay,
  };
}

export interface AdaptationSeriesPoint {
  day: number;
  factor: number;
}

/**
 * Ряд коэффициента по дням для графика: стартовая точка (день 0, initial),
 * затем factorAfter каждого события пары магазин×товар в хронологическом порядке.
 */
export function getAdaptationSeries(
  state: GameState,
  storeId: string,
  productId: ProductId,
): AdaptationSeriesPoint[] {
  const initial = state.config.adaptation.initial;
  const points: AdaptationSeriesPoint[] = [{ day: 0, factor: initial }];
  for (const event of state.adaptationEvents) {
    if (event.storeId !== storeId || event.productId !== productId) continue;
    points.push({ day: event.day, factor: event.factorAfter });
  }
  return points;
}

/** Последний сигнал адаптации по паре магазин×товар или null. */
export function getLastSignal(
  state: GameState,
  storeId: string,
  productId: ProductId,
): AdaptationEvent | null {
  for (let index = state.adaptationEvents.length - 1; index >= 0; index -= 1) {
    const event = state.adaptationEvents[index];
    if (event && event.storeId === storeId && event.productId === productId) {
      return event;
    }
  }
  return null;
}

/** Удобный реэкспорт типа магазина для UI-кода, работающего с адаптацией. */
export type { Store };
