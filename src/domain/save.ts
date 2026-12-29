import { z } from 'zod';
import {
  AUTOMATION_LIMITS,
  DEFAULT_ADAPTATION_CONFIG,
  GAME_STATE_VERSION,
  MAX_STORES,
  PRICE_MAX,
  PRICE_MIN,
  PRODUCT_IDS,
  SAVE_APP_ID,
  SAVE_VERSION,
  validateAdaptationConfig,
  validateAutomationRange,
} from './config';
import { UINT32_MAX } from './rng';
import type { GameState, ProductId } from './types';

/**
 * Сохранение и загрузка состояния игры.
 *
 * Формат файла:
 *   { app: 'ot-larka-do-seti', version: 1, savedAt: ISO-строка, state: GameState }
 *
 * Здесь только чистые функции (без localStorage и DOM): их используют
 * адаптер хранилища, экспорт/импорт и тесты.
 */

// ── Примитивы схемы ──────────────────────────────────────────────────────────

const PRODUCT_ID_VALUES = [...PRODUCT_IDS] as [ProductId, ...ProductId[]];

const productIdSchema = z.enum(PRODUCT_ID_VALUES);
const nonEmptyString = z.string().min(1);
const nonNegativeInt = z.number().int().min(0);
const positiveInt = z.number().int().min(1);
const priceSchema = z.number().int().min(PRICE_MIN).max(PRICE_MAX);
const factorSchema = z
  .number()
  .min(DEFAULT_ADAPTATION_CONFIG.min)
  .max(DEFAULT_ADAPTATION_CONFIG.max);
const nonNegativeNumber = z.number().min(0);
const positiveNumber = z.number().positive();

interface ProductNumberMapSchema {
  readonly [key: string]: z.ZodNumber;
}

function productNumberMap(valueSchema: z.ZodNumber) {
  const shape: Record<ProductId, z.ZodNumber> = {} as Record<ProductId, z.ZodNumber>;
  for (const id of PRODUCT_IDS) {
    shape[id] = valueSchema;
  }
  return z.object(shape as ProductNumberMapSchema as Record<ProductId, z.ZodNumber>);
}

// ── Операции ─────────────────────────────────────────────────────────────────

const purchaseItemSchema = z.object({
  productId: productIdSchema,
  qty: positiveInt,
  unitCost: positiveInt,
  stockBefore: nonNegativeInt,
  stockAfter: nonNegativeInt,
});

const saleItemSchema = z.object({
  productId: productIdSchema,
  qty: positiveInt,
  unitPrice: positiveInt,
  stockBefore: nonNegativeInt,
  stockAfter: nonNegativeInt,
});

const operationCoreShape = {
  id: nonEmptyString,
  seq: nonNegativeInt,
  day: positiveInt,
  amount: positiveInt,
  cashDelta: z.number().int(),
  cashBefore: nonNegativeInt,
  cashAfter: nonNegativeInt,
};

const purchaseOperationSchema = z.object({
  ...operationCoreShape,
  type: z.literal('PURCHASE'),
  storeId: nonEmptyString,
  source: z.enum(['manual', 'auto']),
  items: z.array(purchaseItemSchema).min(1),
  supplier: nonEmptyString,
  ruleId: nonEmptyString.optional(),
});

const saleOperationSchema = z.object({
  ...operationCoreShape,
  type: z.literal('SALE'),
  storeId: nonEmptyString,
  source: z.enum(['manual', 'simulation']),
  items: z.array(saleItemSchema).min(1),
  customer: z.object({ name: nonEmptyString, avatar: nonEmptyString }),
});

const withdrawalOperationSchema = z.object({
  ...operationCoreShape,
  type: z.literal('WITHDRAWAL'),
  storeId: z.null(),
  source: z.literal('manual'),
  items: z.tuple([]),
  ownerDelta: positiveInt,
});

const expansionOperationSchema = z.object({
  ...operationCoreShape,
  type: z.literal('EXPANSION'),
  storeId: nonEmptyString,
  source: z.literal('manual'),
  items: z.tuple([]),
  meta: z.object({
    kind: z.enum(['upgrade_shop', 'open_network', 'open_store']),
    title: nonEmptyString,
  }),
});

