import { describe, expect, it } from 'vitest';
import {
  addRule,
  removeRule,
  runAutomation,
  toggleRule,
  updateRule,
  type RuleInput,
  type RulePatch,
} from '../automation';
import { PRODUCT_CATALOG, UPGRADES } from '../config';
import { playDay } from '../day';
import { upgradeToShop } from '../expansion';
import { parseSave, stringifySave } from '../save';
import type { AutomationEvent, AutomationRule, GameState, ProductId } from '../types';
import { createTestState, createTestStore, productMap } from './fixtures';

function stall(
  stock: Partial<Record<ProductId, number>> = {},
  overrides: Partial<GameState> = {},
): GameState {
  const store = createTestStore({
    id: 'store-1',
    stock: { ...productMap(0), ...stock },
  });
  return createTestState({
    stores: [store],
    activeStoreId: 'store-1',
    ...overrides,
  });
}

function shopState(overrides: Partial<GameState> = {}): GameState {
  const store = createTestStore({ id: 'store-1', format: 'shop' });
  return createTestState({ stores: [store], activeStoreId: 'store-1', ...overrides });
}

function twoStores(overrides: Partial<GameState> = {}): GameState {
  return createTestState({
    stores: [
      createTestStore({ id: 'store-1', name: 'Первый', stock: productMap(0) }),
      createTestStore({ id: 'store-2', name: 'Второй', stock: productMap(0) }),
    ],
    activeStoreId: 'store-1',
    ...overrides,
  });
}

const waterInput: RuleInput = {
  storeId: 'store-1',
  productId: 'water',
  threshold: 5,
  targetStock: 20,
};

function addOk(state: GameState, input: RuleInput): GameState {
  const result = addRule(state, input);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return result.value.state;
}

function manualRule(overrides: Partial<AutomationRule> = {}): AutomationRule {
  return {
    id: 'rule-000001',
    storeId: 'store-1',
    productId: 'water',
    enabled: true,
    threshold: 0,
    targetStock: 10,
    createdDay: 1,
    ...overrides,
  };
}

