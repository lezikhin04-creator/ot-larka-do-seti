import { describe, expect, it } from 'vitest';
import {
  GAME_STATE_VERSION,
  INITIAL_CASH,
  SAVE_APP_ID,
  SAVE_VERSION,
  START_STORE_NAME,
  SUPPLIER_NAME,
} from '../config';
import {
  createEmptySlot,
  parseSave,
  serializeSave,
  stringifySave,
  type SaveMigration,
} from '../save';
import type { GameState, ProductNumberMap, Store } from '../types';
import { basePrices, createTestState, productMap } from './fixtures';

const FIXED_DATE = new Date('2026-03-15T10:30:00.000Z');

function buildRichState(): GameState {
  const waterDemand: ProductNumberMap = productMap(1);
  waterDemand.water = 0.775;
  const store: Store = {
    id: 'store-1',
    name: START_STORE_NAME,
    format: 'stall',
    openedDay: 1,
    stock: { ...productMap(0), water: 18 },
    prices: basePrices(),
    demandFactor: waterDemand,
  };

  const base = createTestState();
  return {
    ...base,
    cash: 10670,
    initialCash: 20000,
    ownerWithdrawn: 1000,
    stores: [store],
    activeStoreId: 'store-1',
    day: 2,
    operations: [
      {
        id: 'op-000001',
        seq: 1,
        day: 1,
        type: 'PURCHASE',
        storeId: 'store-1',
        source: 'manual',
        items: [{ productId: 'water', qty: 10, unitCost: 20, stockBefore: 0, stockAfter: 10 }],
        amount: 200,
        cashDelta: -200,
        cashBefore: 20000,
        cashAfter: 19800,
        supplier: SUPPLIER_NAME,
      },
      {
        id: 'op-000002',
        seq: 2,
        day: 1,
        type: 'SALE',
        storeId: 'store-1',
        source: 'manual',
        items: [{ productId: 'water', qty: 2, unitPrice: 35, stockBefore: 10, stockAfter: 8 }],
        amount: 70,
        cashDelta: 70,
        cashBefore: 19800,
        cashAfter: 19870,
        customer: { name: 'Анна', avatar: '👩' },
      },
      {
        id: 'op-000003',
        seq: 3,
        day: 1,
        type: 'WITHDRAWAL',
        storeId: null,
        source: 'manual',
        items: [],
        amount: 1000,
        cashDelta: -1000,
        cashBefore: 19870,
        cashAfter: 18870,
        ownerDelta: 1000,
      },
      {
        id: 'op-000004',
        seq: 4,
        day: 1,
        type: 'EXPANSION',
        storeId: 'store-1',
        source: 'manual',
        items: [],
        amount: 8000,
        cashDelta: -8000,
        cashBefore: 18870,
        cashAfter: 10870,
        meta: { kind: 'upgrade_shop', title: 'Модернизировать до магазина' },
      },
      {
        id: 'op-000005',
        seq: 5,
        day: 2,
        type: 'PURCHASE',
        storeId: 'store-1',
        source: 'auto',
        ruleId: 'rule-000001',
        items: [{ productId: 'water', qty: 10, unitCost: 20, stockBefore: 8, stockAfter: 18 }],
        amount: 200,
        cashDelta: -200,
        cashBefore: 10870,
        cashAfter: 10670,
        supplier: SUPPLIER_NAME,
      },
    ],
    rules: [
      {
        id: 'rule-000001',
        storeId: 'store-1',
        productId: 'water',
        enabled: true,
        threshold: 10,
        targetStock: 18,
        createdDay: 1,
      },
      {
        id: 'rule-000002',
        storeId: 'store-1',
        productId: 'bread',
        enabled: true,
        threshold: 0,
        targetStock: 5,
        createdDay: 1,
      },
    ],
    automationEvents: [
      {
        id: 'auto-000001',
        day: 2,
        ruleId: 'rule-000001',
        storeId: 'store-1',
        productId: 'water',
        status: 'executed',
        stockBefore: 8,
        stockAfter: 18,
        cashBefore: 10870,
        cashAfter: 10670,
        qty: 10,
        cost: 200,
        opId: 'op-000005',
      },
      {
        id: 'auto-000002',
        day: 2,
        ruleId: 'rule-000002',
        storeId: 'store-1',
        productId: 'bread',
        status: 'skipped_insufficient_funds',
        stockBefore: 0,
        stockAfter: 0,
        cashBefore: 50,
        cashAfter: 50,
        qty: 5,
        cost: 125,
        shortfall: 75,
      },
    ],
    adaptationEvents: [
      {
        day: 1,
        storeId: 'store-1',
        productId: 'water',
        sold: 2,
        baseInterest: 8,
        ratio: 0.25,
        factorBefore: 1,
        factorAfter: 0.775,
        censored: false,
      },
      {
        day: 1,
        storeId: 'store-1',
        productId: 'bread',
        sold: 0,
        baseInterest: 7,
        ratio: 0,
        factorBefore: 1,
        factorAfter: 1,
        censored: true,
      },
    ],
    adaptationResets: [{ day: 3 }],
    dailyStats: [
      {
        day: 1,
        storeId: 'store-1',
        receipts: 1,
        unitsSold: 2,
        revenue: 70,
        lostUnits: 0,
        lostRevenue: 0,
        automationEvents: 1,
        adaptationUpdates: 2,
      },
    ],
    rngState: 42,
    nextIds: { operation: 6, rule: 3, automationEvent: 3, store: 2 },
  };
}

