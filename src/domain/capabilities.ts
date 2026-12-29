import {
  BULK_MAX_DAYS,
  FORMAT_LABELS,
  MAX_STORES,
  MAX_TIER_BY_FORMAT,
  RULE_SLOTS_BY_STAGE,
  UPGRADES,
} from './config';
import { getAvailableProducts, getTraffic } from './products';
import type { BusinessStage, ExpansionKind, GameState, ProductDef } from './types';

/**
 * Возможности этапов бизнеса в одном месте.
 *
 * Трафик, ассортимент, слоты правил и лимит массовой симуляции берутся из
 * `config.ts`; UI и доменные экшены используют эти функции, чтобы не дублировать
 * правила «какой этап что даёт».
 */

export { getAvailableProducts, getTraffic };

/** Названия этапов бизнеса для текстов и интерфейса. */
export const STAGE_LABELS: Record<BusinessStage, string> = {
  stall: FORMAT_LABELS.stall,
  shop: FORMAT_LABELS.shop,
  network: FORMAT_LABELS.network,
};

/**
 * Текущий этап бизнеса:
 * - `stall` — один ларёк;
 * - `shop` — один магазин;
 * - `network` — открыта сеть (два и более магазина или флагман формата `network`).
 */
export function getBusinessStage(state: GameState): BusinessStage {
  if (state.stores.length >= 2 || state.stores.some((store) => store.format === 'network')) {
    return 'network';
  }
  return state.stores[0]?.format === 'shop' ? 'shop' : 'stall';
}

/** Сколько правил автоматизации доступно на текущем этапе: 1 / 3 / 6. */
export function getRuleSlots(state: GameState): number {
  return RULE_SLOTS_BY_STAGE[getBusinessStage(state)];
}

/** Максимум дней за один массовый прогон. */
export function getBulkMaxDays(): number {
  return BULK_MAX_DAYS;
}

function formatTraffic(value: number): string {
  return `×${value.toFixed(1)}`;
}

function joinProductNames(products: readonly ProductDef[]): string {
  return products.map((product) => product.name).join(', ');
}

function productsOfTier(tier: number): ProductDef[] {
  return getAvailableProducts('network').filter((product) => product.tier === tier);
}

/**
 * Выгоды перехода (для панели развития и карточек этапов).
 * Числа и названия товаров собираются из конфига — тексты не расходятся с правилами.
 */
export function getStageBenefits(kind: ExpansionKind): string[] {
  const stallTraffic = formatTraffic(getTraffic('stall'));
  const shopTraffic = formatTraffic(getTraffic('shop'));
  const networkTraffic = formatTraffic(getTraffic('network'));
  const stallCount = getAvailableProducts('stall').length;
  const shopCount = getAvailableProducts('shop').length;
  const networkCount = getAvailableProducts('network').length;
  const stallSlots = RULE_SLOTS_BY_STAGE.stall;
  const shopSlots = RULE_SLOTS_BY_STAGE.shop;
  const networkSlots = RULE_SLOTS_BY_STAGE.network;

  switch (kind) {
    case 'upgrade_shop': {
      const added = productsOfTier(MAX_TIER_BY_FORMAT.stall + 1);
      return [
        `Трафик магазина ${shopTraffic} вместо ${stallTraffic}`,
        `Товаров: ${shopCount} вместо ${stallCount} — откроются ${joinProductNames(added)}`,
        `Слотов правил автоматизации: ${shopSlots} вместо ${stallSlots}`,
      ];
    }
    case 'open_network': {
      const added = productsOfTier(MAX_TIER_BY_FORMAT.shop + 1);
      const newStoreName = UPGRADES.open_network.newStoreName ?? 'Новый магазин';
      return [
        `Магазин №1 становится флагманом «Сеть»: трафик ${networkTraffic} вместо ${shopTraffic}, товаров ${networkCount} вместо ${shopCount} — откроются ${joinProductNames(added)}`,
        `Открывается магазин «${newStoreName}» формата «Магазин»: трафик ${shopTraffic}, товаров ${shopCount}`,
        `Слотов правил автоматизации: ${networkSlots} вместо ${shopSlots} — общие для всей сети`,
      ];
    }
    case 'open_store': {
      const newStoreName = UPGRADES.open_store.newStoreName ?? 'Новый магазин';
      return [
        `Открывается точка «${newStoreName}» формата «Магазин»: трафик ${shopTraffic}, товаров ${shopCount}`,
        `Точек в сети станет ${MAX_STORES} — максимум`,
      ];
    }
  }
}