type ParsedOperation = z.infer<
  | typeof purchaseOperationSchema
  | typeof saleOperationSchema
  | typeof withdrawalOperationSchema
  | typeof expansionOperationSchema
>;

function addIssue(ctx: z.RefinementCtx, path: PropertyKey[], message: string): void {
  ctx.addIssue({ code: 'custom', message, path });
}

function checkNoDuplicateProducts(
  items: readonly { productId: ProductId }[],
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<ProductId>();
  items.forEach((item, index) => {
    if (seen.has(item.productId)) {
      addIssue(ctx, ['items', index, 'productId'], 'Товар повторяется в одной операции');
    }
    seen.add(item.productId);
  });
}

const operationSchema = z
  .discriminatedUnion('type', [
    purchaseOperationSchema,
    saleOperationSchema,
    withdrawalOperationSchema,
    expansionOperationSchema,
  ])
  .superRefine((op: ParsedOperation, ctx) => {
    // Общий инвариант: касса после = касса до + изменение.
    if (op.cashAfter !== op.cashBefore + op.cashDelta) {
      addIssue(ctx, ['cashAfter'], 'cashAfter должен быть равен cashBefore + cashDelta');
    }

    switch (op.type) {
      case 'PURCHASE': {
        checkNoDuplicateProducts(op.items, ctx);
        let total = 0;
        op.items.forEach((item, index) => {
          total += item.qty * item.unitCost;
          if (item.stockAfter !== item.stockBefore + item.qty) {
            addIssue(
              ctx,
              ['items', index, 'stockAfter'],
              'После поставки остаток должен увеличиться на количество',
            );
          }
        });
        if (total !== op.amount) {
          addIssue(ctx, ['amount'], 'Сумма поставки не равна сумме по позициям');
        }
        if (op.cashDelta !== -op.amount) {
          addIssue(ctx, ['cashDelta'], 'Поставка должна уменьшать кассу на сумму закупки');
        }
        if (op.source === 'auto' && !op.ruleId) {
          addIssue(ctx, ['ruleId'], 'Автоматическая поставка должна ссылаться на правило');
        }
        break;
      }
      case 'SALE': {
        checkNoDuplicateProducts(op.items, ctx);
        let total = 0;
        op.items.forEach((item, index) => {
          total += item.qty * item.unitPrice;
          if (item.qty > item.stockBefore) {
            addIssue(ctx, ['items', index, 'qty'], 'Нельзя продать больше, чем было в остатке');
          }
          if (item.stockAfter !== item.stockBefore - item.qty) {
            addIssue(
              ctx,
              ['items', index, 'stockAfter'],
              'После продажи остаток должен уменьшиться на количество',
            );
          }
        });
        if (total !== op.amount) {
          addIssue(ctx, ['amount'], 'Сумма продажи не равна сумме по позициям');
        }
        if (op.cashDelta !== op.amount) {
          addIssue(ctx, ['cashDelta'], 'Продажа должна увеличивать кассу на сумму чека');
        }
        if (op.cashAfter !== op.cashBefore + op.amount) {
          addIssue(ctx, ['cashAfter'], 'После продажи касса должна вырасти на сумму чека');
        }
        break;
      }
      case 'WITHDRAWAL': {
        if (op.cashDelta !== -op.amount) {
          addIssue(ctx, ['cashDelta'], 'Вывод должен уменьшать кассу на сумму вывода');
        }
        if (op.ownerDelta !== op.amount) {
          addIssue(ctx, ['ownerDelta'], 'ownerDelta должен совпадать с суммой вывода');
        }
        break;
      }
      case 'EXPANSION': {
        if (op.cashDelta !== -op.amount) {
          addIssue(ctx, ['cashDelta'], 'Развитие должно уменьшать кассу на стоимость этапа');
        }
        break;
      }
    }
  });

// ── Автоматизация ────────────────────────────────────────────────────────────