function validRaw(state: GameState = createTestState()): string {
  return stringifySave(state, { now: FIXED_DATE });
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('serializeSave / stringifySave', () => {
  it('собирает контейнер с app, version, savedAt и state', () => {
    const state = createTestState();
    const save = serializeSave(state, FIXED_DATE);
    expect(save).toEqual({
      app: SAVE_APP_ID,
      version: SAVE_VERSION,
      savedAt: FIXED_DATE.toISOString(),
      state,
    });
  });

  it('stringifySave: компактный и pretty-формат содержат один и тот же объект', () => {
    const state = createTestState();
    const compact = stringifySave(state, { now: FIXED_DATE });
    const pretty = stringifySave(state, { now: FIXED_DATE, pretty: true });

    expect(compact).not.toContain('\n');
    expect(pretty).toContain('\n  "app"');
    expect(JSON.parse(compact)).toEqual(JSON.parse(pretty));
  });

  it('createEmptySlot возвращает пустой слот с необязательным уведомлением', () => {
    expect(createEmptySlot()).toEqual({ state: null, notice: null });
    expect(createEmptySlot('Сохранение повреждено')).toEqual({
      state: null,
      notice: 'Сохранение повреждено',
    });
  });
});

describe('parseSave: успешный разбор', () => {
  it('roundtrip: parseSave(stringifySave(state)) глубоко равен state', () => {
    const state = buildRichState();
    const result = parseSave(validRaw(state));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state).toEqual(state);
      expect(result.savedAt).toBe(FIXED_DATE.toISOString());
      expect(result.migratedFrom).toBeNull();
    }
  });

  it('roundtrip через JSON.stringify/JSON.parse сохраняет данные', () => {
    const state = buildRichState();
    const raw = JSON.stringify(JSON.parse(validRaw(state)));
    const result = parseSave(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state).toEqual(state);
    }
  });

  it('не мутирует переданное состояние', () => {
    const state = buildRichState();
    const snapshot = cloneJson(state);
    stringifySave(state, { now: FIXED_DATE });
    parseSave(validRaw(state));
    expect(state).toEqual(snapshot);
  });
});

