import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_LIMITS,
  BULK_MAX_DAYS,
  BULK_MIN_DAYS,
  CATEGORY_LABELS,
  CORRUPT_SAVE_BACKUP_PREFIX,
  DEFAULT_ADAPTATION_CONFIG,
  DOW_FACTORS,
  DOW_LABELS,
  FLAGSHIP_STORE_NAME,
  GAME_STATE_VERSION,
  getDowFactor,
  getDowIndex,
  INITIAL_CASH,
  INITIAL_DAY,
  MAX_STORES,
  MAX_TIER_BY_FORMAT,
  PRICE_FACTOR_MAX,
  PRICE_FACTOR_MIN,
  PRICE_MAX,
  PRICE_MIN,
  PRODUCT_CATALOG,
  PRODUCT_IDS,
  PRODUCTS,
  RULE_SLOTS_BY_STAGE,
  SAVE_APP_ID,
  SAVE_STORAGE_KEY,
  SAVE_VERSION,
  START_STORE_NAME,
  TRAFFIC_BY_FORMAT,
  UPGRADES,
  validateAdaptationConfig,
  validateAutomationRange,
} from '../config';
import type { AdaptationConfig } from '../types';

describe('каталог товаров', () => {
  it('содержит 9 уникальных товаров с корректными id', () => {
    expect(PRODUCTS).toHaveLength(9);
    expect(new Set(PRODUCT_IDS).size).toBe(9);
    for (const id of PRODUCT_IDS) {
      expect(PRODUCT_CATALOG[id].id).toBe(id);
    }
  });

  it('распределение по этапам: 4 в ларьке, 3 в магазине, 2 в сети', () => {
    const byTier = { 1: 0, 2: 0, 3: 0 };
    for (const product of PRODUCTS) {
      byTier[product.tier] += 1;
    }
    expect(byTier).toEqual({ 1: 4, 2: 3, 3: 2 });
  });

  it('у каждого товара положительные цены, спрос, эластичность и заполненные подписи', () => {
    for (const product of PRODUCTS) {
      expect(product.name.length).toBeGreaterThan(1);
      expect(product.icon.length).toBeGreaterThan(0);
      expect(product.cost).toBeGreaterThan(0);
      expect(Number.isInteger(product.cost)).toBe(true);
      expect(product.basePrice).toBeGreaterThan(product.cost);
      expect(Number.isInteger(product.basePrice)).toBe(true);
      expect(product.baseDemand).toBeGreaterThan(0);
      expect(product.elasticity).toBeGreaterThan(0);
      expect(CATEGORY_LABELS[product.category]).toBeTruthy();
    }
  });

  it('все категории имеют русские подписи', () => {
    expect(Object.values(CATEGORY_LABELS).every((label) => label.length > 0)).toBe(true);
    expect(Object.keys(CATEGORY_LABELS)).toHaveLength(5);
  });
});

describe('этапы и развитие', () => {
  it('трафик, доступные уровни товаров и слоты правил соответствуют плану', () => {
    expect(TRAFFIC_BY_FORMAT).toEqual({ stall: 1.0, shop: 1.8, network: 2.2 });
    expect(MAX_TIER_BY_FORMAT).toEqual({ stall: 1, shop: 2, network: 3 });
    expect(RULE_SLOTS_BY_STAGE).toEqual({ stall: 1, shop: 3, network: 6 });
    expect(MAX_STORES).toBe(3);
  });

  it('условия и стоимость апгрейдов согласованы', () => {
    expect(UPGRADES.upgrade_shop).toMatchObject({
      cost: 8000,
      requiredRevenue: 5000,
      requiredCash: 11000,
    });
    expect(UPGRADES.open_network).toMatchObject({
      cost: 18000,
      requiredRevenue: 18000,
      requiredCash: 25000,
      newStoreName: 'Магазин на углу',
    });
    expect(UPGRADES.open_store).toMatchObject({
      cost: 18000,
      requiredRevenue: 45000,
      requiredCash: 25000,
      newStoreName: 'Точка в спальном районе',
    });
    expect(UPGRADES.upgrade_shop.newStoreName).toBeUndefined();

    for (const upgrade of Object.values(UPGRADES)) {
      expect(upgrade.cost).toBeGreaterThan(0);
      expect(upgrade.requiredRevenue).toBeGreaterThan(0);
      // После оплаты в кассе должна остаться разумная подушка на закупку.
      expect(upgrade.requiredCash).toBeGreaterThan(upgrade.cost);
      expect(upgrade.title.length).toBeGreaterThan(3);
    }
  });

  it('стартовые константы и названия магазинов заполнены', () => {
    expect(INITIAL_CASH).toBe(8000);
    expect(INITIAL_DAY).toBe(1);
    expect(START_STORE_NAME).toBe('Ларёк у дома');
    expect(FLAGSHIP_STORE_NAME).toBe('Центральный магазин');
  });
});