const ruleSchema = z
  .object({
    id: nonEmptyString,
    storeId: nonEmptyString,
    productId: productIdSchema,
    enabled: z.boolean(),
    threshold: z.number().int().min(AUTOMATION_LIMITS.minThreshold),
    targetStock: z
      .number()
      .int()
      .min(AUTOMATION_LIMITS.minTargetStock)
      .max(AUTOMATION_LIMITS.maxTargetStock),
    createdDay: positiveInt,
  })
  .superRefine((rule, ctx) => {
    const range = validateAutomationRange(rule.threshold, rule.targetStock);
    if (!range.ok) {
      addIssue(ctx, ['threshold'], range.message);
    }
  });

const automationEventBaseShape = {
  id: nonEmptyString,
  day: positiveInt,
  ruleId: nonEmptyString,
  storeId: nonEmptyString,
  productId: productIdSchema,
  stockBefore: nonNegativeInt,
  stockAfter: nonNegativeInt,
  cashBefore: nonNegativeInt,
  cashAfter: nonNegativeInt,
  qty: positiveInt,
  cost: positiveInt,
};

const automationExecutedSchema = z.object({
  ...automationEventBaseShape,
  status: z.literal('executed'),
  opId: nonEmptyString,
});

const automationSkippedSchema = z.object({
  ...automationEventBaseShape,
  status: z.literal('skipped_insufficient_funds'),
  shortfall: positiveInt,
});

const automationEventSchema = z
  .discriminatedUnion('status', [automationExecutedSchema, automationSkippedSchema])
  .superRefine((event, ctx) => {
    if (event.status === 'executed') {
      if (event.cashAfter !== event.cashBefore - event.cost) {
        addIssue(
          ctx,
          ['cashAfter'],
          'Сработавшее правило должно уменьшить кассу на стоимость заказа',
        );
      }
      if (event.stockAfter !== event.stockBefore + event.qty) {
        addIssue(ctx, ['stockAfter'], 'Сработавшее правило должно увеличить остаток на qty');
      }
      return;
    }
    if (event.cashAfter !== event.cashBefore) {
      addIssue(ctx, ['cashAfter'], 'Пропуск правила не должен менять кассу');
    }
    if (event.stockAfter !== event.stockBefore) {
      addIssue(ctx, ['stockAfter'], 'Пропуск правила не должен менять остаток');
    }
    if (event.shortfall !== event.cost - event.cashBefore) {
      addIssue(ctx, ['shortfall'], 'shortfall должен быть равен cost − cashBefore');
    }
  });

// ── Адаптация ────────────────────────────────────────────────────────────────

const adaptationConfigSchema = z
  .object({
    initial: z.number(),
    alpha: z.number(),
    beta: z.number(),
    min: z.number(),
    max: z.number(),
  })
  .superRefine((cfg, ctx) => {
    const result = validateAdaptationConfig(cfg);
    if (!result.ok) {
      addIssue(ctx, ['config'], result.message);
    }
  });

const adaptationEventSchema = z
  .object({
    day: positiveInt,
    storeId: nonEmptyString,
    productId: productIdSchema,
    sold: nonNegativeInt,
    baseInterest: positiveNumber,
    ratio: nonNegativeNumber,
    factorBefore: factorSchema,
    factorAfter: factorSchema,
    censored: z.boolean(),
  })
  .superRefine((event, ctx) => {
    if (event.censored && event.factorAfter !== event.factorBefore) {
      addIssue(ctx, ['factorAfter'], 'Цензурированное событие не должно менять коэффициент');
    }
  });

// ── Магазины, итоги дня, состояние ───────────────────────────────────────────

const storeSchema = z.object({
  id: nonEmptyString,
  name: nonEmptyString,
  format: z.enum(['stall', 'shop', 'network']),
  openedDay: positiveInt,
  stock: productNumberMap(nonNegativeInt),
  prices: productNumberMap(priceSchema),
  demandFactor: productNumberMap(factorSchema),
});

