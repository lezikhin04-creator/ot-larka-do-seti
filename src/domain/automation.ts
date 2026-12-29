import { getBusinessStage, getRuleSlots, STAGE_LABELS } from './capabilities';
import { ID_PREFIXES, PRODUCT_CATALOG, validateAutomationRange } from './config';
import { generateId, parseIdCounter } from './ids';
import { getStore } from './operations';
import { isProductAvailable, unavailableProductMessage } from './products';
import { purchase } from './purchases';
import { fail, ok } from './result';
import type {
  AutomationEvent,
  AutomationRule,
  GameState,
  ProductDef,
  ProductId,
  Result,
  Store,
} from './types';

/**
 * Автоматизация закупок: правила «когда остаток ≤ threshold, заказать до targetStock».
 *
 * Правила хранятся в state.rules и исполняются утром каждого дня в
 * детерминированном порядке (createdDay, затем id). Удаление правила не удаляет
 * его прошлые события и операции: они продолжают ссылаться на ruleId.
 */

export interface RuleInput {
  storeId: string;
  productId: ProductId;
  threshold: number;
  targetStock: number;
  /** По умолчанию true. */
  enabled?: boolean;
}

export interface RulePatch {
  storeId?: string;
  productId?: ProductId;
  enabled?: boolean;
  threshold?: number;
  targetStock?: number;
}

export interface RuleMutationSuccess {
  state: GameState;
  /** Новое, изменённое, переключённое или удалённое правило. */
  rule: AutomationRule;
}

interface ValidatedRuleFields {
  store: Store;
  product: ProductDef;
  enabled: boolean;
}

function validateRuleFields(
  state: GameState,
  fields: {
    storeId: unknown;
    productId: unknown;
    enabled: unknown;
    threshold: unknown;
    targetStock: unknown;
  },
  excludeRuleId: string | null,
): Result<ValidatedRuleFields> {
  if (typeof fields.storeId !== 'string' || fields.storeId.length === 0) {
    return fail('RULE_INVALID', 'Не указан магазин для правила автоматизации.');
  }
  const store = getStore(state, fields.storeId);
  if (!store) {
    return fail('RULE_INVALID', `Магазин «${fields.storeId}» не найден.`, {
      storeId: fields.storeId,
    });
  }

  const product =
    typeof fields.productId === 'string'
      ? PRODUCT_CATALOG[fields.productId as ProductId]
      : undefined;
  if (!product) {
    return fail('RULE_INVALID', 'Такого товара нет в каталоге.');
  }
  if (!isProductAvailable(store.format, product.id)) {
    return fail('RULE_INVALID', unavailableProductMessage(product, store.format), {
      productId: product.id,
      requiredTier: product.tier,
    });
  }

  if (typeof fields.enabled !== 'boolean') {
    return fail('RULE_INVALID', 'Признак включения правила должен быть логическим значением.');
  }

  const range = validateAutomationRange(fields.threshold, fields.targetStock);
  if (!range.ok) {
    return fail('RULE_INVALID', `Некорректные параметры правила: ${range.message}.`, {
      threshold: typeof fields.threshold === 'number' ? fields.threshold : 'NaN',
      targetStock: typeof fields.targetStock === 'number' ? fields.targetStock : 'NaN',
    });
  }

  const duplicate = state.rules.find(
    (rule) =>
      rule.id !== excludeRuleId && rule.storeId === store.id && rule.productId === product.id,
  );
  if (duplicate) {
    return fail(
      'RULE_DUPLICATE',
      `Правило для товара «${product.name}» в магазине «${store.name}» уже существует.`,
      { storeId: store.id, productId: product.id, ruleId: duplicate.id },
    );
  }

  return ok({
    store,
    product,
    enabled: fields.enabled as boolean,
  });
}

function validateRuleInput(state: GameState, input: RuleInput): Result<ValidatedRuleFields> {
  if (!input || typeof input !== 'object') {
    return fail('RULE_INVALID', 'Не переданы параметры правила автоматизации.');
  }
  return validateRuleFields(
    state,
    {
      storeId: input.storeId,
      productId: input.productId,
      enabled: input.enabled ?? true,
      threshold: input.threshold,
      targetStock: input.targetStock,
    },
    null,
  );
}

