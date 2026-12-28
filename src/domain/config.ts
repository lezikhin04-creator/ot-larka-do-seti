import type {
  AdaptationConfig,
  BusinessStage,
  ExpansionKind,
  GameConfigState,
  ProductCategory,
  ProductDef,
  ProductId,
  ProductTier,
  StoreFormat,
} from './types';

/**
 * Единственный источник чисел и правил игры.
 * UI, доменные функции и тесты берут значения только отсюда.
 */

// ── Каталог товаров ──────────────────────────────────────────────────────────

export const PRODUCT_CATALOG: Record<ProductId, ProductDef> = {
  water: {
    id: 'water',
    name: 'Вода 0,5 л',
    icon: '💧',
    category: 'drinks',
    cost: 20,
    basePrice: 35,
    baseDemand: 8,
    elasticity: 1.2,
    tier: 1,
  },
  bread: {
    id: 'bread',
    name: 'Хлеб',
    icon: '🍞',
    category: 'grocery',
    cost: 25,
    basePrice: 45,
    baseDemand: 7,
    elasticity: 1.0,
    tier: 1,
  },
  chocolate: {
    id: 'chocolate',
    name: 'Шоколад',
    icon: '🍫',
    category: 'snacks',
    cost: 40,
    basePrice: 70,
    baseDemand: 4,
    elasticity: 1.4,
    tier: 1,
  },
  chips: {
    id: 'chips',
    name: 'Чипсы',
    icon: '🍟',
    category: 'snacks',
    cost: 45,
    basePrice: 80,
    baseDemand: 4,
    elasticity: 1.4,
    tier: 1,
  },
  milk: {
    id: 'milk',
    name: 'Молоко',
    icon: '🥛',
    category: 'dairy',
    cost: 35,
    basePrice: 60,
    baseDemand: 6,
    elasticity: 1.1,
    tier: 2,
  },
  coffee: {
    id: 'coffee',
    name: 'Кофе',
    icon: '☕',
    category: 'drinks',
    cost: 70,
    basePrice: 120,
    baseDemand: 4,
    elasticity: 1.5,
    tier: 2,
  },
  batteries: {
    id: 'batteries',
    name: 'Батарейки',
    icon: '🔋',
    category: 'household',
    cost: 90,
    basePrice: 150,
    baseDemand: 2,
    elasticity: 1.0,
    tier: 2,
  },
  icecream: {
    id: 'icecream',
    name: 'Мороженое',
    icon: '🍦',
    category: 'snacks',
    cost: 40,
    basePrice: 80,
    baseDemand: 5,
    elasticity: 1.4,
    tier: 3,
  },
  energy: {
    id: 'energy',
    name: 'Энергетик',
    icon: '⚡',
    category: 'drinks',
    cost: 55,
    basePrice: 100,
    baseDemand: 5,
    elasticity: 1.4,
    tier: 3,
  },
};

export const PRODUCT_IDS: readonly ProductId[] = Object.values(PRODUCT_CATALOG).map(
  (product) => product.id,
);

export const PRODUCTS: readonly ProductDef[] = Object.values(PRODUCT_CATALOG);

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  drinks: 'Напитки',
  grocery: 'Бакалея',
  snacks: 'Снеки',
  dairy: 'Молочное',
  household: 'Хозтовары',
};

/** Названия форматов магазина для текстов и интерфейса. */
export const FORMAT_LABELS: Record<StoreFormat, string> = {
  stall: 'Ларёк',
  shop: 'Магазин',
  network: 'Сеть',
};

/** Названия этапов, начиная с которых товар доступен (совпадает с tier товара). */
export const TIER_LABELS: Record<ProductTier, string> = {
  1: 'Ларёк',
  2: 'Магазин',
  3: 'Сеть',
};

// ── Этапы, форматы и развитие ────────────────────────────────────────────────

export const MAX_TIER_BY_FORMAT: Record<StoreFormat, ProductTier> = {
  stall: 1,
  shop: 2,
  network: 3,
};

export const TRAFFIC_BY_FORMAT: Record<StoreFormat, number> = {
  stall: 1.0,
  shop: 1.8,
  network: 2.2,
};

export const RULE_SLOTS_BY_STAGE: Record<BusinessStage, number> = {
  stall: 1,
  shop: 3,
  network: 6,
};

export interface UpgradeDef {
  kind: ExpansionKind;
  title: string;
  shortTitle: string;
  cost: number;
  /** Минимальная накопленная выручка (Σ SALE.amount за всё время). */
  requiredRevenue: number;
  /** Минимальная касса бизнеса до оплаты. */
  requiredCash: number;
  /** Название нового магазина (для open_network и open_store). */
  newStoreName?: string;
}

export const UPGRADES: Record<ExpansionKind, UpgradeDef> = {
  upgrade_shop: {
    kind: 'upgrade_shop',
    title: 'Модернизировать до магазина',
    shortTitle: 'Магазин',
    cost: 8000,
    requiredRevenue: 5000,
    requiredCash: 11000,
  },
  open_network: {
    kind: 'open_network',
    title: 'Открыть сеть',
    shortTitle: 'Сеть',
    cost: 18000,
    requiredRevenue: 18000,
    requiredCash: 25000,
    newStoreName: 'Магазин на углу',
  },
  open_store: {
    kind: 'open_store',
    title: 'Открыть третью точку',
    shortTitle: 'Третья точка',
    cost: 18000,
    requiredRevenue: 45000,
    requiredCash: 25000,
    newStoreName: 'Точка в спальном районе',
  },
};

export const START_STORE_NAME = 'Ларёк у дома';
export const FLAGSHIP_STORE_NAME = 'Центральный магазин';
export const MAX_STORES = 3;