const daySummarySchema = z.object({
  day: positiveInt,
  storeId: nonEmptyString,
  receipts: nonNegativeInt,
  unitsSold: nonNegativeInt,
  revenue: nonNegativeInt,
  lostUnits: nonNegativeInt,
  lostRevenue: nonNegativeInt,
  automationEvents: nonNegativeInt,
  adaptationUpdates: nonNegativeInt,
  adaptationChanges: z
    .array(
      z.object({
        storeId: nonEmptyString,
        productId: z.enum(PRODUCT_ID_VALUES),
        factorBefore: factorSchema,
        factorAfter: factorSchema,
        delta: z.number().finite(),
      }),
    )
    .optional(),
});

const nullableMilestoneDay = positiveInt.nullable();

const nextIdsSchema = z.object({
  operation: nonNegativeInt,
  rule: nonNegativeInt,
  automationEvent: nonNegativeInt,
  store: nonNegativeInt,
});

const baseGameStateSchema = z.object({
  version: z.literal(GAME_STATE_VERSION),
  createdAt: nonEmptyString,
  day: positiveInt,
  cash: nonNegativeInt,
  initialCash: nonNegativeInt,
  ownerWithdrawn: nonNegativeInt,
  stores: z.array(storeSchema).min(1).max(MAX_STORES),
  activeStoreId: nonEmptyString,
  operations: z.array(operationSchema),
  rules: z.array(ruleSchema),
  automationEvents: z.array(automationEventSchema),
  adaptationEvents: z.array(adaptationEventSchema),
  adaptationResets: z.array(z.object({ day: positiveInt })),
  dailyStats: z.array(daySummarySchema),
  milestones: z.object({
    shopDay: nullableMilestoneDay,
    networkDay: nullableMilestoneDay,
    thirdStoreDay: nullableMilestoneDay,
  }),
  config: z.object({ adaptation: adaptationConfigSchema }),
  rngState: z.number().int().min(0).max(UINT32_MAX),
  nextIds: nextIdsSchema,
  onboarding: z.object({ dismissed: z.boolean() }),
});

const gameStateSchema = baseGameStateSchema.superRefine((state, ctx) => {
  const storeIds = new Set<string>();
  state.stores.forEach((store, index) => {
    if (storeIds.has(store.id)) {
      addIssue(ctx, ['stores', index, 'id'], `Магазин с id «${store.id}» повторяется`);
    }
    storeIds.add(store.id);
  });

  if (!storeIds.has(state.activeStoreId)) {
    addIssue(ctx, ['activeStoreId'], 'Активный магазин отсутствует в списке магазинов');
  }

  const operationIds = new Set<string>();
  const operationSeqs = new Set<number>();
  state.operations.forEach((op, index) => {
    if (operationIds.has(op.id)) {
      addIssue(ctx, ['operations', index, 'id'], `Операция с id «${op.id}» повторяется`);
    }
    operationIds.add(op.id);
    if (operationSeqs.has(op.seq)) {
      addIssue(ctx, ['operations', index, 'seq'], `Порядковый номер ${op.seq} повторяется`);
    }
    operationSeqs.add(op.seq);
    if (op.storeId !== null && !storeIds.has(op.storeId)) {
      addIssue(ctx, ['operations', index, 'storeId'], `Операция ссылается на неизвестный магазин`);
    }
  });

  const ruleIds = new Set<string>();
  state.rules.forEach((rule, index) => {
    if (ruleIds.has(rule.id)) {
      addIssue(ctx, ['rules', index, 'id'], `Правило с id «${rule.id}» повторяется`);
    }
    ruleIds.add(rule.id);
    if (!storeIds.has(rule.storeId)) {
      addIssue(ctx, ['rules', index, 'storeId'], 'Правило ссылается на неизвестный магазин');
    }
  });

  const eventIds = new Set<string>();
  state.automationEvents.forEach((event, index) => {
    if (eventIds.has(event.id)) {
      addIssue(ctx, ['automationEvents', index, 'id'], `Событие с id «${event.id}» повторяется`);
    }
    eventIds.add(event.id);
    if (!storeIds.has(event.storeId)) {
      addIssue(
        ctx,
        ['automationEvents', index, 'storeId'],
        'Событие автоматизации ссылается на неизвестный магазин',
      );
    }
    if (event.status === 'executed' && !operationIds.has(event.opId)) {
      addIssue(
        ctx,
        ['automationEvents', index, 'opId'],
        'Событие автоматизации ссылается на несуществующую операцию',
      );
    }
  });

  state.adaptationEvents.forEach((event, index) => {
    if (!storeIds.has(event.storeId)) {
      addIssue(
        ctx,
        ['adaptationEvents', index, 'storeId'],
        'Событие адаптации ссылается на неизвестный магазин',
      );
    }
  });

  state.dailyStats.forEach((summary, index) => {
    if (!storeIds.has(summary.storeId)) {
      addIssue(ctx, ['dailyStats', index, 'storeId'], 'Итог дня ссылается на неизвестный магазин');
    }
    summary.adaptationChanges?.forEach((change, changeIndex) => {
      if (change.storeId !== summary.storeId) {
        addIssue(
          ctx,
          ['dailyStats', index, 'adaptationChanges', changeIndex, 'storeId'],
          'Изменение адаптации относится к другому магазину',
        );
      }
      const delta = change.factorAfter - change.factorBefore;
      if (Math.abs(change.delta - delta) > 1e-9) {
        addIssue(
          ctx,
          ['dailyStats', index, 'adaptationChanges', changeIndex, 'delta'],
          'delta должен быть равен factorAfter − factorBefore',
        );
      }
    });
  });
});