describe('addRule', () => {
  it('создаёт правило с id из nextIds, createdDay = day и enabled = true по умолчанию', () => {
    const state = stall({}, { day: 4, nextIds: { ...createTestState().nextIds, rule: 7 } });
    const snapshot = structuredClone(state);
    const result = addRule(state, waterInput);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rule).toEqual({
      id: 'rule-000007',
      storeId: 'store-1',
      productId: 'water',
      enabled: true,
      threshold: 5,
      targetStock: 20,
      createdDay: 4,
    });
    expect(result.value.state.rules).toEqual([result.value.rule]);
    expect(result.value.state.nextIds.rule).toBe(8);
    expect(result.value.state.rules[0]).toBe(result.value.rule);
    expect(state).toEqual(snapshot);
    expect(result.value.state.operations).toBe(state.operations);
  });

  it('уважает enabled: false и добавляет к существующим правилам', () => {
    const first = addOk(stall(), waterInput);
    const second = addRule(first, {
      storeId: 'store-1',
      productId: 'bread',
      threshold: 0,
      targetStock: 10,
      enabled: false,
    });
    // На ларьке всего 1 слот, поэтому второе правило упирается в лимит.
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe('RULE_LIMIT_REACHED');

    const shop = shopState();
    const withDisabled = addRule(shop, {
      storeId: 'store-1',
      productId: 'milk',
      threshold: 2,
      targetStock: 12,
      enabled: false,
    });
    expect(withDisabled.ok).toBe(true);
    if (!withDisabled.ok) return;
    expect(withDisabled.value.rule.enabled).toBe(false);
    expect(withDisabled.value.rule.id).toBe('rule-000001');
    const next = addOk(withDisabled.value.state, waterInput);
    expect(next.rules.map((rule) => rule.id)).toEqual(['rule-000001', 'rule-000002']);
  });

  it('соблюдает лимит слотов: 1 на ларьке, 3 в магазине, 6 в сети', () => {
    const stallFirst = addOk(stall(), waterInput);
    const stallSnapshot = structuredClone(stallFirst);
    const stallSecond = addRule(stallFirst, {
      storeId: 'store-1',
      productId: 'bread',
      threshold: 1,
      targetStock: 5,
    });
    expect(stallSecond.ok).toBe(false);
    if (!stallSecond.ok) {
      expect(stallSecond.error.code).toBe('RULE_LIMIT_REACHED');
      expect(stallSecond.error.message).toBe('Доступно 1 правил на этапе «Ларёк».');
      expect(stallSecond.error.details).toEqual({ limit: 1, stage: 'stall' });
    }
    expect(stallFirst).toEqual(stallSnapshot);

    const shopWithThree = addOk(
      addOk(addOk(shopState(), waterInput), {
        storeId: 'store-1',
        productId: 'bread',
        threshold: 1,
        targetStock: 5,
      }),
      {
        storeId: 'store-1',
        productId: 'milk',
        threshold: 2,
        targetStock: 10,
      },
    );
    expect(shopWithThree.rules).toHaveLength(3);
    const shopFourth = addRule(shopWithThree, {
      storeId: 'store-1',
      productId: 'coffee',
      threshold: 1,
      targetStock: 4,
    });
    expect(shopFourth.ok).toBe(false);
    if (!shopFourth.ok) {
      expect(shopFourth.error.code).toBe('RULE_LIMIT_REACHED');
      expect(shopFourth.error.message).toBe('Доступно 3 правил на этапе «Магазин».');
      expect(shopFourth.error.details).toEqual({ limit: 3, stage: 'shop' });
    }

    const networkStore = createTestStore({ id: 'store-1', format: 'network' });
    let network = createTestState({ stores: [networkStore], activeStoreId: 'store-1' });
    const products: ProductId[] = ['water', 'bread', 'chocolate', 'chips', 'milk', 'coffee'];
    for (const productId of products) {
      network = addOk(network, { storeId: 'store-1', productId, threshold: 0, targetStock: 1 });
    }
    expect(network.rules).toHaveLength(6);
    const seventh = addRule(network, {
      storeId: 'store-1',
      productId: 'batteries',
      threshold: 0,
      targetStock: 1,
    });
    expect(seventh.ok).toBe(false);
    if (!seventh.ok) {
      expect(seventh.error.code).toBe('RULE_LIMIT_REACHED');
      expect(seventh.error.message).toBe('Доступно 6 правил на этапе «Сеть».');
    }
  });

  it('после апгрейда ларька до магазина лимит растёт до 3', () => {
    const revenueOp = {
      id: 'op-000001',
      seq: 1,
      day: 1,
      type: 'SALE' as const,
      storeId: 'store-1',
      source: 'manual' as const,
      items: [
        { productId: 'water' as const, qty: 1, unitPrice: 5000, stockBefore: 1, stockAfter: 0 },
      ],
      amount: 5000,
      cashDelta: 5000,
      cashBefore: 6000,
      cashAfter: 11000,
      customer: { name: 'Гость', avatar: '🙂' },
    };
    const start = stall(
      {},
      {
        initialCash: 6000,
        cash: 11000,
        operations: [revenueOp],
        nextIds: { operation: 2, rule: 1, automationEvent: 1, store: 2 },
      },
    );
    const withRule = addOk(start, waterInput);
    const upgraded = upgradeToShop(withRule);
    expect(upgraded.ok).toBe(true);
    if (!upgraded.ok) return;
    const after = upgraded.value.state;
    // Правило, созданное на ларьке, осталось.
    expect(after.rules).toHaveLength(1);
    const second = addOk(after, {
      storeId: 'store-1',
      productId: 'milk',
      threshold: 3,
      targetStock: 15,
    });
    const third = addOk(second, {
      storeId: 'store-1',
      productId: 'coffee',
      threshold: 1,
      targetStock: 8,
    });
    expect(third.rules).toHaveLength(3);
    const fourth = addRule(third, {
      storeId: 'store-1',
      productId: 'bread',
      threshold: 0,
      targetStock: 5,
    });
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) expect(fourth.error.code).toBe('RULE_LIMIT_REACHED');
  });

  it('отклоняет дубликат пары магазин×товар (в том числе выключенного правила)', () => {
    const shop = shopState();
    const first = addRule(shop, { ...waterInput, enabled: false });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const snapshot = structuredClone(first.value.state);
    const duplicate = addRule(first.value.state, { ...waterInput, threshold: 1, targetStock: 9 });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.error.code).toBe('RULE_DUPLICATE');
      expect(duplicate.error.message).toContain(PRODUCT_CATALOG.water.name);
      expect(duplicate.error.message).toContain('уже существует');
      expect(duplicate.error.details).toEqual({
        storeId: 'store-1',
        productId: 'water',
        ruleId: 'rule-000001',
      });
    }
    expect(first.value.state).toEqual(snapshot);

    // В другом магазине тот же товар — можно.
    const network = addOk(twoStores(), waterInput);
    const secondStoreRule = addRule(network, {
      storeId: 'store-2',
      productId: 'water',
      threshold: 2,
      targetStock: 8,
    });
    expect(secondStoreRule.ok).toBe(true);
  });

  it('отклоняет некорректные входные данные с кодом RULE_INVALID', () => {
    const state = stall();
    const cases: { input: unknown; messagePart: string }[] = [
      { input: null, messagePart: 'Не переданы параметры' },
      { input: undefined, messagePart: 'Не переданы параметры' },
      {
        input: { productId: 'water', threshold: 1, targetStock: 5 },
        messagePart: 'Не указан магазин',
      },
      {
        input: { storeId: '', productId: 'water', threshold: 1, targetStock: 5 },
        messagePart: 'Не указан магазин',
      },
      {
        input: { storeId: 'store-404', productId: 'water', threshold: 1, targetStock: 5 },
        messagePart: 'не найден',
      },
      {
        input: { storeId: 'store-1', productId: 'unicorn', threshold: 1, targetStock: 5 },
        messagePart: 'нет в каталоге',
      },
      {
        input: { storeId: 'store-1', productId: 'milk', threshold: 1, targetStock: 5 },
        messagePart: 'недоступен',
      },
      {
        input: { ...waterInput, enabled: 'yes' },
        messagePart: 'логическим значением',
      },
      { input: { ...waterInput, threshold: -1 }, messagePart: 'Порог не может быть меньше' },
      {
        input: { ...waterInput, threshold: 0, targetStock: 0 },
        messagePart: 'Целевой остаток не может быть меньше',
      },
      {
        input: { ...waterInput, threshold: 5, targetStock: 5 },
        messagePart: 'Порог должен быть меньше',
      },
      {
        input: { ...waterInput, threshold: 6, targetStock: 5 },
        messagePart: 'Порог должен быть меньше',
      },
      {
        input: { ...waterInput, targetStock: 1000 },
        messagePart: 'Целевой остаток не может быть больше',
      },
      { input: { ...waterInput, threshold: 1.5 }, messagePart: 'целыми числами' },
      { input: { ...waterInput, targetStock: 5.5 }, messagePart: 'целыми числами' },
      { input: { ...waterInput, threshold: Number.NaN }, messagePart: 'целыми числами' },
      { input: { ...waterInput, threshold: '3' }, messagePart: 'целыми числами' },
    ];
    const snapshot = structuredClone(state);
    for (const testCase of cases) {
      const result = addRule(state, testCase.input as RuleInput);
      expect(result.ok, JSON.stringify(testCase.input)).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('RULE_INVALID');
        expect(result.error.message).toContain(testCase.messagePart);
      }
    }
    expect(state).toEqual(snapshot);
    expect(state.rules).toEqual([]);
  });

  it('граничные значения диапазона: threshold = 0, targetStock = 1 и 999 допустимы', () => {
    const state = shopState();
    const first = addOk(state, {
      storeId: 'store-1',
      productId: 'water',
      threshold: 0,
      targetStock: 1,
    });
    const second = addOk(first, {
      storeId: 'store-1',
      productId: 'bread',
      threshold: 998,
      targetStock: 999,
    });
    expect(second.rules.map((rule) => [rule.threshold, rule.targetStock])).toEqual([
      [0, 1],
      [998, 999],
    ]);
  });
});