/**
 * Создаёт правило автозаказа.
 * Ошибки: `RULE_INVALID`, `RULE_DUPLICATE`, `RULE_LIMIT_REACHED`.
 */
export function addRule(state: GameState, input: RuleInput): Result<RuleMutationSuccess> {
  const validated = validateRuleInput(state, input);
  if (!validated.ok) {
    return validated;
  }
  const { store, product, enabled } = validated.value;

  const limit = getRuleSlots(state);
  if (state.rules.length >= limit) {
    const stage = getBusinessStage(state);
    return fail(
      'RULE_LIMIT_REACHED',
      `Доступно ${limit} правил на этапе «${STAGE_LABELS[stage]}».`,
      { limit, stage },
    );
  }

  const seq = state.nextIds.rule;
  const rule: AutomationRule = {
    id: generateId(ID_PREFIXES.rule, seq),
    storeId: store.id,
    productId: product.id,
    enabled,
    threshold: input.threshold,
    targetStock: input.targetStock,
    createdDay: state.day,
  };

  return ok({
    state: {
      ...state,
      rules: [...state.rules, rule],
      nextIds: { ...state.nextIds, rule: seq + 1 },
    },
    rule,
  });
}

/**
 * Меняет параметры правила (порог, цель, товар, магазин или включённость).
 * Поля id и createdDay не меняются. Ошибки: `RULE_NOT_FOUND`, `RULE_INVALID`,
 * `RULE_DUPLICATE`.
 */
export function updateRule(
  state: GameState,
  ruleId: string,
  patch: RulePatch,
): Result<RuleMutationSuccess> {
  const existing = state.rules.find((rule) => rule.id === ruleId);
  if (!existing) {
    return fail('RULE_NOT_FOUND', 'Правило автоматизации не найдено.', { ruleId });
  }
  if (!patch || typeof patch !== 'object') {
    return fail('RULE_INVALID', 'Не переданы изменения правила автоматизации.', { ruleId });
  }

  const merged = {
    storeId: patch.storeId !== undefined ? patch.storeId : existing.storeId,
    productId: patch.productId !== undefined ? patch.productId : existing.productId,
    enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
    threshold: patch.threshold !== undefined ? patch.threshold : existing.threshold,
    targetStock: patch.targetStock !== undefined ? patch.targetStock : existing.targetStock,
  };

  const validated = validateRuleFields(
    state,
    {
      storeId: merged.storeId,
      productId: merged.productId,
      enabled: merged.enabled,
      threshold: merged.threshold,
      targetStock: merged.targetStock,
    },
    existing.id,
  );
  if (!validated.ok) {
    return validated;
  }

  const { store, product, enabled } = validated.value;
  const updated: AutomationRule = {
    ...existing,
    storeId: store.id,
    productId: product.id,
    enabled,
    threshold: merged.threshold as number,
    targetStock: merged.targetStock as number,
  };

  const unchanged =
    updated.storeId === existing.storeId &&
    updated.productId === existing.productId &&
    updated.enabled === existing.enabled &&
    updated.threshold === existing.threshold &&
    updated.targetStock === existing.targetStock;
  if (unchanged) {
    return ok({ state, rule: existing });
  }

  return ok({
    state: {
      ...state,
      rules: state.rules.map((rule) => (rule.id === existing.id ? updated : rule)),
    },
    rule: updated,
  });
}

/** Включает или выключает правило. Ошибка: `RULE_NOT_FOUND`. */
export function toggleRule(state: GameState, ruleId: string): Result<RuleMutationSuccess> {
  const existing = state.rules.find((rule) => rule.id === ruleId);
  if (!existing) {
    return fail('RULE_NOT_FOUND', 'Правило автоматизации не найдено.', { ruleId });
  }
  const updated: AutomationRule = { ...existing, enabled: !existing.enabled };
  return ok({
    state: {
      ...state,
      rules: state.rules.map((rule) => (rule.id === existing.id ? updated : rule)),
    },
    rule: updated,
  });
}

/**
 * Удаляет правило. Созданные им операции и события автоматизации остаются в
 * журналах и продолжают ссылаться на удалённый ruleId. Ошибка: `RULE_NOT_FOUND`.
 */