export const INITIAL_CASH = 8000;
export const INITIAL_DAY = 1;
export const SUPPLIER_NAME = 'Поставщик';

// ── Спрос ────────────────────────────────────────────────────────────────────

/** День 1 — понедельник. */
export const DOW_FACTORS: readonly number[] = [0.9, 0.9, 0.9, 0.9, 1.1, 1.3, 1.3];
export const DOW_LABELS: readonly string[] = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/** Шум спроса: noise = MIN + SPREAD × (rng() + rng()) ∈ [0.75, 1.25], среднее 1.0. */
export const DEMAND_NOISE_MIN = 0.75;
export const DEMAND_NOISE_SPREAD = 0.25;

export const PRICE_FACTOR_MIN = 0.5;
export const PRICE_FACTOR_MAX = 1.6;

export const PRICE_MIN = 1;
export const PRICE_MAX = 9999;

// ── Автоматизация ────────────────────────────────────────────────────────────

export const AUTOMATION_LIMITS = {
  minThreshold: 0,
  minTargetStock: 1,
  maxTargetStock: 999,
} as const;

// ── Адаптация спроса ─────────────────────────────────────────────────────────

export const DEFAULT_ADAPTATION_CONFIG: AdaptationConfig = {
  initial: 1.0,
  alpha: 0.3,
  beta: 0.02,
  min: 0.5,
  max: 2.0,
};

export const DEFAULT_GAME_CONFIG: GameConfigState = {
  adaptation: { ...DEFAULT_ADAPTATION_CONFIG },
};

/** Сколько последних сигналов адаптации хранить в состоянии. */
export const ADAPTATION_BUFFER_LIMIT = 500;

// ── Массовая симуляция ───────────────────────────────────────────────────────

export const BULK_MIN_DAYS = 1;
export const BULK_MAX_DAYS = 30;

// ── Сохранение ───────────────────────────────────────────────────────────────

export const SAVE_APP_ID = 'ot-larka-do-seti';
export const GAME_STATE_VERSION = 1;
export const SAVE_VERSION = 1;
export const SAVE_STORAGE_KEY = 'ot-larka-do-seti.save.v1';
export const CORRUPT_SAVE_BACKUP_PREFIX = 'ot-larka-do-seti.save.corrupt.';

// ── Идентификаторы ───────────────────────────────────────────────────────────

export const ID_PREFIXES = {
  operation: 'op',
  rule: 'rule',
  automationEvent: 'auto',
  store: 'store',
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

// ── Валидация правил (общая для схемы сохранения, CRUD и тестов) ─────────────

export type ValidationResult = { ok: true } | { ok: false; message: string };

/**
 * Порог срабатывания должен быть строго меньше целевого остатка,
 * оба значения — целые в допустимых границах.
 */
export function validateAutomationRange(
  threshold: unknown,
  targetStock: unknown,
): ValidationResult {
  if (
    typeof threshold !== 'number' ||
    !Number.isInteger(threshold) ||
    typeof targetStock !== 'number' ||
    !Number.isInteger(targetStock)
  ) {
    return { ok: false, message: 'Порог и целевой остаток должны быть целыми числами' };
  }
  if (threshold < AUTOMATION_LIMITS.minThreshold) {
    return {
      ok: false,
      message: `Порог не может быть меньше ${AUTOMATION_LIMITS.minThreshold}`,
    };
  }
  if (targetStock < AUTOMATION_LIMITS.minTargetStock) {
    return {
      ok: false,
      message: `Целевой остаток не может быть меньше ${AUTOMATION_LIMITS.minTargetStock}`,
    };
  }
  if (targetStock > AUTOMATION_LIMITS.maxTargetStock) {
    return {
      ok: false,
      message: `Целевой остаток не может быть больше ${AUTOMATION_LIMITS.maxTargetStock}`,
    };
  }
  if (threshold >= targetStock) {
    return { ok: false, message: 'Порог должен быть меньше целевого остатка' };
  }
  return { ok: true };
}

/** Проверяет параметры адаптации спроса: границы, initial, alpha ∈ (0, 1], beta ∈ [0, 1). */
export function validateAdaptationConfig(config: AdaptationConfig): ValidationResult {
  const checkFinite = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

  if (
    !checkFinite(config.initial) ||
    !checkFinite(config.alpha) ||
    !checkFinite(config.beta) ||
    !checkFinite(config.min) ||
    !checkFinite(config.max)
  ) {
    return { ok: false, message: 'Все параметры адаптации должны быть конечными числами' };
  }
  if (config.min <= 0) {
    return { ok: false, message: 'min должен быть больше 0' };
  }
  if (config.min >= config.max) {
    return { ok: false, message: 'min должен быть меньше max' };
  }
  if (config.initial < config.min || config.initial > config.max) {
    return { ok: false, message: 'initial должен находиться в границах [min, max]' };
  }
  if (config.alpha <= 0 || config.alpha > 1) {
    return { ok: false, message: 'alpha должен быть в диапазоне (0, 1]' };
  }
  if (config.beta < 0 || config.beta >= 1) {
    return { ok: false, message: 'beta должен быть в диапазоне [0, 1)' };
  }
  return { ok: true };
}

// ── Вспомогательные чистые функции конфига ───────────────────────────────────

/** Индекс дня недели (0 — понедельник) для игрового дня, начиная с 1. */
export function getDowIndex(day: number): number {
  const safeDay = Number.isFinite(day) ? Math.max(1, Math.trunc(day)) : 1;
  return (safeDay - 1) % DOW_FACTORS.length;
}

export function getDowFactor(day: number): number {
  return DOW_FACTORS[getDowIndex(day)] ?? 1;
}