// ── Контейнер сохранения, версии и миграции ──────────────────────────────────

export interface PersistedSave {
  app: typeof SAVE_APP_ID;
  version: typeof SAVE_VERSION;
  savedAt: string;
  state: GameState;
}

/** Пустой слот сохранения: игры нет, сообщение для игрока (если есть). */
export interface EmptySlot {
  state: null;
  notice: string | null;
}

/**
 * Возвращает пустой слот. Используется, когда сохранения ещё нет или оно
 * повреждено: приложение стартует новую игру и при необходимости показывает notice.
 */
export function createEmptySlot(notice: string | null = null): EmptySlot {
  return { state: null, notice };
}

const persistedSaveSchema = z
  .object({
    app: z.literal(SAVE_APP_ID),
    version: z.literal(SAVE_VERSION),
    savedAt: nonEmptyString,
    state: gameStateSchema,
  })
  .superRefine((save, ctx) => {
    if (Number.isNaN(Date.parse(save.savedAt))) {
      addIssue(ctx, ['savedAt'], 'savedAt должен быть корректной датой ISO');
    }
  });

/** Преобразование сохранения со старой версии `v` в версию `v + 1`. */
export type SaveMigration = (save: Record<string, unknown>) => Record<string, unknown>;

/**
 * Реестр миграций: ключ — версия, из которой преобразуем.
 * Сейчас формат v1 первый, поэтому реестр пуст. Пример будущей миграции:
 *   1: (save) => ({ ...save, version: 2, state: migrateV1ToV2(save.state) })
 */
export const SAVE_MIGRATIONS: Readonly<Record<number, SaveMigration>> = Object.freeze({});

export interface ParseSaveOptions {
  /** Подменить реестр миграций (используется в тестах). */
  migrations?: Readonly<Record<number, SaveMigration>>;
}

export type SaveErrorCode =
  | 'INVALID_JSON'
  | 'INVALID_FORMAT'
  | 'APP_MISMATCH'
  | 'UNSUPPORTED_VERSION'
  | 'MIGRATION_FAILED'
  | 'VALIDATION_FAILED';

export interface SaveError {
  code: SaveErrorCode;
  /** Сообщение для игрока (по-русски). */
  message: string;
  /** Технические детали (пути полей, причины) — для отладки. */
  details?: string[];
}