describe('updateRule', () => {
  it('меняет поля правила, сохраняя id и createdDay, иммутабельно', () => {
    const state = addOk(shopState(), { ...waterInput, threshold: 5, targetStock: 20 });
    const snapshot = structuredClone(state);
    const result = updateRule(state, 'rule-000001', {
      threshold: 7,
      targetStock: 30,
      enabled: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rule).toEqual({
      id: 'rule-000001',
      storeId: 'store-1',
      productId: 'water',
      enabled: false,
      threshold: 7,
      targetStock: 30,
      createdDay: state.rules[0]?.createdDay,
    });
    expect(result.value.state.rules).toEqual([result.value.rule]);
    expect(state).toEqual(snapshot);
    expect(result.value.state.rules[0]).not.toBe(state.rules[0]);
    expect(result.value.state.rules[0]).toBe(result.value.rule);
  });

  it('позволяет сменить товар и магазин на свободную пару', () => {
    const start = addOk(twoStores(), waterInput);
    const result = updateRule(start, 'rule-000001', { storeId: 'store-2', productId: 'bread' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rule).toMatchObject({ storeId: 'store-2', productId: 'bread' });
    expect(result.value.rule.createdDay).toBe(start.rules[0]?.createdDay);
  });

  it('возвращает то же состояние, если патч ничего не меняет', () => {
    const state = addOk(shopState(), waterInput);
    const same = updateRule(state, 'rule-000001', { threshold: 5, targetStock: 20 });
    expect(same.ok).toBe(true);
    if (!same.ok) return;
    expect(same.value.state).toBe(state);
    expect(same.value.rule).toBe(state.rules[0]);
  });

  it('отклоняет несуществующее правило и некорректный патч', () => {
    const state = addOk(shopState(), waterInput);
    const snapshot = structuredClone(state);

    const missing = updateRule(state, 'rule-999999', { threshold: 1 });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe('RULE_NOT_FOUND');
      expect(missing.error.details?.ruleId).toBe('rule-999999');
    }

    const nullPatch = updateRule(state, 'rule-000001', null as unknown as RulePatch);
    expect(nullPatch.ok).toBe(false);
    if (!nullPatch.ok) {
      expect(nullPatch.error.code).toBe('RULE_INVALID');
      expect(nullPatch.error.message).toContain('Не переданы изменения');
    }

    const badPatches: { patch: RulePatch; code: string }[] = [
      { patch: { threshold: 25 }, code: 'RULE_INVALID' },
      { patch: { targetStock: 5 }, code: 'RULE_INVALID' },
      { patch: { threshold: -1 }, code: 'RULE_INVALID' },
      { patch: { productId: 'icecream' }, code: 'RULE_INVALID' },
      { patch: { storeId: 'store-404' }, code: 'RULE_INVALID' },
      { patch: { productId: 'unicorn' as ProductId }, code: 'RULE_INVALID' },
      { patch: { enabled: 'no' as unknown as boolean }, code: 'RULE_INVALID' },
    ];
    for (const { patch, code } of badPatches) {
      const result = updateRule(state, 'rule-000001', patch);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe(code);
    }
    expect(state).toEqual(snapshot);
  });

  it('не даёт обновить правило в дубликат другой пары', () => {
    let state = addOk(shopState(), waterInput);
    state = addOk(state, {
      storeId: 'store-1',
      productId: 'bread',
      threshold: 2,
      targetStock: 10,
    });
    const result = updateRule(state, 'rule-000001', { productId: 'bread' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('RULE_DUPLICATE');
      expect(result.error.details?.ruleId).toBe('rule-000002');
    }
    // Обновление правила с теми же магазином и товаром (само на себя) не дубликат.
    const self = updateRule(state, 'rule-000001', { threshold: 3, targetStock: 12 });
    expect(self.ok).toBe(true);
  });
});

describe('toggleRule и removeRule', () => {
  it('toggleRule переключает enabled иммутабельно и отклоняет несуществующее правило', () => {
    const state = addOk(shopState(), waterInput);
    const snapshot = structuredClone(state);

    const off = toggleRule(state, 'rule-000001');
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.value.rule.enabled).toBe(false);
    expect(off.value.state.rules[0]?.enabled).toBe(false);
    expect(state).toEqual(snapshot);

    const on = toggleRule(off.value.state, 'rule-000001');
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    expect(on.value.rule.enabled).toBe(true);
    expect(on.value.state.rules[0]?.enabled).toBe(true);

    const missing = toggleRule(state, 'rule-404');
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe('RULE_NOT_FOUND');
      expect(missing.error.details?.ruleId).toBe('rule-404');
    }
    expect(state).toEqual(snapshot);
  });

  it('removeRule удаляет правило, но оставляет его операции и события автоматизации', () => {
    let state = addOk(stall(), {
      storeId: 'store-1',
      productId: 'water',
      threshold: 0,
      targetStock: 5,
    });
    state = playDay(state);
    expect(state.rules).toHaveLength(1);
    const ruleId = state.rules[0]!.id;
    const event = state.automationEvents[0];
    expect(event).toMatchObject({ ruleId, status: 'executed' });
    const autoOperation = state.operations.find(
      (operation) => operation.type === 'PURCHASE' && operation.ruleId === ruleId,
    );
    expect(autoOperation).toBeDefined();

    const snapshot = structuredClone(state);
    const removed = removeRule(state, ruleId);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.value.rule).toEqual(snapshot.rules[0]);
    expect(removed.value.state.rules).toEqual([]);
    expect(removed.value.state.operations).toEqual(snapshot.operations);
    expect(removed.value.state.automationEvents).toEqual(snapshot.automationEvents);
    expect(removed.value.state.operations).toContainEqual(
      expect.objectContaining({ ruleId, source: 'auto' }),
    );
    expect(state).toEqual(snapshot);

    // Счётчик id не переиспользуется: новое правило получает следующий номер.
    const next = addOk(removed.value.state, {
      storeId: 'store-1',
      productId: 'bread',
      threshold: 0,
      targetStock: 5,
    });
    expect(next.rules[0]?.id).toBe('rule-000002');
  });

  it('removeRule отклоняет несуществующее правило', () => {
    const state = addOk(shopState(), waterInput);
    const missing = removeRule(state, 'rule-404');
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe('RULE_NOT_FOUND');
      expect(missing.error.details?.ruleId).toBe('rule-404');
    }
    expect(state.rules).toHaveLength(1);
  });
});