describe('parseSave: повреждённый JSON и чужие форматы', () => {
  it('невалидный JSON → INVALID_JSON с понятным сообщением', () => {
    for (const raw of ['', '{', 'не json', '{"app":', '[1,2,3,']) {
      const result = parseSave(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_JSON');
        expect(result.error.message.length).toBeGreaterThan(10);
      }
    }
  });

  it('JSON-примитивы и массивы → INVALID_FORMAT', () => {
    for (const raw of ['null', '42', '"строка"', '[]', 'true']) {
      const result = parseSave(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_FORMAT');
      }
    }
  });

  it('нет поля app → INVALID_FORMAT', () => {
    const data = JSON.parse(validRaw()) as Record<string, unknown>;
    delete data.app;
    const result = parseSave(JSON.stringify(data));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_FORMAT');
    }
  });

  it('чужой app → APP_MISMATCH', () => {
    const data = { ...JSON.parse(validRaw()), app: 'other-game' };
    const result = parseSave(JSON.stringify(data));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('APP_MISMATCH');
    }
  });

  it('некорректная версия (строка, дробь, отрицательная, отсутствует) → INVALID_FORMAT', () => {
    for (const version of ['1', 1.5, -1, null, undefined, {}, Number.MAX_SAFE_INTEGER + 1]) {
      const data: Record<string, unknown> = { ...JSON.parse(validRaw()) };
      if (version === undefined) {
        delete data.version;
      } else {
        data.version = version;
      }
      const result = parseSave(JSON.stringify(data));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_FORMAT');
      }
    }
  });

  it('версия из будущего → UNSUPPORTED_VERSION', () => {
    const data = { ...JSON.parse(validRaw()), version: SAVE_VERSION + 1 };
    const result = parseSave(JSON.stringify(data));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('UNSUPPORTED_VERSION');
      expect(result.error.message).toContain('более новой версией');
    }
  });

  it('старая версия без миграции → UNSUPPORTED_VERSION', () => {
    const data = { ...JSON.parse(validRaw()), version: 0 };
    const result = parseSave(JSON.stringify(data));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('UNSUPPORTED_VERSION');
      expect(result.error.message).toContain('версии 0');
    }
  });

  it('отсутствующий savedAt или некорректная дата → VALIDATION_FAILED', () => {
    const withoutSavedAt = JSON.parse(validRaw()) as Record<string, unknown>;
    delete withoutSavedAt.savedAt;
    const badDate = { ...JSON.parse(validRaw()), savedAt: 'вчера' };

    for (const data of [withoutSavedAt, badDate]) {
      const result = parseSave(JSON.stringify(data));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('VALIDATION_FAILED');
        expect(result.error.details?.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('parseSave: миграции', () => {
  it('применяет миграцию старой версии и сообщает migratedFrom', () => {
    const state = createTestState();
    const legacy = { ...JSON.parse(validRaw(state)), version: 0 } as Record<string, unknown>;
    // «Старый» формат без state: миграция должна собрать его заново
    // и поднять версию контейнера до актуальной.
    delete legacy.state;
    legacy.legacy = { state };

    const calls: number[] = [];
    const migrations: Record<number, SaveMigration> = {
      0: (save) => {
        calls.push(0);
        const payload = save.legacy as { state: GameState };
        const { legacy: _legacy, ...rest } = save;
        return { ...rest, version: SAVE_VERSION, state: payload.state };
      },
    };

    const result = parseSave(JSON.stringify(legacy), { migrations });
    expect(calls).toEqual([0]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.migratedFrom).toBe(0);
      expect(result.state).toEqual(state);
    }
  });

  it('миграция может обновить и вложенную версию состояния', () => {
    const legacy = { ...JSON.parse(validRaw()), version: 0 };
    const result = parseSave(JSON.stringify(legacy), {
      migrations: {
        0: (save) => ({
          ...save,
          version: SAVE_VERSION,
          state: { ...(save.state as Record<string, unknown>), version: GAME_STATE_VERSION },
        }),
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.migratedFrom).toBe(0);
    }
  });

  it('миграция с ошибкой → MIGRATION_FAILED с причиной в details', () => {
    const legacy = { ...JSON.parse(validRaw()), version: 0 };
    const result = parseSave(JSON.stringify(legacy), {
      migrations: {
        0: () => {
          throw new Error('сломано внутри');
        },
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MIGRATION_FAILED');
      expect(result.error.details).toEqual(['сломано внутри']);
    }
  });

  it('миграция, вернувшая не объект → MIGRATION_FAILED', () => {
    const legacy = { ...JSON.parse(validRaw()), version: 0 };
    const result = parseSave(JSON.stringify(legacy), {
      migrations: { 0: () => null as unknown as Record<string, unknown> },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MIGRATION_FAILED');
    }
  });

  it('после миграции данные всё равно валидируются', () => {
    const legacy = { ...JSON.parse(validRaw()), version: 0 };
    const result = parseSave(JSON.stringify(legacy), {
      migrations: { 0: (save) => ({ ...save, version: SAVE_VERSION, state: { broken: true } }) },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('parseSave: валидация состояния', () => {
  function expectInvalid(mutate: (data: Record<string, unknown>) => void, pathHint?: string) {
    const data = JSON.parse(validRaw()) as Record<string, unknown>;
    mutate(data);
    const result = parseSave(JSON.stringify(data));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_FAILED');
      if (pathHint) {
        expect(result.error.details?.some((line) => line.includes(pathHint))).toBe(true);
      }
    }
    return result;
  }

  it('отсутствующие обязательные поля состояния', () => {
    expectInvalid((data) => {
      delete data.state;
    });
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      delete state.cash;
    }, 'cash');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      delete state.stores;
    }, 'stores');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      delete state.config;
    }, 'config');
  });

  it('неверные типы и отрицательные суммы', () => {
    expectInvalid((data) => {
      (data.state as Record<string, unknown>).cash = -1;
    }, 'cash');
    expectInvalid((data) => {
      (data.state as Record<string, unknown>).cash = 10.5;
    }, 'cash');
    expectInvalid((data) => {
      (data.state as Record<string, unknown>).day = 0;
    }, 'day');
    expectInvalid((data) => {
      (data.state as Record<string, unknown>).version = 2;
    }, 'version');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      state.operations = [{ type: 'UNKNOWN' }];
    }, 'operations');
  });

  it('магазины: пустой список, больше MAX_STORES, дубли id, неверная цена/коэффициент', () => {
    expectInvalid((data) => {
      (data.state as Record<string, unknown>).stores = [];
    }, 'stores');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      const stores = state.stores as Record<string, unknown>[];
      state.stores = [...stores, ...stores, ...stores, ...stores];
    }, 'stores');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      const stores = state.stores as Record<string, unknown>[];
      const first = stores[0] as Record<string, unknown>;
      state.stores = [first, { ...first }];
    }, 'stores.1.id');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      const store = (state.stores as Record<string, unknown>[])[0] as Record<string, unknown>;
      (store.prices as Record<string, unknown>).water = 0;
    }, 'prices.water');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      const store = (state.stores as Record<string, unknown>[])[0] as Record<string, unknown>;
      (store.demandFactor as Record<string, unknown>).water = 2.5;
    }, 'demandFactor.water');
    expectInvalid((data) => {
      const state = data.state as Record<string, unknown>;
      const store = (state.stores as Record<string, unknown>[])[0] as Record<string, unknown>;
      delete (store.stock as Record<string, unknown>).water;
    }, 'stock');
  });

  it('activeStoreId должен ссылаться на существующий магазин', () => {
    expectInvalid((data) => {
      (data.state as Record<string, unknown>).activeStoreId = 'store-404';
    }, 'activeStoreId');
  });

  it('операция PURCHASE: сумма, остатки, дубли товаров, auto без ruleId', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as { state: { operations: Record<string, unknown>[] } };

    const cases: Array<[string, (op: Record<string, unknown>) => void]> = [
      ['amount', (op) => (op.amount = 999)],
      ['cashDelta', (op) => (op.cashDelta = 200)],
      ['cashAfter', (op) => (op.cashAfter = 123)],
      [
        'items.0.stockAfter',
        (op) => {
          ((op.items as Record<string, unknown>[])[0] as Record<string, unknown>).stockAfter = 99;
        },
      ],
      [
        'items.1.productId',
        (op) => {
          const items = op.items as Record<string, unknown>[];
          items.push({ ...(items[0] as Record<string, unknown>) });
        },
      ],
      ['items', (op) => (op.items = [])],
      [
        'qty',
        (op) => (((op.items as Record<string, unknown>[])[0] as Record<string, unknown>).qty = 0),
      ],
      ['ruleId', (op) => delete op.ruleId],
    ];

    for (const [hint, mutate] of cases) {
      const copy = cloneJson(raw);
      if (hint === 'ruleId') {
        mutate(copy.state.operations[4] as Record<string, unknown>);
      } else {
        mutate(copy.state.operations[0] as Record<string, unknown>);
      }
      const result = parseSave(JSON.stringify(copy));
      expect(result.ok, `ожидалась ошибка для ${hint}`).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('VALIDATION_FAILED');
        expect(result.error.details?.some((line) => line.includes(hint))).toBe(true);
      }
    }
  });

  it('операция SALE: нельзя продать больше остатка, суммы и остатки согласованы', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as { state: { operations: Record<string, unknown>[] } };

    const cases: Array<[string, (op: Record<string, unknown>) => void]> = [
      [
        'qty',
        (op) => {
          const item = (op.items as Record<string, unknown>[])[0] as Record<string, unknown>;
          item.qty = 11;
          item.stockAfter = -1;
        },
      ],
      [
        'stockAfter',
        (op) => {
          ((op.items as Record<string, unknown>[])[0] as Record<string, unknown>).stockAfter = 10;
        },
      ],
      ['amount', (op) => (op.amount = 71)],
      ['cashDelta', (op) => (op.cashDelta = 71)],
      ['cashAfter', (op) => (op.cashAfter = 1)],
      ['customer', (op) => (op.customer = { name: '', avatar: '👩' })],
    ];

    for (const [hint, mutate] of cases) {
      const copy = cloneJson(raw);
      mutate(copy.state.operations[1] as Record<string, unknown>);
      const result = parseSave(JSON.stringify(copy));
      expect(result.ok, `ожидалась ошибка для ${hint}`).toBe(false);
      if (!result.ok) {
        expect(result.error.details?.some((line) => line.includes(hint))).toBe(true);
      }
    }
  });

  it('операция WITHDRAWAL и EXPANSION: storeId, ownerDelta, cashDelta, meta', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as { state: { operations: Record<string, unknown>[] } };

    const withdrawalCases: Array<[string, (op: Record<string, unknown>) => void]> = [
      ['ownerDelta', (op) => (op.ownerDelta = 1)],
      ['cashDelta', (op) => (op.cashDelta = 1000)],
      ['storeId', (op) => (op.storeId = 'store-1')],
    ];
    for (const [hint, mutate] of withdrawalCases) {
      const copy = cloneJson(raw);
      mutate(copy.state.operations[2] as Record<string, unknown>);
      const result = parseSave(JSON.stringify(copy));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.details?.some((line) => line.includes(hint))).toBe(true);
      }
    }

    const expansionCases: Array<[string, (op: Record<string, unknown>) => void]> = [
      ['cashDelta', (op) => (op.cashDelta = 8000)],
      ['meta', (op) => (op.meta = { kind: 'unknown', title: 'x' })],
      ['storeId', (op) => (op.storeId = null)],
    ];
    for (const [hint, mutate] of expansionCases) {
      const copy = cloneJson(raw);
      mutate(copy.state.operations[3] as Record<string, unknown>);
      const result = parseSave(JSON.stringify(copy));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.details?.some((line) => line.includes(hint))).toBe(true);
      }
    }
  });

  it('операции: уникальные id и seq, ссылки на магазин', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as { state: { operations: Record<string, unknown>[] } };

    const duplicateId = cloneJson(raw);
    (duplicateId.state.operations[1] as Record<string, unknown>).id = 'op-000001';
    let result = parseSave(JSON.stringify(duplicateId));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.some((line) => line.includes('operations.1.id'))).toBe(true);
    }

    const duplicateSeq = cloneJson(raw);
    (duplicateSeq.state.operations[1] as Record<string, unknown>).seq = 1;
    result = parseSave(JSON.stringify(duplicateSeq));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.some((line) => line.includes('operations.1.seq'))).toBe(true);
    }

    const unknownStore = cloneJson(raw);
    (unknownStore.state.operations[0] as Record<string, unknown>).storeId = 'store-404';
    result = parseSave(JSON.stringify(unknownStore));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.some((line) => line.includes('operations.0.storeId'))).toBe(
        true,
      );
    }
  });

  it('правила: threshold < targetStock, границы, уникальные id, ссылка на магазин', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as { state: { rules: Record<string, unknown>[] } };

    const cases: Array<[string, (rule: Record<string, unknown>) => void]> = [
      ['threshold', (rule) => (rule.threshold = 18)],
      ['threshold', (rule) => (rule.threshold = -1)],
      ['threshold', (rule) => (rule.threshold = 0.5)],
      ['targetStock', (rule) => (rule.targetStock = 0)],
      ['targetStock', (rule) => (rule.targetStock = 1000)],
      ['storeId', (rule) => (rule.storeId = 'store-404')],
      ['productId', (rule) => (rule.productId = 'banana')],
      ['createdDay', (rule) => (rule.createdDay = 0)],
    ];

    for (const [, mutate] of cases) {
      const copy = cloneJson(raw);
      mutate(copy.state.rules[0] as Record<string, unknown>);
      const result = parseSave(JSON.stringify(copy));
      expect(result.ok).toBe(false);
    }

    const duplicate = cloneJson(raw);
    (duplicate.state.rules[1] as Record<string, unknown>).id = 'rule-000001';
    const result = parseSave(JSON.stringify(duplicate));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.some((line) => line.includes('rules.1.id'))).toBe(true);
    }
  });

  it('события автоматизации: ссылки, статусы, арифметика, уникальные id', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as {
      state: { automationEvents: Record<string, unknown>[] };
    };

    const cases: Array<[number, string, (event: Record<string, unknown>) => void]> = [
      [0, 'cashAfter', (event) => (event.cashAfter = 1)],
      [0, 'stockAfter', (event) => (event.stockAfter = 1)],
      [0, 'opId', (event) => (event.opId = 'op-404')],
      [0, 'storeId', (event) => (event.storeId = 'store-404')],
      [0, 'cost', (event) => (event.cost = 0)],
      [0, 'qty', (event) => (event.qty = 0)],
      [1, 'cashAfter', (event) => (event.cashAfter = 51)],
      [1, 'stockAfter', (event) => (event.stockAfter = 1)],
      [1, 'shortfall', (event) => (event.shortfall = 100)],
      [1, 'status', (event) => (event.status = 'unknown')],
    ];

    for (const [index, hint, mutate] of cases) {
      const copy = cloneJson(raw);
      mutate(copy.state.automationEvents[index] as Record<string, unknown>);
      const result = parseSave(JSON.stringify(copy));
      expect(result.ok, `ожидалась ошибка: событие ${index}, ${hint}`).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('VALIDATION_FAILED');
        expect(result.error.details?.some((line) => line.includes(hint))).toBe(true);
      }
    }

    const duplicate = cloneJson(raw);
    (duplicate.state.automationEvents[1] as Record<string, unknown>).id = 'auto-000001';
    const result = parseSave(JSON.stringify(duplicate));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.some((line) => line.includes('automationEvents.1.id'))).toBe(
        true,
      );
    }
  });

  it('адаптация: параметры, censored без изменения коэффициента, ссылки на магазин', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as {
      state: {
        config: { adaptation: Record<string, unknown> };
        adaptationEvents: Record<string, unknown>[];
      };
    };

    const badConfigs: Array<[string, Record<string, unknown>]> = [
      ['alpha', { alpha: 0 }],
      ['alpha', { alpha: 1.2 }],
      ['beta', { beta: 1 }],
      ['min', { min: 2 }],
      ['initial', { initial: 0.1 }],
    ];
    for (const [label, patch] of badConfigs) {
      const copy = cloneJson(raw);
      Object.assign(copy.state.config.adaptation, patch);
      const result = parseSave(JSON.stringify(copy));
      expect(result.ok, `ожидалась ошибка конфига: ${label}`).toBe(false);
      if (!result.ok) {
        expect(result.error.details?.some((line) => line.includes('config'))).toBe(true);
      }
    }

    const censoredChanged = cloneJson(raw);
    (censoredChanged.state.adaptationEvents[1] as Record<string, unknown>).factorAfter = 0.9;
    let result = parseSave(JSON.stringify(censoredChanged));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.some((line) => line.includes('factorAfter'))).toBe(true);
    }

    const unknownStore = cloneJson(raw);
    (unknownStore.state.adaptationEvents[0] as Record<string, unknown>).storeId = 'store-404';
    result = parseSave(JSON.stringify(unknownStore));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.error.details?.some((line) => line.includes('adaptationEvents.0.storeId')),
      ).toBe(true);
    }

    const badFactor = cloneJson(raw);
    (badFactor.state.adaptationEvents[0] as Record<string, unknown>).factorBefore = 5;
    result = parseSave(JSON.stringify(badFactor));
    expect(result.ok).toBe(false);
  });

  it('итоги дня: ссылка на магазин и неотрицательные числа', () => {
    const rich = buildRichState();
    const raw = JSON.parse(validRaw(rich)) as {
      state: { dailyStats: Record<string, unknown>[] };
    };

    const unknownStore = cloneJson(raw);
    (unknownStore.state.dailyStats[0] as Record<string, unknown>).storeId = 'store-404';
    let result = parseSave(JSON.stringify(unknownStore));
    expect(result.ok).toBe(false);

    const negative = cloneJson(raw);
    (negative.state.dailyStats[0] as Record<string, unknown>).revenue = -1;
    result = parseSave(JSON.stringify(negative));
    expect(result.ok).toBe(false);
  });

  it('rngState и nextIds: границы uint32 и неотрицательные счётчики', () => {
    const invalidRng = { ...JSON.parse(validRaw()), state: { ...createTestState(), rngState: -1 } };
    expect(parseSave(JSON.stringify(invalidRng)).ok).toBe(false);

    const tooBigRng = {
      ...JSON.parse(validRaw()),
      state: { ...createTestState(), rngState: 2 ** 32 },
    };
    expect(parseSave(JSON.stringify(tooBigRng)).ok).toBe(false);

    const badNextIds = {
      ...JSON.parse(validRaw()),
      state: {
        ...createTestState(),
        nextIds: { operation: -1, rule: 1, automationEvent: 1, store: 1 },
      },
    };
    expect(parseSave(JSON.stringify(badNextIds)).ok).toBe(false);
  });

  it('неизвестные лишние поля отбрасываются, а не ломают загрузку', () => {
    const data = JSON.parse(validRaw()) as Record<string, unknown>;
    data.extra = 'ignore me';
    (data.state as Record<string, unknown>).extraState = 123;
    const result = parseSave(JSON.stringify(data));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect('extra' in result.state).toBe(false);
      expect(result.state.cash).toBe(INITIAL_CASH);
    }
  });
});