describe('спрос и цены', () => {
  it('дни недели: 4 будних, пятница и выходные с повышенным спросом', () => {
    expect(DOW_FACTORS).toHaveLength(7);
    expect(DOW_LABELS).toHaveLength(7);
    expect(DOW_FACTORS.slice(0, 4)).toEqual([0.9, 0.9, 0.9, 0.9]);
    expect(DOW_FACTORS[4]).toBeCloseTo(1.1);
    expect(DOW_FACTORS[5]).toBeGreaterThan(1);
    expect(DOW_FACTORS[6]).toBeGreaterThan(1);
  });

  it('getDowIndex/getDowFactor циклически повторяются и устойчивы к странным значениям', () => {
    expect(getDowIndex(1)).toBe(0);
    expect(getDowIndex(5)).toBe(4);
    expect(getDowIndex(7)).toBe(6);
    expect(getDowIndex(8)).toBe(0);
    expect(getDowIndex(29)).toBe(0);
    expect(getDowFactor(1)).toBe(DOW_FACTORS[0]);
    expect(getDowFactor(6)).toBe(DOW_FACTORS[5]);
    expect(getDowFactor(1)).toBe(getDowFactor(8));
    expect(getDowFactor(1)).toBe(getDowFactor(15));

    expect(getDowIndex(0)).toBe(0);
    expect(getDowIndex(-5)).toBe(0);
    expect(getDowIndex(Number.NaN)).toBe(0);
    expect(getDowIndex(Number.POSITIVE_INFINITY)).toBe(0);
    expect(getDowIndex(2.9)).toBe(1);
    expect(getDowFactor(Number.NaN)).toBe(DOW_FACTORS[0]);
  });

  it('границы цен и множителя цены корректны', () => {
    expect(PRICE_MIN).toBe(1);
    expect(PRICE_MAX).toBe(9999);
    expect(PRICE_FACTOR_MIN).toBeGreaterThan(0);
    expect(PRICE_FACTOR_MIN).toBeLessThan(1);
    expect(PRICE_FACTOR_MAX).toBeGreaterThan(1);
  });
});

describe('автоматизация, адаптация и лимиты', () => {
  it('параметры адаптации согласованы', () => {
    const cfg = DEFAULT_ADAPTATION_CONFIG;
    expect(cfg.initial).toBe(1);
    expect(cfg.alpha).toBeCloseTo(0.3);
    expect(cfg.beta).toBeCloseTo(0.02);
    expect(cfg.min).toBeLessThan(cfg.initial);
    expect(cfg.initial).toBeLessThan(cfg.max);
    expect(cfg.alpha).toBeGreaterThan(0);
    expect(cfg.alpha).toBeLessThanOrEqual(1);
    expect(cfg.beta).toBeGreaterThanOrEqual(0);
    expect(cfg.beta).toBeLessThan(1);
  });

  it('лимиты автоматизации и массовой симуляции', () => {
    expect(AUTOMATION_LIMITS.minThreshold).toBe(0);
    expect(AUTOMATION_LIMITS.minTargetStock).toBeGreaterThan(AUTOMATION_LIMITS.minThreshold);
    expect(AUTOMATION_LIMITS.maxTargetStock).toBe(999);
    expect(BULK_MIN_DAYS).toBe(1);
    expect(BULK_MAX_DAYS).toBe(30);
  });

  it('константы сохранения стабильны и не содержат секретов', () => {
    expect(SAVE_APP_ID).toBe('ot-larka-do-seti');
    expect(SAVE_STORAGE_KEY).toBe('ot-larka-do-seti.save.v1');
    expect(SAVE_VERSION).toBe(1);
    expect(GAME_STATE_VERSION).toBe(1);
    expect(CORRUPT_SAVE_BACKUP_PREFIX).toBe('ot-larka-do-seti.save.corrupt.');
  });
});

