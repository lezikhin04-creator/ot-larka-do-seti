import {
  DEMAND_NOISE_MIN,
  DEMAND_NOISE_SPREAD,
  getDowFactor,
  PRICE_FACTOR_MAX,
  PRICE_FACTOR_MIN,
} from './config';
import { getTraffic } from './products';
import { stochasticRound, type Rng } from './rng';
import type { GameState, ProductDef, Store } from './types';

/**
 * Модель спроса: сколько единиц товара покупатели готовы купить за день.
 *
 *   baseInterest = baseDemand × traffic(format) × priceFactor × dowFactor
 *   priceFactor  = clamp((price / basePrice)^(−elasticity), 0.5, 1.6)
 *   noise        = 0.75 + 0.25 × (rng() + rng())            ∈ [0.75, 1.25]
 *   interest     = stochasticRound(baseInterest × demandFactor × noise)
 *
 * `baseInterest` не зависит от коэффициента адаптации и шума — это «честное»
 * ожидание, с которым адаптация сравнивает фактические продажи.
 */

/** Ценовой коэффициент спроса: чем выше цена к базовой, тем ниже интерес. */
export function getPriceFactor(product: ProductDef, price: number): number {
  if (!Number.isFinite(price) || price <= 0) {
    // Некорректная цена не должна давать NaN: трактуем как самую низкую.
    return PRICE_FACTOR_MAX;
  }
  const raw = (price / product.basePrice) ** -product.elasticity;
  return Math.min(PRICE_FACTOR_MAX, Math.max(PRICE_FACTOR_MIN, raw));
}

/**
 * Базовое ожидание спроса без коэффициента адаптации и шума (может быть дробным).
 * `state` входит в сигнатуру как контекст для будущих модификаторов спроса.
 */
export function getBaseInterest(
  _state: GameState,
  store: Store,
  product: ProductDef,
  day: number,
): number {
  return (
    product.baseDemand *
    getTraffic(store.format) *
    getPriceFactor(product, store.prices[product.id]) *
    getDowFactor(day)
  );
}

/** Дневной шум спроса: сумма двух равномерных величин, среднее 1.0, диапазон [0.75, 1.25]. */
export function getDemandNoise(rng: Rng): number {
  return DEMAND_NOISE_MIN + DEMAND_NOISE_SPREAD * (rng.next() + rng.next());
}

/**
 * Целевой интерес на день в целых единицах: базовое ожидание × коэффициент
 * адаптации × шум, затем стохастическое округление (без систематического смещения).
 * Неположительное ожидание или коэффициент дают 0 без обращения к RNG.
 */
export function sampleInterest(baseInterest: number, demandFactor: number, rng: Rng): number {
  if (!(baseInterest > 0) || !(demandFactor > 0)) {
    return 0;
  }
  const expected = baseInterest * demandFactor * getDemandNoise(rng);
  return stochasticRound(expected, rng);
}