describe('runAutomation: исполнение правил', () => {
  it('без правил возвращает то же состояние и пустой список событий', () => {
    const state = stall({ water: 5 });
    const result = runAutomation(state);
    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });

  it('срабатывает ровно при stock ≤ threshold и заказывает до targetStock', () => {
    const rule = manualRule({ threshold: 5, targetStock: 20 });
    const atThreshold = stall({ water: 5 }, { cash: 8000, initialCash: 8000, rules: [rule] });
    const result = runAutomation(atThreshold);
    expect(result.events).toHaveLength(1);
    const event = result.events[0] as Extract<AutomationEvent, { status: 'executed' }>;
    expect(event).toMatchObject({
      id: 'auto-000001',
      day: 1,
      ruleId: 'rule-000001',
      storeId: 'store-1',
      productId: 'water',
      status: 'executed',
      stockBefore: 5,
      stockAfter: 20,
      qty: 15,
      cost: 15 * 20,
      cashBefore: 8000,
      cashAfter: 8000 - 300,
    });
    expect(event.opId).toBe('op-000001');

    expect(result.state.cash).toBe(7700);
    expect(result.state.stores[0]?.stock.water).toBe(20);
    expect(result.state.automationEvents).toEqual([event]);
    expect(result.state.nextIds.automationEvent).toBe(2);
    expect(result.state.nextIds.operation).toBe(2);
    expect(result.state.operations).toHaveLength(1);
    const operation = result.state.operations[0];
    expect(operation).toMatchObject({
      id: 'op-000001',
      type: 'PURCHASE',
      source: 'auto',
      ruleId: 'rule-000001',
      storeId: 'store-1',
      day: 1,
      amount: 300,
      cashDelta: -300,
      cashBefore: 8000,
      cashAfter: 7700,
      items: [
        {
          productId: 'water',
          qty: 15,
          unitCost: 20,
          stockBefore: 5,
          stockAfter: 20,
        },
      ],
    });
    expect(parseSave(stringifySave(result.state)).ok).toBe(true);

    // На 1 больше порога — событие не создаётся, состояние не меняется.
    const above = stall({ water: 6 }, { rules: [rule] });
    const aboveResult = runAutomation(above);
    expect(aboveResult.state).toBe(above);
    expect(aboveResult.events).toEqual([]);
  });

  it('работает на границе stock = 0, threshold = 0, targetStock = 1', () => {
    const rule = manualRule({ threshold: 0, targetStock: 1 });
    const state = stall({ water: 0 }, { rules: [rule] });
    const result = runAutomation(state);
    expect(result.events[0]).toMatchObject({
      status: 'executed',
      stockBefore: 0,
      stockAfter: 1,
      qty: 1,
      cost: 20,
    });
    expect(result.state.stores[0]?.stock.water).toBe(1);
  });

  it('выключенное правило не исполняется', () => {
    const state = stall(
      { water: 0, bread: 0 },
      {
        rules: [
          manualRule({ enabled: false }),
          manualRule({
            id: 'rule-000002',
            productId: 'bread',
            threshold: 0,
            targetStock: 3,
            enabled: true,
          }),
        ],
      },
    );
    const result = runAutomation(state);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      ruleId: 'rule-000002',
      productId: 'bread',
      status: 'executed',
      qty: 3,
      cost: 3 * 25,
    });
    expect(result.state.stores[0]?.stock.water).toBe(0);
    expect(result.state.stores[0]?.stock.bread).toBe(3);
    expect(result.state.operations).toHaveLength(1);
  });

  it('при нехватке денег пишет skipped_insufficient_funds без операции и без изменения кассы/остатков', () => {
    const rule = manualRule({ threshold: 5, targetStock: 20 });
    const state = stall({ water: 5 }, { cash: 100, initialCash: 100, rules: [rule] });
    const result = runAutomation(state);
    expect(result.events).toHaveLength(1);
    const event = result.events[0] as Extract<
      AutomationEvent,
      { status: 'skipped_insufficient_funds' }
    >;
    expect(event).toMatchObject({
      id: 'auto-000001',
      day: 1,
      ruleId: 'rule-000001',
      storeId: 'store-1',
      productId: 'water',
      status: 'skipped_insufficient_funds',
      stockBefore: 5,
      stockAfter: 5,
      cashBefore: 100,
      cashAfter: 100,
      qty: 15,
      cost: 300,
      shortfall: 200,
    });
    expect(event).not.toHaveProperty('opId');
    expect(result.state.cash).toBe(100);
    expect(result.state.initialCash).toBe(100);
    expect(result.state.stores[0]?.stock).toEqual(state.stores[0]?.stock);
    expect(result.state.operations).toEqual([]);
    expect(result.state.automationEvents).toEqual([event]);
    expect(result.state.nextIds.automationEvent).toBe(2);
    expect(result.state.nextIds.operation).toBe(1);
    expect(parseSave(stringifySave(result.state)).ok).toBe(true);
  });

  it('порядок детерминирован: сначала createdDay, затем id; нехватка денег зависит от порядка', () => {
    const water = manualRule({
      id: 'rule-000002',
      productId: 'water',
      threshold: 0,
      targetStock: 10, // 10 × 20 = 200
      createdDay: 1,
    });
    const bread = manualRule({
      id: 'rule-000001',
      productId: 'bread',
      threshold: 0,
      targetStock: 5, // 5 × 25 = 125
      createdDay: 2,
    });
    // В массиве rule-000001 идёт первым, но createdDay у него позже.
    const state = stall(
      { water: 0, bread: 0 },
      { cash: 250, initialCash: 250, rules: [bread, water] },
    );
    const result = runAutomation(state);
    expect(result.events.map((event) => [event.ruleId, event.status])).toEqual([
      ['rule-000002', 'executed'],
      ['rule-000001', 'skipped_insufficient_funds'],
    ]);
    expect(result.events[0]).toMatchObject({
      id: 'auto-000001',
      cost: 200,
      cashBefore: 250,
      cashAfter: 50,
      opId: 'op-000001',
    });
    expect(result.events[1]).toMatchObject({
      id: 'auto-000002',
      cost: 125,
      cashBefore: 50,
      cashAfter: 50,
      shortfall: 75,
    });
    expect(result.state.cash).toBe(50);
    expect(result.state.stores[0]?.stock.water).toBe(10);
    expect(result.state.stores[0]?.stock.bread).toBe(0);
    expect(result.state.operations).toHaveLength(1);
    expect(result.state.operations[0]?.id).toBe('op-000001');
    expect(result.state.nextIds.operation).toBe(2);

    // Внутри одного createdDay порядок — по счётчику id, даже если массив перевёрнут.
    const firstSameDay = manualRule({
      id: 'rule-000001',
      productId: 'bread',
      threshold: 0,
      targetStock: 5, // 125
      createdDay: 3,
    });
    const secondSameDay = manualRule({
      id: 'rule-000002',
      productId: 'water',
      threshold: 0,
      targetStock: 10, // 200
      createdDay: 3,
    });
    const sameDay = stall(
      { water: 0, bread: 0 },
      { cash: 130, initialCash: 130, rules: [secondSameDay, firstSameDay] },
    );
    const sameDayResult = runAutomation(sameDay);
    expect(sameDayResult.events.map((event) => [event.ruleId, event.status])).toEqual([
      ['rule-000001', 'executed'],
      ['rule-000002', 'skipped_insufficient_funds'],
    ]);

    // Нестандартные id без числового счётчика сортируются лексикографически.
    const lexA = manualRule({ id: 'rule-a', productId: 'bread', threshold: 0, targetStock: 1 });
    const lexB = manualRule({ id: 'rule-b', productId: 'water', threshold: 0, targetStock: 1 });
    const lex = stall({ water: 0, bread: 0 }, { rules: [lexB, lexA] });
    expect(runAutomation(lex).events.map((event) => event.ruleId)).toEqual(['rule-a', 'rule-b']);
  });

  it('правила разных магазинов не путаются', () => {
    let state = addOk(twoStores({ cash: 1000, initialCash: 1000 }), {
      storeId: 'store-1',
      productId: 'water',
      threshold: 0,
      targetStock: 5,
    });
    state = addOk(state, {
      storeId: 'store-2',
      productId: 'bread',
      threshold: 0,
      targetStock: 4,
    });
    const result = runAutomation(state);
    expect(result.events.map((event) => [event.storeId, event.productId, event.status])).toEqual([
      ['store-1', 'water', 'executed'],
      ['store-2', 'bread', 'executed'],
    ]);
    expect(result.state.stores[0]?.stock.water).toBe(5);
    expect(result.state.stores[0]?.stock.bread).toBe(0);
    expect(result.state.stores[1]?.stock.water).toBe(0);
    expect(result.state.stores[1]?.stock.bread).toBe(4);
    expect(result.state.cash).toBe(1000 - 5 * 20 - 4 * 25);
    expect(result.state.operations.map((operation) => operation.storeId)).toEqual([
      'store-1',
      'store-2',
    ]);
  });

  it('каждое правило срабатывает не более одного раза за вызов', () => {
    const rule = manualRule({ threshold: 5, targetStock: 20 });
    const state = stall({ water: 0 }, { rules: [rule] });
    const result = runAutomation(state);
    expect(result.events).toHaveLength(1);
    expect(result.state.stores[0]?.stock.water).toBe(20);
    // Повторный вызов в тот же день: остаток 20 > порога 5 — без события.
    const again = runAutomation(result.state);
    expect(again.events).toEqual([]);
    expect(again.state).toBe(result.state);
  });

  it('пас: skipped на дне 1, затем executed на дне 2 после продаж, когда денег хватило', () => {
    const start = stall({ water: 2 }, { cash: 30, initialCash: 30, rngState: 42 });
    let state = addOk(start, {
      storeId: 'store-1',
      productId: 'water',
      threshold: 2,
      targetStock: 5,
    });

    // День 1: утро — нужно 3 шт за 60 ₽, в кассе 30 ₽ → пропуск.
    const day1 = playDay(state);
    expect(day1.automationEvents).toHaveLength(1);
    const skipped = day1.automationEvents[0];
    expect(skipped).toMatchObject({
      day: 1,
      status: 'skipped_insufficient_funds',
      stockBefore: 2,
      stockAfter: 2,
      qty: 3,
      cost: 60,
      cashBefore: 30,
      cashAfter: 30,
      shortfall: 30,
    });
    // Днём продались 2 бутылки по 35 ₽ → в кассе 100 ₽, остаток 0.
    expect(day1.operations.every((operation) => operation.type === 'SALE')).toBe(true);
    expect(day1.cash).toBe(100);
    expect(day1.stores[0]?.stock.water).toBe(0);
    expect(day1.dailyStats[0]?.automationEvents).toBe(1);

    // День 2: утро — нужно 5 шт за 100 ₽, денег ровно 100 → срабатывает.
    const day2 = playDay(day1);
    expect(day2.automationEvents).toHaveLength(2);
    const executed = day2.automationEvents[1] as Extract<AutomationEvent, { status: 'executed' }>;
    expect(executed).toMatchObject({
      day: 2,
      ruleId: 'rule-000001',
      status: 'executed',
      stockBefore: 0,
      stockAfter: 5,
      qty: 5,
      cost: 100,
      cashBefore: 100,
      cashAfter: 0,
    });
    const autoOp = day2.operations.find((operation) => operation.id === executed.opId);
    expect(autoOp).toMatchObject({
      type: 'PURCHASE',
      source: 'auto',
      ruleId: 'rule-000001',
      amount: 100,
      day: 2,
      items: [{ productId: 'water', qty: 5, stockBefore: 0, stockAfter: 5 }],
    });
    expect(day2.dailyStats[1]?.automationEvents).toBe(1);
    expect(parseSave(stringifySave(day2)).ok).toBe(true);
    state = day2;
    expect(state.day).toBe(3);
  });

  it('пас: при повреждённых правилах (нет магазина, товара или товар недоступен) бросает Error', () => {
    const missingStore = stall({}, { rules: [manualRule({ storeId: 'store-404' })] });
    expect(() => runAutomation(missingStore)).toThrow(/магазин «store-404» не найден/);

    const unknownProduct = stall(
      {},
      { rules: [manualRule({ productId: 'unicorn' as ProductId })] },
    );
    expect(() => runAutomation(unknownProduct)).toThrow(/товар «unicorn» не найден/);

    const unavailable = stall(
      {},
      { rules: [manualRule({ productId: 'milk', threshold: 0, targetStock: 1 })] },
    );
    expect(() => runAutomation(unavailable)).toThrow(
      /автозакупка не удалась \(PRODUCT_UNAVAILABLE\)/,
    );
  });

  it('активные правила из нескольких магазинов и сохранение после playDay', () => {
    const start = twoStores({ cash: 2000, initialCash: 2000, rngState: 7 });
    let state = addOk(start, {
      storeId: 'store-1',
      productId: 'water',
      threshold: 2,
      targetStock: 4,
    });
    state = addOk(state, { storeId: 'store-2', productId: 'bread', threshold: 2, targetStock: 4 });
    const next = playDay(state);
    expect(next.automationEvents).toHaveLength(2);
    expect(
      next.automationEvents.every((event) => event.day === 1 && event.status === 'executed'),
    ).toBe(true);
    expect(
      next.operations.some(
        (operation) => operation.type === 'PURCHASE' && operation.source === 'auto',
      ),
    ).toBe(true);
    expect(parseSave(stringifySave(next)).ok).toBe(true);
  });
});

describe('автоматизация и этапы: слоты и названия', () => {
  it('текст лимита использует название этапа из UPGRADES/форматов', () => {
    // Проверка, что лимит и название этапа берутся из конфига, а не зашиты в сообщении.
    expect(UPGRADES.upgrade_shop.shortTitle).toBe('Магазин');
    const state = addOk(stall(), waterInput);
    const result = addRule(state, {
      storeId: 'store-1',
      productId: 'bread',
      threshold: 0,
      targetStock: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('«Ларёк»');
  });
});