describe('validateAutomationRange', () => {
  it('принимает корректные границы: 0 ≤ threshold < targetStock ≤ 999', () => {
    expect(validateAutomationRange(0, 1)).toEqual({ ok: true });
    expect(validateAutomationRange(3, 10)).toEqual({ ok: true });
    expect(validateAutomationRange(998, 999)).toEqual({ ok: true });
  });

  it('отклоняет threshold ≥ targetStock', () => {
    const equal = validateAutomationRange(5, 5);
    expect(equal.ok).toBe(false);
    if (!equal.ok) {
      expect(equal.message).toContain('меньше');
    }
    expect(validateAutomationRange(6, 5).ok).toBe(false);
  });

  it('отклоняет отрицательные, слишком большие и дробные значения', () => {
    expect(validateAutomationRange(-1, 5).ok).toBe(false);
    expect(validateAutomationRange(0, 0).ok).toBe(false);
    expect(validateAutomationRange(0, 1000).ok).toBe(false);
    expect(validateAutomationRange(1.5, 5).ok).toBe(false);
    expect(validateAutomationRange(0, 5.5).ok).toBe(false);
    expect(validateAutomationRange('1', 5).ok).toBe(false);
    expect(validateAutomationRange(1, Number.NaN).ok).toBe(false);
    expect(validateAutomationRange(Number.POSITIVE_INFINITY, 5).ok).toBe(false);
  });
});

describe('validateAdaptationConfig', () => {
  const base: AdaptationConfig = { ...DEFAULT_ADAPTATION_CONFIG };

  it('принимает параметры по умолчанию и граничные допустимые значения', () => {
    expect(validateAdaptationConfig(base)).toEqual({ ok: true });
    expect(validateAdaptationConfig({ ...base, alpha: 1 })).toEqual({ ok: true });
    expect(validateAdaptationConfig({ ...base, beta: 0 })).toEqual({ ok: true });
    expect(validateAdaptationConfig({ ...base, initial: base.min })).toEqual({ ok: true });
    expect(validateAdaptationConfig({ ...base, initial: base.max })).toEqual({ ok: true });
  });

  it('отклоняет alpha вне (0, 1] и beta вне [0, 1)', () => {
    expect(validateAdaptationConfig({ ...base, alpha: 0 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, alpha: -0.1 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, alpha: 1.01 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, beta: -0.01 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, beta: 1 }).ok).toBe(false);
  });

  it('отклоняет некорректные границы и initial вне [min, max]', () => {
    expect(validateAdaptationConfig({ ...base, min: 2, max: 2 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, min: 2, max: 1 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, min: 0 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, initial: 0.4 }).ok).toBe(false);
    expect(validateAdaptationConfig({ ...base, initial: 2.1 }).ok).toBe(false);
  });

  it('отклоняет NaN и бесконечности', () => {
    for (const key of ['initial', 'alpha', 'beta', 'min', 'max'] as const) {
      expect(validateAdaptationConfig({ ...base, [key]: Number.NaN }).ok).toBe(false);
      expect(validateAdaptationConfig({ ...base, [key]: Number.POSITIVE_INFINITY }).ok).toBe(false);
    }
  });
});