export type ParseSaveResult =
  | { ok: true; state: GameState; savedAt: string; migratedFrom: number | null }
  | { ok: false; error: SaveError };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatZodIssues(error: z.ZodError, limit = 6): string[] {
  const details = error.issues.slice(0, limit).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.map(String).join('.') : '(корень)';
    return `${path}: ${issue.message}`;
  });
  if (error.issues.length > limit) {
    details.push(`…и ещё ${error.issues.length - limit} ошибк(и)`);
  }
  return details;
}

function fail(code: SaveErrorCode, message: string, details?: string[]): ParseSaveResult {
  return { ok: false, error: details ? { code, message, details } : { code, message } };
}

/**
 * Собирает объект сохранения (без сериализации).
 * `now` можно передать для детерминированных тестов.
 */
export function serializeSave(state: GameState, now: Date = new Date()): PersistedSave {
  return {
    app: SAVE_APP_ID,
    version: SAVE_VERSION,
    savedAt: now.toISOString(),
    state,
  };
}

export interface StringifySaveOptions {
  now?: Date;
  /** true — с отступами (для экспорта человеку), false — компактно (для localStorage). */
  pretty?: boolean;
}

export function stringifySave(state: GameState, options: StringifySaveOptions = {}): string {
  const save = serializeSave(state, options.now);
  return JSON.stringify(save, null, options.pretty ? 2 : undefined);
}

/**
 * Разбирает и валидирует сохранение (JSON-строку).
 * Никогда не бросает исключение: любая проблема возвращается как SaveError.
 */
export function parseSave(raw: string, options: ParseSaveOptions = {}): ParseSaveResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fail('INVALID_JSON', 'Не удалось прочитать сохранение: файл повреждён или это не JSON.');
  }

  if (!isPlainObject(data)) {
    return fail('INVALID_FORMAT', 'Файл не похож на сохранение игры: ожидался объект.');
  }

  if (!('app' in data)) {
    return fail(
      'INVALID_FORMAT',
      'Файл не похож на сохранение игры: нет идентификатора приложения.',
    );
  }
  if (data.app !== SAVE_APP_ID) {
    return fail('APP_MISMATCH', 'Это сохранение от другого приложения и не подходит к игре.');
  }

  const rawVersion = data.version;
  if (
    typeof rawVersion !== 'number' ||
    !Number.isInteger(rawVersion) ||
    rawVersion < 0 ||
    rawVersion > Number.MAX_SAFE_INTEGER
  ) {
    return fail('INVALID_FORMAT', 'Файл не похож на сохранение игры: некорректная версия.');
  }

  if (rawVersion > SAVE_VERSION) {
    return fail(
      'UNSUPPORTED_VERSION',
      `Сохранение создано более новой версией игры (версия ${rawVersion}, поддерживается ${SAVE_VERSION}). Обновите игру.`,
    );
  }

  let working: Record<string, unknown> = data;
  const migrations = options.migrations ?? SAVE_MIGRATIONS;
  const migratedFrom = rawVersion < SAVE_VERSION ? rawVersion : null;

  for (let version = rawVersion; version < SAVE_VERSION; version += 1) {
    const migrate = migrations[version];
    if (!migrate) {
      return fail(
        'UNSUPPORTED_VERSION',
        `Не удалось открыть сохранение версии ${version}: для неё нет преобразования в актуальный формат.`,
      );
    }
    let migrated: unknown;
    try {
      migrated = migrate(working);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return fail('MIGRATION_FAILED', `Не удалось преобразовать сохранение версии ${version}.`, [
        reason,
      ]);
    }
    if (!isPlainObject(migrated)) {
      return fail(
        'MIGRATION_FAILED',
        `Преобразование сохранения версии ${version} вернуло не объект.`,
      );
    }
    working = migrated;
  }

  const parsed = persistedSaveSchema.safeParse(working);
  if (!parsed.success) {
    return fail(
      'VALIDATION_FAILED',
      'Сохранение повреждено: данные не соответствуют формату игры.',
      formatZodIssues(parsed.error),
    );
  }

  return {
    ok: true,
    state: parsed.data.state,
    savedAt: parsed.data.savedAt,
    migratedFrom,
  };
}