export function removeRule(state: GameState, ruleId: string): Result<RuleMutationSuccess> {
  const existing = state.rules.find((rule) => rule.id === ruleId);
  if (!existing) {
    return fail('RULE_NOT_FOUND', 'Правило автоматизации не найдено.', { ruleId });
  }
  return ok({
    state: {
      ...state,
      rules: state.rules.filter((rule) => rule.id !== ruleId),
    },
    rule: existing,
  });
}

// ── Исполнение правил ────────────────────────────────────────────────────────

/** Сначала более старые правила (createdDay), внутри дня — по номеру id. */
function compareRulesForRun(a: AutomationRule, b: AutomationRule): number {
  if (a.createdDay !== b.createdDay) {
    return a.createdDay - b.createdDay;
  }
  const aCounter = parseIdCounter(a.id, ID_PREFIXES.rule) ?? Number.MAX_SAFE_INTEGER;
  const bCounter = parseIdCounter(b.id, ID_PREFIXES.rule) ?? Number.MAX_SAFE_INTEGER;
  if (aCounter !== bCounter) {
    return aCounter - bCounter;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Утренний прогон правил автоматизации (до продаж дня).
 *
 * Для каждого включённого правила в детерминированном порядке:
 * - если остаток > threshold — ничего не происходит (событие не пишется);
 * - иначе нужен заказ на `targetStock − остаток`; если кассы хватает —
 *   создаётся операция PURCHASE (`source: 'auto'`, `ruleId`) и событие `executed`;
 * - если денег не хватает — событие `skipped_insufficient_funds`, касса и остатки
 *   не меняются.
 *
 * За один вызов каждое правило срабатывает не более одного раза.
 */
export function runAutomation(state: GameState): {
  state: GameState;
  events: AutomationEvent[];
} {
  const ordered = state.rules.filter((rule) => rule.enabled).sort(compareRulesForRun);
  if (ordered.length === 0) {
    return { state, events: [] };
  }

  let current = state;
  const events: AutomationEvent[] = [];

  for (const rule of ordered) {
    const store = getStore(current, rule.storeId);
    if (!store) {
      throw new Error(`runAutomation: магазин «${rule.storeId}» не найден`);
    }
    const product = PRODUCT_CATALOG[rule.productId];
    if (!product) {
      throw new Error(`runAutomation: товар «${rule.productId}» не найден`);
    }

    const stockBefore = store.stock[rule.productId];
    if (stockBefore > rule.threshold) {
      continue;
    }

    const qty = rule.targetStock - stockBefore;
    const cost = qty * product.cost;
    const cashBefore = current.cash;
    const eventSeq = current.nextIds.automationEvent;
    const eventId = generateId(ID_PREFIXES.automationEvent, eventSeq);
    const base = {
      id: eventId,
      day: current.day,
      ruleId: rule.id,
      storeId: rule.storeId,
      productId: rule.productId,
      stockBefore,
      cashBefore,
      qty,
      cost,
    };

    if (cashBefore >= cost) {
      const bought = purchase(current, {
        storeId: rule.storeId,
        items: [{ productId: rule.productId, qty }],
        source: 'auto',
        ruleId: rule.id,
      });
      if (!bought.ok) {
        throw new Error(
          `runAutomation: автозакупка не удалась (${bought.error.code}): ${bought.error.message}`,
        );
      }
      current = bought.value.state;
      const event: AutomationEvent = {
        ...base,
        status: 'executed',
        stockAfter: stockBefore + qty,
        cashAfter: current.cash,
        opId: bought.value.operation.id,
      };
      current = {
        ...current,
        automationEvents: [...current.automationEvents, event],
        nextIds: { ...current.nextIds, automationEvent: eventSeq + 1 },
      };
      events.push(event);
    } else {
      const event: AutomationEvent = {
        ...base,
        status: 'skipped_insufficient_funds',
        stockAfter: stockBefore,
        cashAfter: cashBefore,
        shortfall: cost - cashBefore,
      };
      current = {
        ...current,
        automationEvents: [...current.automationEvents, event],
        nextIds: { ...current.nextIds, automationEvent: eventSeq + 1 },
      };
      events.push(event);
    }
  }

  return { state: current, events };
}
