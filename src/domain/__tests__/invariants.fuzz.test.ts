import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nextDemandFactor, resetAdaptation } from '../adaptation';
import { addRule, toggleRule } from '../automation';
import { playDays } from '../bulk';
import { getBusinessStage, getRuleSlots } from '../capabilities';
import {
  ADAPTATION_BUFFER_LIMIT,
  AUTOMATION_LIMITS,
  BULK_MAX_DAYS,
  BULK_MIN_DAYS,
  DEFAULT_ADAPTATION_CONFIG,
  FLAGSHIP_STORE_NAME,
  ID_PREFIXES,
  MAX_STORES,
  PRICE_MAX,
  PRICE_MIN,
  PRODUCT_CATALOG,
  PRODUCT_IDS,
  RULE_SLOTS_BY_STAGE,
  SUPPLIER_NAME,
  UPGRADES,
} from '../config';
import type { UpgradeDef } from '../config';
import { playDay } from '../day';
import { openNetwork, openThirdStore, upgradeToShop } from '../expansion';
import { generateId } from '../ids';
import { createNewGame } from '../newGame';
import { setPrice } from '../prices';
import { getAvailableProducts, isProductAvailable } from '../products';
import { purchase } from '../purchases';
import { getReconciliation } from '../reconciliation';
import type { Reconciliation } from '../reconciliation';
import { createRng } from '../rng';
import { parseSave, stringifySave } from '../save';
import { sell } from '../sales';
import type {
  AdaptationChange,
  BulkReport,
  ExpansionKind,
  GameState,
  Milestones,
  NextIds,
  Operation,
  ProductDef,
  ProductId,
  ProductNumberMap,
  Store,
} from '../types';
import { withdraw } from '../withdrawals';

/**
 * Fuzz-тест инвариантов учёта (T-18).
 *
 * Каждый прогон — новая игра со случайным seed и 80 случайных команд
 * (закупка, продажа, вывод, правило автоматизации, переключение правила,
 * изменение цены, день, массовый прогон, сброс адаптации, попытки развития).
 * После каждого шага проверяются инварианты раздела 3.3 плана:
 *  1) касса = начальная касса + Σ cashDelta операций, касса ≥ 0;
 *  2) закупка: amount = Σ qty·unitCost, cashDelta = −amount, остатки растут;
 *  3) продажа: amount = Σ qty·unitPrice, cashDelta = +amount, остатки тают, ≥ 0;
 *  4) отказ продажи/покупки/действия не меняет состояние (всё или ничего);
 *  5) нехватка денег — отказ без операции и без изменения остатков;
 *  6) ownerWithdrawn = Σ WITHDRAWAL.amount, вывод не привязан к магазину;
 *  7) остатки магазинов = Σ движений журнала (покупки − продажи);
 *  8) цепочка cashBefore/cashAfter, seq и id операций;
 *  9) автоматизация: executed ↔ PURCHASE (auto, ruleId, opId), skipped не меняет состояние;
 * 10) адаптация: коэффициенты в границах, формула, цензурирование, буфер, сброс;
 * 11) итоги дней и события согласованы с журналом; правила в лимитах этапа.
 *
 * В конце: getReconciliation на 5 случайных периодах (для бизнеса и каждого
 * магазина) — overallOk = true и все расхождения нулевые; сохранение и
 * восстановление состояния проходят схему без потерь.
 *
 * Воспроизведение упавшего прогона: в сообщении fast-check печатает seed и path;
 * запустите `FC_SEED=<seed> npm test -- invariants.fuzz` (при необходимости
 * добавьте `FC_PATH=<path>`, чтобы повторить ровно тот же пример).
 * `FC_VERBOSE=1` включает подробный лог генерации, `FC_STATS=1` — сводку
 * покрытия (сколько раз достигнуты этапы и сработали механизмы).
 */

const FIXED_DATE = new Date('2026-01-05T09:00:00.000Z');
const NUM_RUNS = 100;
const STEPS_PER_RUN = 80;
const MAX_FUZZ_DAY = 180;
const EPSILON = 1e-9;
const RATIO_EPSILON = 1e-12;

// ── Вспомогательные проверки ─────────────────────────────────────────────────

function check(condition: unknown, context: string, message: string): asserts condition {
  if (!condition) {
    throw new Error(`${context}: ${message}`);
  }
}

function checkNumbers(
  a: number,
  b: number,
  context: string,
  label: string,
  epsilon = RATIO_EPSILON,
): void {
  check(Math.abs(a - b) <= epsilon, context, `${label}: ${a} ≠ ${b} (допуск ${epsilon})`);
}

function pairKey(storeId: string, productId: string): string {
  return `${storeId}\u0000${productId}`;
}

function dayKey(storeId: string, day: number): string {
  return `${storeId}\u0000${day}`;
}

function sameNumberMap(a: ProductNumberMap, b: ProductNumberMap): boolean {
  for (const productId of PRODUCT_IDS) {
    if (a[productId] !== b[productId]) return false;
  }
  return true;
}

// ── Снимок верхнего уровня состояния ─────────────────────────────────────────

interface Snapshot {
  day: number;
  cash: number;
  ownerWithdrawn: number;
  activeStoreId: string;
  rngState: number;
  operations: GameState['operations'];
  stores: GameState['stores'];
  rules: GameState['rules'];
  automationEvents: GameState['automationEvents'];
  adaptationEvents: GameState['adaptationEvents'];
  dailyStats: GameState['dailyStats'];
  adaptationResets: GameState['adaptationResets'];
  milestones: Milestones;
  nextIds: NextIds;
}

function snapshot(state: GameState): Snapshot {
  return {
    day: state.day,
    cash: state.cash,
    ownerWithdrawn: state.ownerWithdrawn,
    activeStoreId: state.activeStoreId,
    rngState: state.rngState,
    operations: state.operations,
    stores: state.stores,
    rules: state.rules,
    automationEvents: state.automationEvents,
    adaptationEvents: state.adaptationEvents,
    dailyStats: state.dailyStats,
    adaptationResets: state.adaptationResets,
    milestones: state.milestones,
    nextIds: state.nextIds,
  };
}

/** Отказ обязан вернуть разрешённый код и не тронуть состояние (принцип «всё или ничего»). */
function expectUnchangedOnFailure(
  state: GameState,
  before: Snapshot,
  context: string,
  errorCode: string,
  allowed: readonly string[],
): void {
  check(
    allowed.includes(errorCode),
    context,
    `неожиданный код отказа «${errorCode}»; ожидался один из: ${allowed.join(', ')}`,
  );
  const after = snapshot(state);
  check(after.day === before.day, context, 'отказ изменил день');
  check(after.cash === before.cash, context, 'отказ изменил кассу');
  check(after.ownerWithdrawn === before.ownerWithdrawn, context, 'отказ изменил вывод владельцу');
  check(after.activeStoreId === before.activeStoreId, context, 'отказ изменил активный магазин');
  check(after.rngState === before.rngState, context, 'отказ изменил RNG');
  check(after.operations === before.operations, context, 'отказ изменил журнал операций');
  check(after.stores === before.stores, context, 'отказ изменил магазины');
  check(after.rules === before.rules, context, 'отказ изменил правила автоматизации');
  check(
    after.automationEvents === before.automationEvents,
    context,
    'отказ изменил события автоматизации',
  );
  check(
    after.adaptationEvents === before.adaptationEvents,
    context,
    'отказ изменил журнал адаптации',
  );
  check(after.dailyStats === before.dailyStats, context, 'отказ изменил итоги дней');
  check(
    after.adaptationResets === before.adaptationResets,
    context,
    'отказ изменил журнал сбросов адаптации',
  );
  check(after.milestones === before.milestones, context, 'отказ изменил вехи развития');
  check(after.nextIds === before.nextIds, context, 'отказ изменил счётчики id');
}

// ── Проверка инвариантов состояния ───────────────────────────────────────────

function assertInvariants(state: GameState, context: string): void {
  const cfg = state.config.adaptation;
  const defaults = DEFAULT_ADAPTATION_CONFIG;

  // Конфигурация и базовые поля.
  check(
    cfg.initial === defaults.initial &&
      cfg.alpha === defaults.alpha &&
      cfg.beta === defaults.beta &&
      cfg.min === defaults.min &&
      cfg.max === defaults.max,
    context,
    'конфигурация адаптации разошлась с DEFAULT_ADAPTATION_CONFIG',
  );
  check(
    Number.isSafeInteger(state.day) && state.day >= 1,
    context,
    `день игры некорректен: ${state.day}`,
  );
  check(
    Number.isSafeInteger(state.cash) && state.cash >= 0,
    context,
    `касса некорректна: ${state.cash}`,
  );
  check(
    Number.isSafeInteger(state.initialCash) && state.initialCash >= 0,
    context,
    `initialCash некорректен: ${state.initialCash}`,
  );
  check(
    Number.isSafeInteger(state.ownerWithdrawn) && state.ownerWithdrawn >= 0,
    context,
    `ownerWithdrawn некорректен: ${state.ownerWithdrawn}`,
  );
  check(
    Number.isInteger(state.rngState) && state.rngState >= 0 && state.rngState <= 0xffff_ffff,
    context,
    `rngState вне uint32: ${state.rngState}`,
  );

  // Магазины.
  check(
    state.stores.length >= 1 && state.stores.length <= MAX_STORES,
    context,
    `магазинов ${state.stores.length}, допустимо 1…${MAX_STORES}`,
  );
  const storeById = new Map<string, Store>();
  state.stores.forEach((store, index) => {
    const sc = `${context} / магазин ${store.id}`;
    check(
      store.id === generateId(ID_PREFIXES.store, index + 1),
      sc,
      `id магазина не совпадает с порядковым номером ${index + 1}`,
    );
    check(!storeById.has(store.id), context, `дублируется id магазина ${store.id}`);
    storeById.set(store.id, store);
    check(
      store.format === 'stall' || store.format === 'shop' || store.format === 'network',
      sc,
      `неизвестный формат ${String(store.format)}`,
    );
    check(
      Number.isInteger(store.openedDay) && store.openedDay >= 1 && store.openedDay <= state.day,
      sc,
      `openedDay=${store.openedDay} вне 1…${state.day}`,
    );
    for (const productId of PRODUCT_IDS) {
      const stock = store.stock[productId];
      check(
        Number.isSafeInteger(stock) && stock >= 0,
        sc,
        `остаток ${productId}=${stock} некорректен`,
      );
      if (!isProductAvailable(store.format, productId)) {
        check(stock === 0, sc, `недоступный товару ${productId} остаток ${stock} должен быть 0`);
      }
      const price = store.prices[productId];
      check(
        Number.isInteger(price) && price >= PRICE_MIN && price <= PRICE_MAX,
        sc,
        `цена ${productId}=${price} вне ${PRICE_MIN}…${PRICE_MAX}`,
      );
      const factor = store.demandFactor[productId];
      check(
        Number.isFinite(factor) && factor >= cfg.min && factor <= cfg.max,
        sc,
        `коэффициент ${productId}=${factor} вне ${cfg.min}…${cfg.max}`,
      );
    }
  });
  check(
    storeById.has(state.activeStoreId),
    context,
    `активный магазин ${state.activeStoreId} не найден`,
  );

  // Этап, форматы и вехи развития согласованы между собой.
  const first = state.stores[0]!;
  check(first.openedDay === 1, context, 'первый магазин должен быть открыт в день 1');
  const stage = getBusinessStage(state);
  if (stage === 'stall') {
    check(
      state.stores.length === 1 && first.format === 'stall',
      context,
      'этап «ларёк» подразумевает ровно один магазин формата stall',
    );
  } else if (stage === 'shop') {
    check(
      state.stores.length === 1 && first.format === 'shop',
      context,
      'этап «магазин» подразумевает ровно один магазин формата shop',
    );
  } else {
    check(
      first.format === 'network' && first.name === FLAGSHIP_STORE_NAME,
      context,
      `флагман сети должен быть формата network с именем «${FLAGSHIP_STORE_NAME}»`,
    );
    check(
      state.stores.length >= 2 && state.stores.length <= MAX_STORES,
      context,
      `в сети ${state.stores.length} магазинов`,
    );
    state.stores.slice(1).forEach((store, index) => {
      check(
        store.format === 'shop',
        context,
        `магазин ${store.id} в сети должен быть формата shop`,
      );
      const expectedName =
        index === 0 ? UPGRADES.open_network.newStoreName : UPGRADES.open_store.newStoreName;
      check(
        store.name === expectedName,
        context,
        `магазин ${store.id} называется «${store.name}», ожидалось «${expectedName}»`,
      );
    });
  }

  const { shopDay, networkDay, thirdStoreDay } = state.milestones;
  check(
    (shopDay !== null) === (first.format !== 'stall'),
    context,
    'shopDay должен быть заполнен ровно тогда, когда ларёк модернизирован',
  );
  check(
    (networkDay !== null) === (stage === 'network'),
    context,
    'networkDay должен быть заполнен ровно тогда, когда открыта сеть',
  );
  check(
    (thirdStoreDay !== null) === (state.stores.length === 3),
    context,
    'thirdStoreDay должен быть заполнен ровно тогда, когда открыта третья точка',
  );
  for (const [label, value] of [
    ['shopDay', shopDay],
    ['networkDay', networkDay],
    ['thirdStoreDay', thirdStoreDay],
  ] as const) {
    if (value !== null) {
      check(
        Number.isInteger(value) && value >= 1 && value <= state.day,
        context,
        `${label}=${value} вне 1…${state.day}`,
      );
    }
  }
  if (shopDay !== null && networkDay !== null) {
    check(shopDay <= networkDay, context, `shopDay=${shopDay} позже networkDay=${networkDay}`);
  }
  if (networkDay !== null && thirdStoreDay !== null) {
    check(
      networkDay <= thirdStoreDay,
      context,
      `networkDay=${networkDay} позже thirdStoreDay=${thirdStoreDay}`,
    );
  }

  // Правила автоматизации.
  const slotLimit = RULE_SLOTS_BY_STAGE[stage];
  check(
    getRuleSlots(state) === slotLimit,
    context,
    'getRuleSlots не совпадает с RULE_SLOTS_BY_STAGE',
  );
  check(
    state.rules.length <= slotLimit,
    context,
    `правил ${state.rules.length} больше лимита этапа ${slotLimit}`,
  );
  const ruleIds = new Set<string>();
  const rulePairs = new Set<string>();
  state.rules.forEach((rule, index) => {
    const rc = `${context} / правило ${rule.id}`;
    check(
      rule.id === generateId(ID_PREFIXES.rule, index + 1),
      rc,
      `id правила не совпадает с порядковым номером ${index + 1}`,
    );
    check(!ruleIds.has(rule.id), context, `дублируется id правила ${rule.id}`);
    ruleIds.add(rule.id);
    const pair = pairKey(rule.storeId, rule.productId);
    check(!rulePairs.has(pair), rc, `повторное правило для ${rule.storeId}/${rule.productId}`);
    rulePairs.add(pair);
    const store = storeById.get(rule.storeId);
    check(store !== undefined, rc, `магазин ${rule.storeId} не найден`);
    check(
      isProductAvailable(store.format, rule.productId),
      rc,
      `товар ${rule.productId} недоступен в формате ${store.format}`,
    );
    check(typeof rule.enabled === 'boolean', rc, 'enabled должен быть boolean');
    check(
      Number.isInteger(rule.threshold) && rule.threshold >= AUTOMATION_LIMITS.minThreshold,
      rc,
      `порог ${rule.threshold} вне допустимого диапазона`,
    );
    check(
      Number.isInteger(rule.targetStock) &&
        rule.targetStock >= AUTOMATION_LIMITS.minTargetStock &&
        rule.targetStock <= AUTOMATION_LIMITS.maxTargetStock,
      rc,
      `целевой остаток ${rule.targetStock} вне допустимого диапазона`,
    );
    check(
      rule.threshold < rule.targetStock,
      rc,
      `порог ${rule.threshold} должен быть меньше целевого остатка ${rule.targetStock}`,
    );
    check(
      Number.isInteger(rule.createdDay) && rule.createdDay >= 1 && rule.createdDay <= state.day,
      rc,
      `createdDay=${rule.createdDay} вне 1…${state.day}`,
    );
  });

  // Журнал операций: цепочка кассы, остатки, суммы, владелец.
  let cash = state.initialCash;
  let owner = 0;
  let previousDay = 0;
  const stockLedger = new Map<string, number>();
  const operationsById = new Map<string, Operation>();
  const simulationSales = new Map<string, { revenue: number; units: number; receipts: number }>();

  state.operations.forEach((operation, index) => {
    const oc = `${context} / операция ${operation.id}`;
    const expectedId = generateId(ID_PREFIXES.operation, index + 1);
    check(operation.id === expectedId, oc, `id операции должен быть ${expectedId}`);
    check(operation.seq === index + 1, oc, `seq=${operation.seq}, ожидался ${index + 1}`);
    check(!operationsById.has(operation.id), oc, 'дублируется id операции');
    operationsById.set(operation.id, operation);
    check(
      Number.isInteger(operation.day) && operation.day >= 1 && operation.day <= state.day,
      oc,
      `день ${operation.day} вне 1…${state.day}`,
    );
    check(
      operation.day >= previousDay,
      oc,
      `день ${operation.day} меньше дня предыдущей операции ${previousDay}`,
    );
    previousDay = operation.day;

    check(
      operation.cashBefore === cash,
      oc,
      `cashBefore=${operation.cashBefore}, ожидалось ${cash}`,
    );
    check(
      operation.cashAfter === operation.cashBefore + operation.cashDelta,
      oc,
      `cashAfter=${operation.cashAfter} ≠ cashBefore + cashDelta = ${operation.cashBefore + operation.cashDelta}`,
    );
    check(operation.cashAfter >= 0, oc, `cashAfter=${operation.cashAfter} отрицательна`);
    check(
      Number.isSafeInteger(operation.cashDelta),
      oc,
      `cashDelta=${operation.cashDelta} не целое`,
    );
    cash = operation.cashAfter;

    const store = operation.storeId === null ? undefined : storeById.get(operation.storeId);

    switch (operation.type) {
      case 'PURCHASE': {
        check(store !== undefined, oc, `магазин ${String(operation.storeId)} не найден`);
        check(operation.items.length > 0, oc, 'закупка без позиций');
        check(
          operation.source === 'manual' || operation.source === 'auto',
          oc,
          `недопустимый источник закупки ${String(operation.source)}`,
        );
        if (operation.source === 'auto') {
          check(
            typeof operation.ruleId === 'string' && ruleIds.has(operation.ruleId),
            oc,
            `автозакупка ссылается на неизвестное правило ${String(operation.ruleId)}`,
          );
        } else {
          check(operation.ruleId === undefined, oc, 'ручная закупка не должна содержать ruleId');
        }
        check(
          operation.supplier === SUPPLIER_NAME,
          oc,
          `поставщик «${operation.supplier}» вместо «${SUPPLIER_NAME}»`,
        );
        let amount = 0;
        const seen = new Set<ProductId>();
        for (const item of operation.items) {
          const product = PRODUCT_CATALOG[item.productId] as ProductDef | undefined;
          check(product !== undefined, oc, `неизвестный товар ${String(item.productId)}`);
          check(
            isProductAvailable(store.format, item.productId),
            oc,
            `товар ${item.productId} недоступен в формате ${store.format}`,
          );
          check(!seen.has(item.productId), oc, `товар ${item.productId} повторяется в закупке`);
          seen.add(item.productId);
          check(
            Number.isSafeInteger(item.qty) && item.qty > 0,
            oc,
            `количество ${item.productId}=${item.qty} некорректно`,
          );
          check(
            item.unitCost === product.cost,
            oc,
            `закупочная цена ${item.productId}=${item.unitCost}, ожидалось ${product.cost}`,
          );
          const key = pairKey(operation.storeId, item.productId);
          const currentStock = stockLedger.get(key) ?? 0;
          check(
            item.stockBefore === currentStock,
            oc,
            `${item.productId}: stockBefore=${item.stockBefore}, ожидалось ${currentStock}`,
          );
          check(
            item.stockAfter === currentStock + item.qty,
            oc,
            `${item.productId}: stockAfter=${item.stockAfter}, ожидалось ${currentStock + item.qty}`,
          );
          stockLedger.set(key, item.stockAfter);
          amount += item.qty * item.unitCost;
        }
        check(
          operation.amount === amount,
          oc,
          `amount=${operation.amount} ≠ Σ qty·unitCost=${amount}`,
        );
        check(operation.cashDelta === -amount, oc, `cashDelta=${operation.cashDelta} ≠ −${amount}`);
        break;
      }
      case 'SALE': {
        check(store !== undefined, oc, `магазин ${String(operation.storeId)} не найден`);
        check(operation.items.length > 0, oc, 'продажа без позиций');
        check(
          operation.source === 'manual' || operation.source === 'simulation',
          oc,
          `недопустимый источник продажи ${String(operation.source)}`,
        );
        check(
          typeof operation.customer?.name === 'string' && operation.customer.name.length > 0,
          oc,
          'у продажи нет имени покупателя',
        );
        check(
          typeof operation.customer?.avatar === 'string' && operation.customer.avatar.length > 0,
          oc,
          'у покупателя нет аватара',
        );
        let amount = 0;
        let units = 0;
        const seen = new Set<ProductId>();
        for (const item of operation.items) {
          const product = PRODUCT_CATALOG[item.productId] as ProductDef | undefined;
          check(product !== undefined, oc, `неизвестный товар ${String(item.productId)}`);
          check(
            isProductAvailable(store.format, item.productId),
            oc,
            `товар ${item.productId} недоступен в формате ${store.format}`,
          );
          check(!seen.has(item.productId), oc, `товар ${item.productId} повторяется в продаже`);
          seen.add(item.productId);
          check(
            Number.isSafeInteger(item.qty) && item.qty > 0,
            oc,
            `количество ${item.productId}=${item.qty} некорректно`,
          );
          check(
            Number.isInteger(item.unitPrice) &&
              item.unitPrice >= PRICE_MIN &&
              item.unitPrice <= PRICE_MAX,
            oc,
            `цена продажи ${item.productId}=${item.unitPrice} вне ${PRICE_MIN}…${PRICE_MAX}`,
          );
          const key = pairKey(operation.storeId, item.productId);
          const currentStock = stockLedger.get(key) ?? 0;
          check(
            item.stockBefore === currentStock,
            oc,
            `${item.productId}: stockBefore=${item.stockBefore}, ожидалось ${currentStock}`,
          );
          check(
            item.stockAfter === currentStock - item.qty,
            oc,
            `${item.productId}: stockAfter=${item.stockAfter}, ожидалось ${currentStock - item.qty}`,
          );
          check(
            item.stockAfter >= 0,
            oc,
            `${item.productId}: остаток после продажи отрицателен (${item.stockAfter})`,
          );
          stockLedger.set(key, item.stockAfter);
          amount += item.qty * item.unitPrice;
          units += item.qty;
        }
        check(
          operation.amount === amount,
          oc,
          `amount=${operation.amount} ≠ Σ qty·unitPrice=${amount}`,
        );
        check(operation.cashDelta === amount, oc, `cashDelta=${operation.cashDelta} ≠ +${amount}`);
        if (operation.source === 'simulation') {
          const key = dayKey(operation.storeId, operation.day);
          const entry = simulationSales.get(key) ?? { revenue: 0, units: 0, receipts: 0 };
          entry.revenue += amount;
          entry.units += units;
          entry.receipts += 1;
          simulationSales.set(key, entry);
        }
        break;
      }
      case 'WITHDRAWAL': {
        check(operation.storeId === null, oc, 'вывод владельцу должен иметь storeId = null');
        check(operation.source === 'manual', oc, 'вывод владельцу должен иметь источник manual');
        check(operation.items.length === 0, oc, 'у вывода владельцу не должно быть позиций');
        check(
          Number.isSafeInteger(operation.amount) && operation.amount > 0,
          oc,
          `сумма вывода ${operation.amount} некорректна`,
        );
        check(
          operation.cashDelta === -operation.amount,
          oc,
          `cashDelta=${operation.cashDelta} ≠ −${operation.amount}`,
        );
        check(
          operation.ownerDelta === operation.amount,
          oc,
          `ownerDelta=${operation.ownerDelta} ≠ сумме вывода ${operation.amount}`,
        );
        owner += operation.amount;
        break;
      }
      case 'EXPANSION': {
        check(store !== undefined, oc, `магазин ${String(operation.storeId)} не найден`);
        check(operation.source === 'manual', oc, 'инвестиция должна иметь источник manual');
        check(operation.items.length === 0, oc, 'у инвестиции не должно быть позиций');
        const def: UpgradeDef | undefined = UPGRADES[operation.meta.kind];
        check(def !== undefined, oc, `неизвестный вид развития ${String(operation.meta.kind)}`);
        check(
          operation.amount === def.cost,
          oc,
          `сумма развития ${operation.amount}, ожидалось ${def.cost}`,
        );
        check(
          operation.cashDelta === -def.cost,
          oc,
          `cashDelta=${operation.cashDelta} ≠ −${def.cost}`,
        );
        check(
          operation.meta.title === def.title,
          oc,
          `название развития «${operation.meta.title}» ≠ «${def.title}»`,
        );
        break;
      }
      default: {
        check(false, oc, `неизвестный тип операции ${String((operation as Operation).type)}`);
      }
    }
  });

  check(
    cash === state.cash,
    context,
    `касса состояния ${state.cash} ≠ пересчитанной по журналу ${cash}`,
  );
  check(
    owner === state.ownerWithdrawn,
    context,
    `ownerWithdrawn=${state.ownerWithdrawn} ≠ сумме выводов по журналу ${owner}`,
  );
  for (const store of state.stores) {
    for (const productId of PRODUCT_IDS) {
      const expected = stockLedger.get(pairKey(store.id, productId)) ?? 0;
      check(
        store.stock[productId] === expected,
        `${context} / магазин ${store.id}`,
        `остаток ${productId}=${store.stock[productId]} ≠ пересчитанному по журналу ${expected}`,
      );
    }
  }
  check(
    state.nextIds.operation === state.operations.length + 1,
    context,
    `nextIds.operation=${state.nextIds.operation}, ожидалось ${state.operations.length + 1}`,
  );
  check(
    state.nextIds.rule === state.rules.length + 1,
    context,
    `nextIds.rule=${state.nextIds.rule}, ожидалось ${state.rules.length + 1}`,
  );
  check(
    state.nextIds.store === state.stores.length + 1,
    context,
    `nextIds.store=${state.nextIds.store}, ожидалось ${state.stores.length + 1}`,
  );
  check(
    state.nextIds.automationEvent === state.automationEvents.length + 1,
    context,
    `nextIds.automationEvent=${state.nextIds.automationEvent}, ожидалось ${state.automationEvents.length + 1}`,
  );

  // Автоматизация: каждое событие и каждая автозакупка согласованы между собой.
  const executedOpIds = new Set<string>();
  const ruleById = new Map(state.rules.map((rule) => [rule.id, rule]));
  const automationEventsByStoreDay = new Map<string, number>();
  const ruleDayKeys = new Set<string>();
  let previousAutomationDay = 0;

  state.automationEvents.forEach((event, index) => {
    const ec = `${context} / событие автоматизации ${event.id}`;
    check(
      event.id === generateId(ID_PREFIXES.automationEvent, index + 1),
      ec,
      `id события не совпадает с порядковым номером ${index + 1}`,
    );
    check(
      Number.isInteger(event.day) && event.day >= 1 && event.day < state.day,
      ec,
      `день ${event.day} вне 1…${state.day - 1}`,
    );
    check(
      event.day >= previousAutomationDay,
      ec,
      `день ${event.day} меньше дня предыдущего события ${previousAutomationDay}`,
    );
    previousAutomationDay = event.day;

    const rule = ruleById.get(event.ruleId);
    check(rule !== undefined, ec, `правило ${event.ruleId} не найдено`);
    check(
      rule.storeId === event.storeId,
      ec,
      `магазин правила ${rule.storeId} ≠ магазину события ${event.storeId}`,
    );
    check(
      rule.productId === event.productId,
      ec,
      `товар правила ${rule.productId} ≠ товару события ${event.productId}`,
    );
    const store = storeById.get(event.storeId);
    check(store !== undefined, ec, `магазин ${event.storeId} не найден`);
    const product = PRODUCT_CATALOG[event.productId] as ProductDef | undefined;
    check(product !== undefined, ec, `неизвестный товар ${String(event.productId)}`);
    check(
      isProductAvailable(store.format, event.productId),
      ec,
      `товар ${event.productId} недоступен в формате ${store.format}`,
    );
    check(
      Number.isSafeInteger(event.stockBefore) && event.stockBefore >= 0,
      ec,
      `stockBefore=${event.stockBefore} некорректен`,
    );
    check(Number.isSafeInteger(event.qty) && event.qty > 0, ec, `qty=${event.qty} некорректно`);
    check(
      event.cost === event.qty * product.cost,
      ec,
      `cost=${event.cost} ≠ qty·cost=${event.qty * product.cost}`,
    );
    check(
      Number.isSafeInteger(event.cashBefore) && event.cashBefore >= 0,
      ec,
      `cashBefore=${event.cashBefore} некорректен`,
    );
    const ruleDay = `${event.ruleId}\u0000${event.day}`;
    check(
      !ruleDayKeys.has(ruleDay),
      ec,
      `правило ${event.ruleId} сработало дважды за день ${event.day}`,
    );
    ruleDayKeys.add(ruleDay);
    const sk = dayKey(event.storeId, event.day);
    automationEventsByStoreDay.set(sk, (automationEventsByStoreDay.get(sk) ?? 0) + 1);

    if (event.status === 'executed') {
      check(
        event.cashAfter === event.cashBefore - event.cost,
        ec,
        `cashAfter=${event.cashAfter} ≠ cashBefore − cost = ${event.cashBefore - event.cost}`,
      );
      check(event.cashAfter >= 0, ec, `cashAfter=${event.cashAfter} отрицательна`);
      check(
        event.stockAfter === event.stockBefore + event.qty,
        ec,
        `stockAfter=${event.stockAfter} ≠ stockBefore + qty = ${event.stockBefore + event.qty}`,
      );
      const op = operationsById.get(event.opId);
      check(op !== undefined, ec, `операция ${event.opId} не найдена в журнале`);
      check(op.type === 'PURCHASE', ec, `операция ${op.id} должна быть закупкой`);
      check(op.source === 'auto', ec, `операция ${op.id} должна иметь источник auto`);
      check(
        op.ruleId === event.ruleId,
        ec,
        `ruleId операции ${String(op.ruleId)} ≠ ${event.ruleId}`,
      );
      check(op.storeId === event.storeId, ec, `магазин операции ${op.storeId} ≠ ${event.storeId}`);
      check(op.day === event.day, ec, `день операции ${op.day} ≠ дню события ${event.day}`);
      check(
        op.amount === event.cost,
        ec,
        `сумма операции ${op.amount} ≠ стоимости события ${event.cost}`,
      );
      check(op.cashBefore === event.cashBefore, ec, `cashBefore операции ≠ событию`);
      check(op.cashAfter === event.cashAfter, ec, `cashAfter операции ≠ событию`);
      check(
        op.items.length === 1,
        ec,
        `автозакупка должна содержать одну позицию, а не ${op.items.length}`,
      );
      const item = op.items[0];
      if (item) {
        check(
          item.productId === event.productId,
          ec,
          `товар операции ${item.productId} ≠ ${event.productId}`,
        );
        check(item.qty === event.qty, ec, `количество операции ${item.qty} ≠ ${event.qty}`);
        check(item.stockBefore === event.stockBefore, ec, `stockBefore операции ≠ событию`);
        check(item.stockAfter === event.stockAfter, ec, `stockAfter операции ≠ событию`);
      }
      check(!executedOpIds.has(event.opId), ec, `операция ${event.opId} привязана к двум событиям`);
      executedOpIds.add(event.opId);
    } else if (event.status === 'skipped_insufficient_funds') {
      check(event.cashAfter === event.cashBefore, ec, 'пропуск из-за нехватки денег изменил кассу');
      check(
        event.stockAfter === event.stockBefore,
        ec,
        'пропуск из-за нехватки денег изменил остаток',
      );
      check(
        event.shortfall === event.cost - event.cashBefore,
        ec,
        `shortfall=${event.shortfall} ≠ cost − cashBefore = ${event.cost - event.cashBefore}`,
      );
      check(event.shortfall > 0, ec, `shortfall=${event.shortfall} должен быть > 0`);
      check(event.cashBefore < event.cost, ec, 'пропуск возможен только при cashBefore < cost');
      check(!('opId' in event), ec, 'у пропущенного события не должно быть opId');
    } else {
      check(false, ec, 'неизвестный статус события автоматизации');
    }
  });
  for (const operation of state.operations) {
    if (operation.type === 'PURCHASE' && operation.source === 'auto') {
      check(
        executedOpIds.has(operation.id),
        `${context} / операция ${operation.id}`,
        'автозакупка в журнале не имеет исполненного события автоматизации',
      );
    }
  }

  // Адаптация: буфер, формула, цензурирование, цепочка коэффициентов.
  const adaptEvents = state.adaptationEvents;
  check(
    adaptEvents.length <= ADAPTATION_BUFFER_LIMIT,
    context,
    `журнал адаптации ${adaptEvents.length} длиннее буфера ${ADAPTATION_BUFFER_LIMIT}`,
  );
  state.adaptationResets.forEach((reset, index) => {
    check(
      Number.isInteger(reset.day) && reset.day >= 1 && reset.day <= state.day,
      context,
      `сброс адаптации №${index + 1}: день ${reset.day} вне 1…${state.day}`,
    );
    if (index > 0) {
      const previousReset = state.adaptationResets[index - 1]!;
      check(
        reset.day >= previousReset.day,
        context,
        'даты сбросов адаптации идут не по возрастанию',
      );
    }
  });
  const lastResetDay =
    state.adaptationResets.length > 0
      ? state.adaptationResets[state.adaptationResets.length - 1]!.day
      : null;
  // Если журнал короче буфера, обрезки не было: цепочка каждой пары идёт от initial.
  const journalTrimmed = adaptEvents.length === ADAPTATION_BUFFER_LIMIT;

  const lastFactorByPair = new Map<string, number>();
  const nonCensoredByStoreDay = new Map<string, number>();
  const changesByStoreDay = new Map<string, AdaptationChange[]>();
  let previousAdaptationDay = 0;

  adaptEvents.forEach((event, index) => {
    const ec = `${context} / событие адаптации №${index + 1}`;
    check(
      Number.isInteger(event.day) && event.day >= 1 && event.day < state.day,
      ec,
      `день ${event.day} вне 1…${state.day - 1}`,
    );
    if (lastResetDay !== null) {
      check(
        event.day >= lastResetDay,
        ec,
        `событие дня ${event.day} старше последнего сброса (день ${lastResetDay})`,
      );
    }
    check(
      event.day >= previousAdaptationDay,
      ec,
      `день ${event.day} меньше дня предыдущего события ${previousAdaptationDay}`,
    );
    previousAdaptationDay = event.day;

    const store = storeById.get(event.storeId);
    check(store !== undefined, ec, `магазин ${event.storeId} не найден`);
    check(
      PRODUCT_CATALOG[event.productId] !== undefined,
      ec,
      `неизвестный товар ${String(event.productId)}`,
    );
    check(
      isProductAvailable(store.format, event.productId),
      ec,
      `товар ${event.productId} недоступен в формате ${store.format}`,
    );
    check(Number.isFinite(event.sold) && event.sold >= 0, ec, `sold=${event.sold} некорректно`);
    check(
      Number.isFinite(event.baseInterest) && event.baseInterest >= 0,
      ec,
      `baseInterest=${event.baseInterest} некорректно`,
    );
    check(Number.isFinite(event.ratio) && event.ratio >= 0, ec, `ratio=${event.ratio} некорректно`);
    const expectedRatio = event.baseInterest > 0 ? event.sold / event.baseInterest : 0;
    checkNumbers(event.ratio, expectedRatio, ec, 'ratio ≠ sold / baseInterest');
    check(
      event.factorBefore >= cfg.min && event.factorBefore <= cfg.max,
      ec,
      `factorBefore=${event.factorBefore} вне ${cfg.min}…${cfg.max}`,
    );
    check(
      event.factorAfter >= cfg.min && event.factorAfter <= cfg.max,
      ec,
      `factorAfter=${event.factorAfter} вне ${cfg.min}…${cfg.max}`,
    );
    check(typeof event.censored === 'boolean', ec, 'censored должен быть boolean');

    const key = pairKey(event.storeId, event.productId);
    const previousFactor = lastFactorByPair.get(key);
    if (previousFactor !== undefined) {
      check(
        event.factorBefore === previousFactor,
        ec,
        `factorBefore=${event.factorBefore} ≠ прошлому factorAfter=${previousFactor}`,
      );
    } else if (!journalTrimmed) {
      check(
        event.factorBefore === cfg.initial,
        ec,
        `первое событие пары начинается с ${event.factorBefore}, а не с initial=${cfg.initial}`,
      );
    }
    lastFactorByPair.set(key, event.factorAfter);

    if (event.censored) {
      check(
        event.factorAfter === event.factorBefore,
        ec,
        'цензурированное событие изменило коэффициент',
      );
    } else {
      const expected = nextDemandFactor(event.factorBefore, event.ratio, cfg);
      checkNumbers(event.factorAfter, expected, ec, 'factorAfter ≠ формуле адаптации');
      const sk = dayKey(event.storeId, event.day);
      nonCensoredByStoreDay.set(sk, (nonCensoredByStoreDay.get(sk) ?? 0) + 1);
      const delta = event.factorAfter - event.factorBefore;
      if (Math.abs(delta) > EPSILON) {
        const list = changesByStoreDay.get(sk) ?? [];
        list.push({
          storeId: event.storeId,
          productId: event.productId,
          factorBefore: event.factorBefore,
          factorAfter: event.factorAfter,
          delta,
        });
        changesByStoreDay.set(sk, list);
      }
    }
  });

  for (const store of state.stores) {
    for (const productId of PRODUCT_IDS) {
      const last = lastFactorByPair.get(pairKey(store.id, productId));
      if (last !== undefined) {
        check(
          store.demandFactor[productId] === last,
          `${context} / магазин ${store.id}`,
          `коэффициент ${productId}=${store.demandFactor[productId]} ≠ последнему событию ${last}`,
        );
      } else {
        check(
          journalTrimmed || store.demandFactor[productId] === cfg.initial,
          `${context} / магазин ${store.id}`,
          `коэффициент ${productId}=${store.demandFactor[productId]} без событий должен быть ${cfg.initial}`,
        );
      }
    }
  }

  // Итоги дней: выручка, чеки и события — из журнала; изменения — из адаптации.
  const summaryKeys = new Set<string>();
  const summaryDays = new Set<number>();
  const earliestAdaptationDay = adaptEvents.length > 0 ? adaptEvents[0]!.day : null;

  state.dailyStats.forEach((summary, index) => {
    const sc = `${context} / итог дня №${index + 1} (день ${summary.day}, магазин ${summary.storeId})`;
    check(
      Number.isInteger(summary.day) && summary.day >= 1 && summary.day < state.day,
      sc,
      `день ${summary.day} вне 1…${state.day - 1}`,
    );
    const store = storeById.get(summary.storeId);
    check(store !== undefined, sc, `магазин ${summary.storeId} не найден`);
    check(
      summary.day >= store.openedDay,
      sc,
      `итог дня ${summary.day} раньше открытия магазина (день ${store.openedDay})`,
    );
    const sk = dayKey(summary.storeId, summary.day);
    check(!summaryKeys.has(sk), sc, 'повторный итог для магазина и дня');
    summaryKeys.add(sk);
    summaryDays.add(summary.day);

    const sales = simulationSales.get(sk) ?? { revenue: 0, units: 0, receipts: 0 };
    check(
      summary.revenue === sales.revenue,
      sc,
      `выручка ${summary.revenue} ≠ сумме продаж симуляции ${sales.revenue}`,
    );
    check(summary.unitsSold === sales.units, sc, `продано ${summary.unitsSold} ≠ ${sales.units}`);
    check(summary.receipts === sales.receipts, sc, `чеков ${summary.receipts} ≠ ${sales.receipts}`);
    check(
      Number.isInteger(summary.lostUnits) && summary.lostUnits >= 0,
      sc,
      `lostUnits=${summary.lostUnits} некорректно`,
    );
    check(
      Number.isInteger(summary.lostRevenue) && summary.lostRevenue >= 0,
      sc,
      `lostRevenue=${summary.lostRevenue} некорректно`,
    );
    check(
      Number.isInteger(summary.automationEvents) && summary.automationEvents >= 0,
      sc,
      `automationEvents=${summary.automationEvents} некорректно`,
    );
    const automationCount = automationEventsByStoreDay.get(sk) ?? 0;
    check(
      summary.automationEvents === automationCount,
      sc,
      `событий автоматизации ${summary.automationEvents} ≠ событиям дня ${automationCount}`,
    );
    check(
      Number.isInteger(summary.adaptationUpdates) && summary.adaptationUpdates >= 0,
      sc,
      `adaptationUpdates=${summary.adaptationUpdates} некорректно`,
    );

    const changes = summary.adaptationChanges ?? [];
    check(Array.isArray(changes), sc, 'adaptationChanges должен быть массивом');
    for (const change of changes) {
      check(
        change.storeId === summary.storeId,
        sc,
        `изменение относится к магазину ${change.storeId}`,
      );
      check(
        change.factorBefore >= cfg.min && change.factorBefore <= cfg.max,
        sc,
        `factorBefore=${change.factorBefore} вне ${cfg.min}…${cfg.max}`,
      );
      check(
        change.factorAfter >= cfg.min && change.factorAfter <= cfg.max,
        sc,
        `factorAfter=${change.factorAfter} вне ${cfg.min}…${cfg.max}`,
      );
      check(
        Math.abs(change.delta - (change.factorAfter - change.factorBefore)) <= EPSILON,
        sc,
        `delta=${change.delta} ≠ factorAfter − factorBefore`,
      );
      check(
        Math.abs(change.delta) > EPSILON,
        sc,
        `в adaptationChanges попало нулевое изменение ${change.delta}`,
      );
    }

    // Сверка с журналом адаптации возможна, если он не сброшен позже этого дня
    // и не обрезан раньше этого дня (обрезка съедает только начало журнала).
    const afterLastReset = lastResetDay === null || summary.day > lastResetDay;
    const fullyRetained =
      !journalTrimmed || (earliestAdaptationDay !== null && summary.day > earliestAdaptationDay);
    if (afterLastReset && fullyRetained) {
      const expectedUpdates = nonCensoredByStoreDay.get(sk) ?? 0;
      check(
        summary.adaptationUpdates === expectedUpdates,
        sc,
        `adaptationUpdates=${summary.adaptationUpdates} ≠ нецензурированным событиям дня ${expectedUpdates}`,
      );
      const expectedChanges = changesByStoreDay.get(sk) ?? [];
      check(
        changes.length === expectedChanges.length,
        sc,
        `adaptationChanges содержит ${changes.length} изменений, а события дня — ${expectedChanges.length}`,
      );
      const byProduct = new Map(changes.map((change) => [change.productId, change]));
      for (const expected of expectedChanges) {
        const actual = byProduct.get(expected.productId);
        check(
          actual !== undefined,
          sc,
          `в adaptationChanges нет изменения по товару ${expected.productId}`,
        );
        if (actual) {
          checkNumbers(actual.factorBefore, expected.factorBefore, sc, 'factorBefore изменения');
          checkNumbers(actual.factorAfter, expected.factorAfter, sc, 'factorAfter изменения');
          checkNumbers(actual.delta, expected.delta, sc, 'delta изменения', EPSILON);
        }
      }
    }
  });
  for (let day = 1; day < state.day; day += 1) {
    check(summaryDays.has(day), context, `нет итогов за завершённый день ${day}`);
  }
}

// ── Команды fuzz-теста ───────────────────────────────────────────────────────

interface FuzzItem {
  productIndex: number;
  qty: number;
}

type FuzzCommand =
  | { kind: 'buy'; storeIndex: number; items: FuzzItem[] }
  | { kind: 'sell'; storeIndex: number; items: FuzzItem[] }
  | { kind: 'withdraw'; amount: number }
  | {
      kind: 'addRule';
      storeIndex: number;
      productIndex: number;
      threshold: number;
      targetStock: number;
    }
  | { kind: 'toggleRule'; ruleIndex: number }
  | { kind: 'playDay' }
  | { kind: 'playDays'; days: number }
  | { kind: 'setPrice'; storeIndex: number; productIndex: number; price: number }
  | { kind: 'resetAdaptation' }
  | { kind: 'upgrade'; expansion: ExpansionKind };

const BUY_ERRORS = [
  'EMPTY_ORDER',
  'PRODUCT_UNAVAILABLE',
  'DUPLICATE_ITEM',
  'INVALID_QTY',
  'INSUFFICIENT_FUNDS',
] as const;
const SELL_ERRORS = [
  'EMPTY_SALE',
  'PRODUCT_UNAVAILABLE',
  'DUPLICATE_ITEM',
  'INVALID_QTY',
  'INSUFFICIENT_STOCK',
] as const;
const WITHDRAW_ERRORS = ['INVALID_AMOUNT', 'INSUFFICIENT_CASH'] as const;
const RULE_ERRORS = ['RULE_INVALID', 'RULE_DUPLICATE', 'RULE_LIMIT_REACHED'] as const;
const TOGGLE_ERRORS = ['RULE_NOT_FOUND'] as const;
const PRICE_ERRORS = ['PRODUCT_UNAVAILABLE', 'INVALID_PRICE'] as const;
const SHOP_ERRORS = ['UPGRADE_NOT_AVAILABLE', 'ALREADY_UPGRADED'] as const;
const NETWORK_ERRORS = ['NETWORK_ALREADY_OPEN', 'NETWORK_NOT_AVAILABLE'] as const;
const STORE_ERRORS = ['STORE_LIMIT_REACHED', 'THIRD_STORE_NOT_AVAILABLE'] as const;

const EMPTY_SHIFT: ReadonlyMap<ProductId, number> = new Map();

function shiftedStock(
  previous: Store,
  next: Store,
  shifts: ReadonlyMap<ProductId, number>,
  context: string,
): void {
  for (const productId of PRODUCT_IDS) {
    const expected = previous.stock[productId] + (shifts.get(productId) ?? 0);
    check(
      next.stock[productId] === expected,
      context,
      `остаток ${productId} в магазине ${next.id}: ${next.stock[productId]}, ожидалось ${expected}`,
    );
  }
}

function expectHistoryPrefix(
  before: GameState,
  after: GameState,
  context: string,
  days: number,
): void {
  check(
    after.day === before.day + days,
    context,
    `день ${after.day}, ожидался ${before.day + days}`,
  );
  check(after.operations.length >= before.operations.length, context, 'журнал операций сократился');
  for (let index = 0; index < before.operations.length; index += 1) {
    check(
      after.operations[index] === before.operations[index],
      context,
      `журнал операций изменён в прошлом (№${index + 1})`,
    );
  }
  for (let index = 0; index < before.dailyStats.length; index += 1) {
    check(
      after.dailyStats[index] === before.dailyStats[index],
      context,
      `итоги прошлых дней изменены (№${index + 1})`,
    );
  }
  for (let index = 0; index < before.automationEvents.length; index += 1) {
    check(
      after.automationEvents[index] === before.automationEvents[index],
      context,
      `события автоматизации изменены в прошлом (№${index + 1})`,
    );
  }
  // Буфер может переполниться в середине хода, даже если до него оставались места.
  // За день поступает по сигналу на каждую доступную пару магазин × товар.
  const perDay = before.stores.reduce(
    (count, store) => count + getAvailableProducts(store.format).length,
    0,
  );
  const totalSignals = before.adaptationEvents.length + days * perDay;
  const evicted = Math.max(0, totalSignals - ADAPTATION_BUFFER_LIMIT);
  check(
    after.adaptationEvents.length === totalSignals - evicted,
    context,
    'после хода неверное число сигналов адаптации',
  );
  for (let index = evicted; index < before.adaptationEvents.length; index += 1) {
    check(
      after.adaptationEvents[index - evicted] === before.adaptationEvents[index],
      context,
      `журнал адаптации изменён в прошлом (№${index + 1})`,
    );
  }
  check(after.rules === before.rules, context, 'ход дней изменил правила автоматизации');
  check(after.stores.length === before.stores.length, context, 'ход дней изменил число магазинов');
  for (let index = 0; index < before.stores.length; index += 1) {
    const prevStore = before.stores[index]!;
    const nextStore = after.stores[index]!;
    check(
      nextStore.id === prevStore.id &&
        nextStore.format === prevStore.format &&
        nextStore.name === prevStore.name &&
        nextStore.openedDay === prevStore.openedDay,
      context,
      `ход дней изменил паспорт магазина ${prevStore.id}`,
    );
  }
  check(after.milestones === before.milestones, context, 'ход дней изменил вехи развития');
  check(
    after.nextIds.store === before.nextIds.store && after.nextIds.rule === before.nextIds.rule,
    context,
    'ход дней изменил счётчики магазинов или правил',
  );
}

function expectPlayDaysReport(
  before: GameState,
  after: GameState,
  report: BulkReport,
  days: number,
  context: string,
): void {
  const fromDay = before.day;
  const toDay = fromDay + days - 1;
  check(
    report.fromDay === fromDay,
    context,
    `report.fromDay=${report.fromDay}, ожидалось ${fromDay}`,
  );
  check(report.toDay === toDay, context, `report.toDay=${report.toDay}, ожидалось ${toDay}`);
  check(
    report.daysPlayed === days,
    context,
    `report.daysPlayed=${report.daysPlayed}, ожидалось ${days}`,
  );
  check(
    report.cashStart === before.cash,
    context,
    `report.cashStart=${report.cashStart} ≠ ${before.cash}`,
  );
  check(report.cashEnd === after.cash, context, `report.cashEnd=${report.cashEnd} ≠ ${after.cash}`);

  const newOperations = after.operations.slice(before.operations.length);
  const counts = { purchase: 0, sale: 0, withdrawal: 0, expansion: 0 };
  const sums = { revenue: 0, purchases: 0, expansion: 0, withdrawals: 0 };
  for (const operation of newOperations) {
    switch (operation.type) {
      case 'PURCHASE':
        counts.purchase += 1;
        sums.purchases += operation.amount;
        break;
      case 'SALE':
        counts.sale += 1;
        sums.revenue += operation.amount;
        break;
      case 'WITHDRAWAL':
        counts.withdrawal += 1;
        sums.withdrawals += operation.amount;
        break;
      case 'EXPANSION':
        counts.expansion += 1;
        sums.expansion += operation.amount;
        break;
    }
  }
  check(
    JSON.stringify(report.operationsCreated) === JSON.stringify(counts),
    context,
    `operationsCreated=${JSON.stringify(report.operationsCreated)} ≠ ${JSON.stringify(counts)}`,
  );
  check(
    report.revenue === sums.revenue,
    context,
    `report.revenue=${report.revenue} ≠ ${sums.revenue}`,
  );
  check(
    report.purchases === sums.purchases,
    context,
    `report.purchases=${report.purchases} ≠ ${sums.purchases}`,
  );
  check(
    report.expansion === sums.expansion,
    context,
    `report.expansion=${report.expansion} ≠ ${sums.expansion}`,
  );
  check(
    report.withdrawals === sums.withdrawals,
    context,
    `report.withdrawals=${report.withdrawals} ≠ ${sums.withdrawals}`,
  );
  check(
    report.operatingResult === sums.revenue - sums.purchases,
    context,
    `operatingResult=${report.operatingResult} ≠ ${sums.revenue - sums.purchases}`,
  );
  check(
    report.cashStart + sums.revenue - sums.purchases - sums.expansion - sums.withdrawals ===
      report.cashEnd,
    context,
    'денежный мост отчёта не сходится с кассой',
  );

  const newStats = after.dailyStats.slice(before.dailyStats.length);
  let receipts = 0;
  let unitsSold = 0;
  let lostUnits = 0;
  let lostRevenue = 0;
  for (const summary of newStats) {
    receipts += summary.receipts;
    unitsSold += summary.unitsSold;
    lostUnits += summary.lostUnits;
    lostRevenue += summary.lostRevenue;
  }
  check(report.receipts === receipts, context, `report.receipts=${report.receipts} ≠ ${receipts}`);
  check(
    report.unitsSold === unitsSold,
    context,
    `report.unitsSold=${report.unitsSold} ≠ ${unitsSold}`,
  );
  check(
    report.lostUnits === lostUnits,
    context,
    `report.lostUnits=${report.lostUnits} ≠ ${lostUnits}`,
  );
  check(
    report.lostRevenue === lostRevenue,
    context,
    `report.lostRevenue=${report.lostRevenue} ≠ ${lostRevenue}`,
  );

  const newAutoEvents = after.automationEvents.slice(before.automationEvents.length);
  let executed = 0;
  let skipped = 0;
  let skippedInsufficientFunds = 0;
  let purchasedAmount = 0;
  for (const event of newAutoEvents) {
    if (event.status === 'executed') {
      executed += 1;
      purchasedAmount += event.cost;
    } else {
      skipped += 1;
      if (event.status === 'skipped_insufficient_funds') skippedInsufficientFunds += 1;
    }
  }
  check(
    report.automation.executed === executed &&
      report.automation.skipped === skipped &&
      report.automation.skippedInsufficientFunds === skippedInsufficientFunds &&
      report.automation.purchasedAmount === purchasedAmount,
    context,
    `отчёт автоматизации ${JSON.stringify(report.automation)} не сходится с событиями`,
  );

  const newAdaptEvents = after.adaptationEvents.filter(
    (event) => event.day >= fromDay && event.day <= toDay,
  );
  let updates = 0;
  let censored = 0;
  for (const event of newAdaptEvents) {
    if (event.censored) censored += 1;
    else updates += 1;
  }
  check(
    report.adaptation.updates === updates,
    context,
    `report.adaptation.updates=${report.adaptation.updates} ≠ ${updates}`,
  );
  check(
    report.adaptation.censored === censored,
    context,
    `report.adaptation.censored=${report.adaptation.censored} ≠ ${censored}`,
  );
  for (const change of report.adaptation.topGrowth) {
    check(change.delta > 0, context, `topGrowth содержит delta=${change.delta}`);
  }
  for (const change of report.adaptation.topDecline) {
    check(change.delta < 0, context, `topDecline содержит delta=${change.delta}`);
  }
  for (const list of [report.adaptation.topGrowth, report.adaptation.topDecline]) {
    for (let index = 1; index < list.length; index += 1) {
      check(
        Math.abs(list[index - 1]!.delta) >= Math.abs(list[index]!.delta),
        context,
        'топ изменений адаптации не отсортирован по |delta|',
      );
    }
  }

  // Пустые дни: без операций, событий автоматизации и чеков.
  const busyDays = new Set<number>();
  for (const operation of newOperations) busyDays.add(operation.day);
  for (const event of newAutoEvents) busyDays.add(event.day);
  for (const summary of newStats) {
    if (summary.receipts > 0) busyDays.add(summary.day);
  }
  let emptyDays = 0;
  for (let day = fromDay; day <= toDay; day += 1) {
    if (!busyDays.has(day)) emptyDays += 1;
  }
  check(
    report.emptyDays === emptyDays,
    context,
    `report.emptyDays=${report.emptyDays} ≠ ${emptyDays}`,
  );
}

// ── Исполнители команд ───────────────────────────────────────────────────────

function runBuy(
  state: GameState,
  command: Extract<FuzzCommand, { kind: 'buy' }>,
  context: string,
): GameState {
  const store = state.stores[command.storeIndex % state.stores.length]!;
  const items = command.items.map((item) => ({
    productId: PRODUCT_IDS[item.productIndex]!,
    qty: item.qty,
  }));
  const before = snapshot(state);
  const result = purchase(state, { storeId: store.id, items, source: 'manual' });
  if (!result.ok) {
    expectUnchangedOnFailure(state, before, context, result.error.code, BUY_ERRORS);
    return state;
  }
  const { state: next, operation } = result.value;
  check(operation.type === 'PURCHASE', context, 'purchase вернул операцию не типа PURCHASE');
  check(
    operation.source === 'manual' && operation.ruleId === undefined,
    context,
    'ручная закупка помечена как автоматическая',
  );
  check(
    operation.day === state.day,
    context,
    `закупка записана днём ${operation.day}, а не текущим ${state.day}`,
  );
  check(
    next.day === state.day &&
      next.ownerWithdrawn === state.ownerWithdrawn &&
      next.rngState === state.rngState,
    context,
    'закупка изменила день, вывод владельцу или RNG',
  );
  check(
    next.cash === state.cash - operation.amount,
    context,
    `касса после закупки ${next.cash} ≠ ${state.cash} − ${operation.amount}`,
  );
  check(
    next.operations.length === state.operations.length + 1 &&
      next.operations[next.operations.length - 1] === operation,
    context,
    'закупка должна добавить ровно одну операцию в конец журнала',
  );
  check(
    next.rules === state.rules &&
      next.automationEvents === state.automationEvents &&
      next.adaptationEvents === state.adaptationEvents &&
      next.dailyStats === state.dailyStats &&
      next.adaptationResets === state.adaptationResets,
    context,
    'закупка затронула несвязанные части состояния',
  );
  check(
    next.nextIds.operation === state.nextIds.operation + 1,
    context,
    'счётчик операций не увеличен',
  );
  const nextStore = next.stores.find((candidate) => candidate.id === store.id);
  check(nextStore !== undefined, context, `магазин ${store.id} пропал после закупки`);
  const ordered = new Map<ProductId, number>();
  for (const item of items) {
    if (ordered.has(item.productId))
      throw new Error(`${context}: успешная закупка содержит повтор товара ${item.productId}`);
    ordered.set(item.productId, item.qty);
  }
  for (const candidate of next.stores) {
    const previous = state.stores.find((storeEntry) => storeEntry.id === candidate.id);
    check(previous !== undefined, context, `закупка добавила или удалила магазин ${candidate.id}`);
    shiftedStock(previous, candidate, candidate.id === store.id ? ordered : EMPTY_SHIFT, context);
  }
  return next;
}

function runSell(
  state: GameState,
  command: Extract<FuzzCommand, { kind: 'sell' }>,
  context: string,
): GameState {
  const store = state.stores[command.storeIndex % state.stores.length]!;
  const items = command.items.map((item) => ({
    productId: PRODUCT_IDS[item.productIndex]!,
    qty: item.qty,
  }));
  const before = snapshot(state);
  const result = sell(state, { storeId: store.id, items, source: 'manual' });
  if (!result.ok) {
    expectUnchangedOnFailure(state, before, context, result.error.code, SELL_ERRORS);
    return state;
  }
  const { state: next, operation } = result.value;
  check(operation.type === 'SALE', context, 'sell вернул операцию не типа SALE');
  check(operation.source === 'manual', context, 'ручная продажа помечена как симуляция');
  check(
    operation.day === state.day,
    context,
    `продажа записана днём ${operation.day}, а не текущим ${state.day}`,
  );
  // RNG при продаже без явного покупателя расходуется на генерацию покупателя,
  // поэтому здесь проверяем только день и вывод владельцу.
  check(
    next.day === state.day && next.ownerWithdrawn === state.ownerWithdrawn,
    context,
    'продажа изменила день или вывод владельцу',
  );
  check(
    next.cash === state.cash + operation.amount,
    context,
    `касса после продажи ${next.cash} ≠ ${state.cash} + ${operation.amount}`,
  );
  check(
    next.operations.length === state.operations.length + 1 &&
      next.operations[next.operations.length - 1] === operation,
    context,
    'продажа должна добавить ровно одну операцию в конец журнала',
  );
  check(
    next.rules === state.rules &&
      next.automationEvents === state.automationEvents &&
      next.adaptationEvents === state.adaptationEvents &&
      next.dailyStats === state.dailyStats &&
      next.adaptationResets === state.adaptationResets,
    context,
    'продажа затронула несвязанные части состояния',
  );
  check(
    next.nextIds.operation === state.nextIds.operation + 1,
    context,
    'счётчик операций не увеличен',
  );
  const sold = new Map<ProductId, number>();
  for (const item of items) {
    if (sold.has(item.productId))
      throw new Error(`${context}: успешная продажа содержит повтор товара ${item.productId}`);
    sold.set(item.productId, item.qty);
  }
  const negative = new Map<ProductId, number>();
  for (const [productId, qty] of sold) negative.set(productId, -qty);
  for (const candidate of next.stores) {
    const previous = state.stores.find((storeEntry) => storeEntry.id === candidate.id);
    check(previous !== undefined, context, `продажа добавила или удалила магазин ${candidate.id}`);
    shiftedStock(previous, candidate, candidate.id === store.id ? negative : EMPTY_SHIFT, context);
  }
  return next;
}

function runWithdraw(
  state: GameState,
  command: Extract<FuzzCommand, { kind: 'withdraw' }>,
  context: string,
): GameState {
  const before = snapshot(state);
  const result = withdraw(state, command.amount);
  if (!result.ok) {
    expectUnchangedOnFailure(state, before, context, result.error.code, WITHDRAW_ERRORS);
    return state;
  }
  const { state: next, operation } = result.value;
  check(
    operation.type === 'WITHDRAWAL' &&
      operation.storeId === null &&
      operation.ownerDelta === command.amount,
    context,
    'вывод оформлен не как WITHDRAWAL без привязки к магазину',
  );
  check(next.cash === state.cash - command.amount, context, 'вывод списал не ту сумму');
  check(
    next.ownerWithdrawn === state.ownerWithdrawn + command.amount,
    context,
    `ownerWithdrawn=${next.ownerWithdrawn} ≠ ${state.ownerWithdrawn + command.amount}`,
  );
  check(
    next.day === state.day && next.rngState === state.rngState,
    context,
    'вывод изменил день или RNG',
  );
  check(
    next.stores === state.stores &&
      next.rules === state.rules &&
      next.automationEvents === state.automationEvents &&
      next.adaptationEvents === state.adaptationEvents &&
      next.dailyStats === state.dailyStats,
    context,
    'вывод владельцу затронул остатки, правила или журналы, кроме журнала операций',
  );
  check(
    next.operations.length === state.operations.length + 1 &&
      next.operations[next.operations.length - 1] === operation,
    context,
    'вывод должен добавить ровно одну операцию в конец журнала',
  );
  check(
    next.nextIds.operation === state.nextIds.operation + 1,
    context,
    'счётчик операций не увеличен',
  );
  return next;
}

function runAddRule(
  state: GameState,
  command: Extract<FuzzCommand, { kind: 'addRule' }>,
  context: string,
): GameState {
  const store = state.stores[command.storeIndex % state.stores.length]!;
  const productId = PRODUCT_IDS[command.productIndex]!;
  const before = snapshot(state);
  const result = addRule(state, {
    storeId: store.id,
    productId,
    threshold: command.threshold,
    targetStock: command.targetStock,
  });
  if (!result.ok) {
    expectUnchangedOnFailure(state, before, context, result.error.code, RULE_ERRORS);
    return state;
  }
  const { state: next, rule } = result.value;
  check(next.rules.length === state.rules.length + 1, context, 'правило не добавилось в список');
  check(
    next.rules[next.rules.length - 1] === rule,
    context,
    'новое правило должно быть в конце списка',
  );
  for (let index = 0; index < state.rules.length; index += 1) {
    check(
      next.rules[index] === state.rules[index],
      context,
      'существующие правила изменились при добавлении',
    );
  }
  check(
    rule.id === generateId(ID_PREFIXES.rule, state.nextIds.rule),
    context,
    `id правила ${rule.id} не совпадает со счётчиком`,
  );
  check(
    rule.storeId === store.id &&
      rule.productId === productId &&
      rule.threshold === command.threshold &&
      rule.targetStock === command.targetStock &&
      rule.enabled === true &&
      rule.createdDay === state.day,
    context,
    'новое правило не совпадает с запросом',
  );
  check(
    next.nextIds.rule === state.nextIds.rule + 1 &&
      next.nextIds.operation === state.nextIds.operation &&
      next.nextIds.store === state.nextIds.store &&
      next.nextIds.automationEvent === state.nextIds.automationEvent,
    context,
    'добавление правила неверно изменило счётчики id',
  );
  check(
    next.day === state.day &&
      next.cash === state.cash &&
      next.ownerWithdrawn === state.ownerWithdrawn &&
      next.rngState === state.rngState,
    context,
    'добавление правила изменило день, кассу, владельца или RNG',
  );
  check(
    next.operations === state.operations &&
      next.stores === state.stores &&
      next.automationEvents === state.automationEvents &&
      next.adaptationEvents === state.adaptationEvents &&
      next.dailyStats === state.dailyStats,
    context,
    'добавление правила затронуло несвязанные части состояния',
  );
  return next;
}

function runToggleRule(
  state: GameState,
  command: Extract<FuzzCommand, { kind: 'toggleRule' }>,
  context: string,
): GameState {
  const target =
    command.ruleIndex < state.rules.length ? state.rules[command.ruleIndex] : undefined;
  const ruleId = target?.id ?? generateId(ID_PREFIXES.rule, 999_999);
  const before = snapshot(state);
  const result = toggleRule(state, ruleId);
  if (!result.ok) {
    expectUnchangedOnFailure(state, before, context, result.error.code, TOGGLE_ERRORS);
    return state;
  }
  const next = result.value.state;
  check(target !== undefined, context, 'toggleRule неожиданно нашёл несуществующее правило');
  check(
    next.rules.length === state.rules.length,
    context,
    'переключение правила изменило их число',
  );
  const updated = next.rules[command.ruleIndex];
  check(updated !== undefined, context, 'переключённое правило пропало');
  check(
    updated.id === target.id && updated.enabled === !target.enabled,
    context,
    'правило не переключилось',
  );
  check(
    updated.storeId === target.storeId &&
      updated.productId === target.productId &&
      updated.threshold === target.threshold &&
      updated.targetStock === target.targetStock &&
      updated.createdDay === target.createdDay,
    context,
    'переключение изменило поля правила, кроме enabled',
  );
  for (let index = 0; index < state.rules.length; index += 1) {
    if (index === command.ruleIndex) continue;
    check(
      next.rules[index] === state.rules[index],
      context,
      'переключение затронуло чужие правила',
    );
  }
  check(
    next.nextIds === state.nextIds &&
      next.operations === state.operations &&
      next.stores === state.stores &&
      next.automationEvents === state.automationEvents &&
      next.adaptationEvents === state.adaptationEvents &&
      next.dailyStats === state.dailyStats,
    context,
    'переключение правила затронуло несвязанные части состояния',
  );
  check(
    next.day === state.day &&
      next.cash === state.cash &&
      next.ownerWithdrawn === state.ownerWithdrawn &&
      next.rngState === state.rngState,
    context,
    'переключение правила изменило день, кассу, владельца или RNG',
  );
  return next;
}

function runSetPrice(
  state: GameState,
  command: Extract<FuzzCommand, { kind: 'setPrice' }>,
  context: string,
): GameState {
  const store = state.stores[command.storeIndex % state.stores.length]!;
  const productId = PRODUCT_IDS[command.productIndex]!;
  const before = snapshot(state);
  const result = setPrice(state, store.id, productId, command.price);
  if (!result.ok) {
    expectUnchangedOnFailure(state, before, context, result.error.code, PRICE_ERRORS);
    return state;
  }
  const next = result.value;
  check(
    next.day === state.day &&
      next.cash === state.cash &&
      next.ownerWithdrawn === state.ownerWithdrawn &&
      next.rngState === state.rngState,
    context,
    'изменение цены изменило день, кассу, владельца или RNG',
  );
  check(
    next.operations === state.operations &&
      next.rules === state.rules &&
      next.automationEvents === state.automationEvents &&
      next.adaptationEvents === state.adaptationEvents &&
      next.dailyStats === state.dailyStats &&
      next.nextIds === state.nextIds,
    context,
    'изменение цены не должно создавать операции или менять журналы',
  );
  check(
    next.stores.length === state.stores.length,
    context,
    'изменение цены изменило число магазинов',
  );
  for (const nextStore of next.stores) {
    const previous = state.stores.find((storeEntry) => storeEntry.id === nextStore.id);
    check(previous !== undefined, context, `магазин ${nextStore.id} появился при изменении цены`);
    check(
      nextStore.format === previous.format &&
        nextStore.name === previous.name &&
        nextStore.openedDay === previous.openedDay,
      context,
      `изменение цены затронуло паспорт магазина ${nextStore.id}`,
    );
    check(
      sameNumberMap(nextStore.stock, previous.stock),
      context,
      'изменение цены затронуло склад',
    );
    check(
      sameNumberMap(nextStore.demandFactor, previous.demandFactor),
      context,
      'изменение цены затронуло коэффициенты спроса',
    );
    for (const id of PRODUCT_IDS) {
      const expected =
        nextStore.id === store.id && id === productId ? command.price : previous.prices[id];
      check(
        nextStore.prices[id] === expected,
        context,
        `цена ${id} в магазине ${nextStore.id} = ${nextStore.prices[id]}, ожидалось ${expected}`,
      );
    }
  }
  return next;
}

function runResetAdaptation(state: GameState, context: string): GameState {
  const next = resetAdaptation(state);
  const initial = state.config.adaptation.initial;
  check(
    next.day === state.day &&
      next.cash === state.cash &&
      next.ownerWithdrawn === state.ownerWithdrawn &&
      next.rngState === state.rngState,
    context,
    'сброс адаптации изменил день, кассу, владельца или RNG',
  );
  check(next.operations === state.operations, context, 'сброс адаптации изменил журнал операций');
  check(next.rules === state.rules, context, 'сброс адаптации изменил правила');
  check(
    next.automationEvents === state.automationEvents,
    context,
    'сброс адаптации изменил события автоматизации',
  );
  check(next.dailyStats === state.dailyStats, context, 'сброс адаптации изменил итоги дней');
  check(
    next.milestones === state.milestones && next.nextIds === state.nextIds,
    context,
    'сброс адаптации изменил вехи или счётчики',
  );
  check(next.adaptationEvents.length === 0, context, 'сброс адаптации не очистил журнал сигналов');
  check(
    next.adaptationResets.length === state.adaptationResets.length + 1,
    context,
    'сброс адаптации не добавил запись в журнал сбросов',
  );
  for (let index = 0; index < state.adaptationResets.length; index += 1) {
    check(
      next.adaptationResets[index] === state.adaptationResets[index],
      context,
      'сброс адаптации переписал прошлые записи',
    );
  }
  check(
    next.adaptationResets[next.adaptationResets.length - 1]?.day === state.day,
    context,
    'запись сброса адаптации должна содержать текущий день',
  );
  check(
    next.stores.length === state.stores.length,
    context,
    'сброс адаптации изменил число магазинов',
  );
  for (const nextStore of next.stores) {
    const previous = state.stores.find((storeEntry) => storeEntry.id === nextStore.id);
    check(previous !== undefined, context, `сброс адаптации добавил магазин ${nextStore.id}`);
    check(
      nextStore.format === previous.format &&
        nextStore.name === previous.name &&
        nextStore.openedDay === previous.openedDay,
      context,
      'сброс адаптации изменил паспорт магазина',
    );
    check(
      sameNumberMap(nextStore.stock, previous.stock),
      context,
      'сброс адаптации изменил остатки',
    );
    check(
      sameNumberMap(nextStore.prices, previous.prices),
      context,
      'сброс адаптации изменил цены',
    );
    for (const productId of PRODUCT_IDS) {
      check(
        nextStore.demandFactor[productId] === initial,
        context,
        `коэффициент ${productId}=${nextStore.demandFactor[productId]} после сброса должен быть ${initial}`,
      );
    }
  }
  return next;
}

function checkNewStoreIsEmpty(store: Store, state: GameState, context: string): void {
  for (const productId of PRODUCT_IDS) {
    check(
      store.stock[productId] === 0,
      context,
      `новый магазин ${store.id} открылся с остатком ${productId}=${store.stock[productId]}`,
    );
    check(
      store.demandFactor[productId] === state.config.adaptation.initial,
      context,
      `новый магазин ${store.id} открылся с коэффициентом ${productId}=${store.demandFactor[productId]}`,
    );
  }
}

function runUpgrade(state: GameState, kind: ExpansionKind, context: string): GameState {
  const before = snapshot(state);
  const result =
    kind === 'upgrade_shop'
      ? upgradeToShop(state)
      : kind === 'open_network'
        ? openNetwork(state)
        : openThirdStore(state);
  if (!result.ok) {
    const allowed =
      kind === 'upgrade_shop'
        ? SHOP_ERRORS
        : kind === 'open_network'
          ? NETWORK_ERRORS
          : STORE_ERRORS;
    expectUnchangedOnFailure(state, before, context, result.error.code, allowed);
    return state;
  }
  const { state: next, operation } = result.value;
  const def = UPGRADES[kind];
  check(operation.type === 'EXPANSION', context, 'развитие вернуло операцию не типа EXPANSION');
  check(
    operation.meta.kind === kind && operation.meta.title === def.title,
    context,
    'метаданные инвестиции не совпадают с конфигом',
  );
  check(
    operation.amount === def.cost && operation.cashDelta === -def.cost,
    context,
    'сумма инвестиции не совпадает со стоимостью',
  );
  check(
    operation.day === state.day,
    context,
    `инвестиция записана днём ${operation.day}, а не ${state.day}`,
  );
  check(
    next.day === state.day &&
      next.ownerWithdrawn === state.ownerWithdrawn &&
      next.rngState === state.rngState,
    context,
    'развитие изменило день, вывод владельцу или RNG',
  );
  check(
    next.cash === state.cash - def.cost,
    context,
    `касса после развития ${next.cash} ≠ ${state.cash - def.cost}`,
  );
  check(
    next.operations.length === state.operations.length + 1 &&
      next.operations[next.operations.length - 1] === operation,
    context,
    'развитие должно добавить ровно одну операцию в конец журнала',
  );
  check(
    next.rules === state.rules &&
      next.automationEvents === state.automationEvents &&
      next.adaptationEvents === state.adaptationEvents &&
      next.dailyStats === state.dailyStats &&
      next.adaptationResets === state.adaptationResets,
    context,
    'развитие затронуло несвязанные части состояния',
  );

  if (kind === 'upgrade_shop') {
    const nextStore = next.stores[0]!;
    const prevStore = state.stores[0]!;
    check(
      next.stores.length === state.stores.length && next.stores.length === 1,
      context,
      'апгрейд не должен менять число магазинов',
    );
    check(
      nextStore.id === prevStore.id && nextStore.format === 'shop',
      context,
      'ларьёк не стал магазином',
    );
    check(operation.storeId === prevStore.id, context, 'инвестиция апгрейда привязана не к ларьку');
    check(
      next.activeStoreId === state.activeStoreId,
      context,
      'апгрейд не должен менять активный магазин',
    );
    check(
      next.milestones.shopDay === (state.milestones.shopDay ?? state.day),
      context,
      'shopDay не совпадает с днём апгрейда',
    );
    check(
      next.milestones.networkDay === state.milestones.networkDay &&
        next.milestones.thirdStoreDay === state.milestones.thirdStoreDay,
      context,
      'апгрейд изменил чужие вехи',
    );
    check(
      next.nextIds.store === state.nextIds.store && next.nextIds.rule === state.nextIds.rule,
      context,
      'апгрейд изменил счётчики магазинов или правил',
    );
    check(sameNumberMap(nextStore.stock, prevStore.stock), context, 'апгрейд изменил остатки');
    check(sameNumberMap(nextStore.prices, prevStore.prices), context, 'апгрейд изменил цены');
    check(
      sameNumberMap(nextStore.demandFactor, prevStore.demandFactor),
      context,
      'апгрейд изменил коэффициенты спроса',
    );
    check(
      nextStore.name === prevStore.name && nextStore.openedDay === prevStore.openedDay,
      context,
      'апгрейд изменил имя или день открытия',
    );
    return next;
  }

  if (kind === 'open_network') {
    const prevFlagship = state.stores[0]!;
    const flagship = next.stores[0]!;
    check(
      next.stores.length === state.stores.length + 1 && next.stores.length === 2,
      context,
      'открытие сети должно добавить ровно один магазин',
    );
    check(
      flagship.id === prevFlagship.id &&
        flagship.format === 'network' &&
        flagship.name === FLAGSHIP_STORE_NAME,
      context,
      'магазин №1 не стал флагманом сети',
    );
    check(
      sameNumberMap(flagship.stock, prevFlagship.stock),
      context,
      'открытие сети изменило остатки флагмана',
    );
    check(
      sameNumberMap(flagship.prices, prevFlagship.prices),
      context,
      'открытие сети изменило цены флагмана',
    );
    check(
      sameNumberMap(flagship.demandFactor, prevFlagship.demandFactor),
      context,
      'открытие сети изменило коэффициенты флагмана',
    );
    const newStore = next.stores[1]!;
    check(
      newStore.id === generateId(ID_PREFIXES.store, state.nextIds.store),
      context,
      'id нового магазина не совпадает со счётчиком',
    );
    check(
      newStore.format === 'shop' && newStore.name === def.newStoreName,
      context,
      'новый магазин сети оформлен неверно',
    );
    check(newStore.openedDay === state.day, context, 'новый магазин открыт не текущим днём');
    check(
      operation.storeId === newStore.id,
      context,
      'инвестиция открытия сети привязана не к новому магазину',
    );
    check(
      next.activeStoreId === newStore.id,
      context,
      'активным после открытия сети должен стать новый магазин',
    );
    check(
      next.milestones.shopDay === state.milestones.shopDay,
      context,
      'открытие сети изменило shopDay',
    );
    check(
      next.milestones.networkDay === (state.milestones.networkDay ?? state.day),
      context,
      'networkDay не совпадает с днём открытия сети',
    );
    check(
      next.milestones.thirdStoreDay === state.milestones.thirdStoreDay,
      context,
      'открытие сети изменило thirdStoreDay',
    );
    check(
      next.nextIds.store === state.nextIds.store + 1 && next.nextIds.rule === state.nextIds.rule,
      context,
      'открытие сети неверно изменило счётчики',
    );
    checkNewStoreIsEmpty(newStore, state, context);
    return next;
  }

  // open_store — третья точка.
  check(
    next.stores.length === state.stores.length + 1 && next.stores.length === 3,
    context,
    'третья точка должна довести число магазинов до трёх',
  );
  for (let index = 0; index < state.stores.length; index += 1) {
    const previous = state.stores[index]!;
    const current = next.stores[index]!;
    check(
      current.id === previous.id &&
        current.format === previous.format &&
        current.name === previous.name &&
        current.openedDay === previous.openedDay,
      context,
      `открытие третьей точки изменило паспорт магазина ${previous.id}`,
    );
    check(
      sameNumberMap(current.stock, previous.stock),
      context,
      `открытие третьей точки изменило остатки магазина ${previous.id}`,
    );
    check(
      sameNumberMap(current.prices, previous.prices),
      context,
      `открытие третьей точки изменило цены магазина ${previous.id}`,
    );
    check(
      sameNumberMap(current.demandFactor, previous.demandFactor),
      context,
      `открытие третьей точки изменило коэффициенты магазина ${previous.id}`,
    );
  }
  const newStore = next.stores[2]!;
  check(
    newStore.id === generateId(ID_PREFIXES.store, state.nextIds.store),
    context,
    'id третьей точки не совпадает со счётчиком',
  );
  check(
    newStore.format === 'shop' && newStore.name === def.newStoreName,
    context,
    'третья точка оформлена неверно',
  );
  check(newStore.openedDay === state.day, context, 'третья точка открыта не текущим днём');
  check(
    operation.storeId === newStore.id,
    context,
    'инвестиция открытия точки привязана не к новой точке',
  );
  check(
    next.activeStoreId === newStore.id,
    context,
    'активной после открытия точки должна стать новая точка',
  );
  check(
    next.milestones.shopDay === state.milestones.shopDay &&
      next.milestones.networkDay === state.milestones.networkDay,
    context,
    'открытие третьей точки изменило прошлые вехи',
  );
  check(
    next.milestones.thirdStoreDay === (state.milestones.thirdStoreDay ?? state.day),
    context,
    'thirdStoreDay не совпадает с днём открытия точки',
  );
  check(
    next.nextIds.store === state.nextIds.store + 1 && next.nextIds.rule === state.nextIds.rule,
    context,
    'открытие третьей точки неверно изменило счётчики',
  );
  checkNewStoreIsEmpty(newStore, state, context);
  return next;
}

function runPlayDay(state: GameState, context: string): GameState {
  if (state.day > MAX_FUZZ_DAY) {
    // Предохранитель от квадратичного роста: к этому моменту игра уже прожила много дней.
    return state;
  }
  const next = playDay(state);
  expectHistoryPrefix(state, next, context, 1);
  return next;
}

function runPlayDays(state: GameState, days: number, context: string): GameState {
  check(
    Number.isInteger(days) && days >= BULK_MIN_DAYS && days <= BULK_MAX_DAYS,
    context,
    `генератор выдал недопустимое число дней ${days}`,
  );
  if (state.day > MAX_FUZZ_DAY) {
    return state;
  }
  const result = playDays(state, days);
  check(result.ok, context, `playDays вернул ошибку ${result.ok ? '' : result.error.code}`);
  const { state: next, report } = result.value;
  expectHistoryPrefix(state, next, context, days);
  expectPlayDaysReport(state, next, report, days, context);
  return next;
}

function executeCommand(state: GameState, command: FuzzCommand, context: string): GameState {
  switch (command.kind) {
    case 'buy':
      return runBuy(state, command, context);
    case 'sell':
      return runSell(state, command, context);
    case 'withdraw':
      return runWithdraw(state, command, context);
    case 'addRule':
      return runAddRule(state, command, context);
    case 'toggleRule':
      return runToggleRule(state, command, context);
    case 'playDay':
      return runPlayDay(state, context);
    case 'playDays':
      return runPlayDays(state, command.days, context);
    case 'setPrice':
      return runSetPrice(state, command, context);
    case 'resetAdaptation':
      return runResetAdaptation(state, context);
    case 'upgrade':
      return runUpgrade(state, command.expansion, context);
    default: {
      const unreachable: never = command;
      throw new Error(`${context}: неизвестная команда ${JSON.stringify(unreachable)}`);
    }
  }
}

// ── Финальная сверка, сохранение и разбор результата ─────────────────────────

function expectReconciliationOk(
  state: GameState,
  recon: Reconciliation,
  storeId: string | null,
  context: string,
): void {
  check(
    recon.overallOk,
    context,
    `overallOk=false (мост: ${recon.cashBridge.ok}, показатели: ${recon.crossCheck.ok}, остатки: ${recon.stock.ok})`,
  );
  check(
    recon.cashBridge.ok &&
      recon.cashBridge.chainOk &&
      recon.cashBridge.discrepancy === 0 &&
      recon.cashBridge.chainErrors.length === 0,
    context,
    `денежный мост не сошёлся: discrepancy=${recon.cashBridge.discrepancy}, ошибок цепочки ${recon.cashBridge.chainErrors.length}`,
  );
  check(
    recon.cashBridge.calculatedEnd === recon.cashBridge.actualEnd,
    context,
    `calculatedEnd=${recon.cashBridge.calculatedEnd} ≠ actualEnd=${recon.cashBridge.actualEnd}`,
  );
  check(
    recon.crossCheck.ok && recon.crossCheck.rows.every((row) => row.ok && row.discrepancy === 0),
    context,
    'сверка показателей с журналом не сошлась',
  );
  check(
    recon.stock.ok && recon.stock.rows.every((row) => row.ok && row.discrepancy === 0),
    context,
    'сверка остатков не сошлась',
  );
  check(
    recon.storeId === storeId,
    context,
    `storeId сверки ${String(recon.storeId)} ≠ ${String(storeId)}`,
  );
  check(
    recon.crossCheck.storeId === storeId,
    context,
    'охват сверки показателей не совпадает с магазином',
  );
  check(recon.stock.storeId === storeId, context, 'охват сверки остатков не совпадает с магазином');
  if (storeId !== null) {
    const store = state.stores.find((candidate) => candidate.id === storeId);
    check(store !== undefined, context, `магазин ${storeId} не найден`);
    check(
      recon.stock.rows.length === getAvailableProducts(store.format).length,
      context,
      `строк остатков ${recon.stock.rows.length} ≠ числу доступных товаров ${getAvailableProducts(store.format).length}`,
    );
    check(
      recon.stock.rows.every((row) => row.storeId === storeId),
      context,
      'в сверку остатков магазина попали чужие строки',
    );
  } else {
    const totalRows = state.stores.reduce(
      (total, store) => total + getAvailableProducts(store.format).length,
      0,
    );
    check(
      recon.stock.rows.length === totalRows,
      context,
      `строк остатков ${recon.stock.rows.length} ≠ ${totalRows}`,
    );
  }
  check(
    recon.owner.total === state.ownerWithdrawn,
    context,
    `owner.total=${recon.owner.total} ≠ state.ownerWithdrawn=${state.ownerWithdrawn}`,
  );
  check(
    recon.owner.period === recon.cashBridge.withdrawals,
    context,
    `owner.period=${recon.owner.period} ≠ выводам в денежном мосте ${recon.cashBridge.withdrawals}`,
  );
}

function checkFinalReconciliation(state: GameState, context: string): void {
  const rng = createRng((state.rngState ^ 0x5eed_1234) >>> 0);
  for (let periodIndex = 0; periodIndex < 5; periodIndex += 1) {
    const fromDay = rng.nextInt(1, state.day);
    const toDay = rng.nextInt(fromDay, state.day + 3);
    const period = { fromDay, toDay };
    const pc = `${context} / период ${fromDay}…${toDay} (#${periodIndex + 1})`;

    const business = getReconciliation(state, period);
    check(
      business.ok,
      pc,
      `сверка бизнеса вернула ошибку ${business.ok ? '' : `${business.error.code}: ${business.error.message}`}`,
    );
    if (business.ok) expectReconciliationOk(state, business.value, null, pc);

    for (const store of state.stores) {
      const storeResult = getReconciliation(state, period, store.id);
      check(
        storeResult.ok,
        pc,
        `сверка магазина ${store.id} вернула ошибку ${storeResult.ok ? '' : `${storeResult.error.code}: ${storeResult.error.message}`}`,
      );
      if (storeResult.ok)
        expectReconciliationOk(state, storeResult.value, store.id, `${pc} / магазин ${store.id}`);
    }
  }
}

// ── Генераторы команд ────────────────────────────────────────────────────────

/** Чаще выбираем ходовые товары (tier 1), но иногда и остальные — чтобы ловить отказы. */
const productIndexArb = fc.constantFrom(0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 5, 6, 7, 8);
const storeIndexArb = fc.integer({ min: 0, max: MAX_STORES - 1 });
const itemsArb = fc.array(
  fc.record({ productIndex: productIndexArb, qty: fc.integer({ min: 1, max: 20 }) }),
  { minLength: 0, maxLength: 3 },
);

const buyArb = fc.record({
  kind: fc.constant('buy' as const),
  storeIndex: storeIndexArb,
  items: itemsArb,
});
const sellArb = fc.record({
  kind: fc.constant('sell' as const),
  storeIndex: storeIndexArb,
  items: fc.array(
    fc.record({ productIndex: productIndexArb, qty: fc.integer({ min: 1, max: 12 }) }),
    { minLength: 0, maxLength: 3 },
  ),
});
const withdrawArb = fc.record({
  kind: fc.constant('withdraw' as const),
  amount: fc.oneof(
    { weight: 5, arbitrary: fc.integer({ min: 1, max: 500 }) },
    { weight: 3, arbitrary: fc.integer({ min: 1, max: 20_000 }) },
    { weight: 1, arbitrary: fc.constant(0) },
  ),
});
const addRuleArb = fc.record({
  kind: fc.constant('addRule' as const),
  storeIndex: storeIndexArb,
  productIndex: productIndexArb,
  threshold: fc.integer({ min: 0, max: 15 }),
  targetStock: fc.integer({ min: 1, max: 25 }),
});
const toggleRuleArb = fc.record({
  kind: fc.constant('toggleRule' as const),
  ruleIndex: fc.integer({ min: 0, max: 7 }),
});
const playDayArb = fc.record({ kind: fc.constant('playDay' as const) });
const playDaysArb = fc.record({
  kind: fc.constant('playDays' as const),
  days: fc.integer({ min: BULK_MIN_DAYS, max: Math.min(BULK_MAX_DAYS, 7) }),
});
const setPriceArb = fc.record({
  kind: fc.constant('setPrice' as const),
  storeIndex: storeIndexArb,
  productIndex: productIndexArb,
  price: fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: PRICE_MIN, max: 200 }) },
    { weight: 3, arbitrary: fc.integer({ min: PRICE_MIN, max: PRICE_MAX }) },
    { weight: 1, arbitrary: fc.constantFrom(0, -10, PRICE_MAX + 1, 99.5) },
  ),
});
const resetAdaptationArb = fc.record({ kind: fc.constant('resetAdaptation' as const) });
const upgradeArb = fc.record({
  kind: fc.constant('upgrade' as const),
  expansion: fc.constantFrom<ExpansionKind>('upgrade_shop', 'open_network', 'open_store'),
});

const commandArb: fc.Arbitrary<FuzzCommand> = fc.oneof(
  { weight: 20, arbitrary: buyArb },
  { weight: 14, arbitrary: sellArb },
  { weight: 7, arbitrary: withdrawArb },
  { weight: 9, arbitrary: addRuleArb },
  { weight: 4, arbitrary: toggleRuleArb },
  { weight: 18, arbitrary: playDayArb },
  { weight: 6, arbitrary: playDaysArb },
  { weight: 10, arbitrary: setPriceArb },
  { weight: 3, arbitrary: resetAdaptationArb },
  { weight: 9, arbitrary: upgradeArb },
);

const scenarioArb = fc.array(commandArb, { minLength: STEPS_PER_RUN, maxLength: STEPS_PER_RUN });
const gameSeedArb = fc.integer({ min: 1, max: 0x7fff_ffff });

// ── Настройки запуска и воспроизведение ──────────────────────────────────────

function readIntegerEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} должен быть целым числом, получено: ${raw}`);
  }
  return value;
}

function readVerboseEnv(): boolean {
  const raw = process.env.FC_VERBOSE;
  return raw === '1' || raw === 'true';
}

interface FuzzStats {
  runs: number;
  steps: number;
  failedActions: number;
  stages: { stall: number; shop: number; network: number };
  thirdStoreReached: number;
  resets: number;
  rulesAdded: number;
  autoExecuted: number;
  autoSkipped: number;
  maxDay: number;
  maxOperations: number;
}

const stats: FuzzStats = {
  runs: 0,
  steps: 0,
  failedActions: 0,
  stages: { stall: 0, shop: 0, network: 0 },
  thirdStoreReached: 0,
  resets: 0,
  rulesAdded: 0,
  autoExecuted: 0,
  autoSkipped: 0,
  maxDay: 1,
  maxOperations: 0,
};

function runScenario(gameSeed: number, commands: readonly FuzzCommand[]): GameState {
  let state = createNewGame(gameSeed, FIXED_DATE);
  const runContext = `seed=${gameSeed}`;
  assertInvariants(state, `${runContext} / старт`);

  commands.forEach((command, index) => {
    const context = `${runContext} / шаг ${index + 1} (${JSON.stringify(command)})`;
    const previous = state;
    state = executeCommand(state, command, context);
    if (state === previous && command.kind !== 'resetAdaptation') {
      // Команда не изменила ссылку на состояние: либо отказ, либо холостой ход (например, playDay после MAX_FUZZ_DAY).
    }
    assertInvariants(state, `${runContext} / после шага ${index + 1}`);
    stats.steps += 1;

    if (state.rules.length > previous.rules.length) stats.rulesAdded += 1;
    if (state.adaptationResets.length > previous.adaptationResets.length) stats.resets += 1;
    if (state.stores.length > previous.stores.length) {
      if (state.stores.length === 3) stats.thirdStoreReached += 1;
    }
    if (
      state.rngState === previous.rngState &&
      state.day === previous.day &&
      state.cash === previous.cash &&
      state.operations.length === previous.operations.length
    ) {
      // Возможен как отказ, так и холостая команда; для статистики отказов этого достаточно.
      stats.failedActions += 1;
    }
    stats.maxDay = Math.max(stats.maxDay, state.day);
    stats.maxOperations = Math.max(stats.maxOperations, state.operations.length);
  });

  stats.runs += 1;
  stats.stages[getBusinessStage(state)] += 1;
  for (const event of state.automationEvents) {
    if (event.status === 'executed') stats.autoExecuted += 1;
    else stats.autoSkipped += 1;
  }

  checkFinalReconciliation(state, `${runContext} / финальная сверка`);

  const raw = stringifySave(state, { now: FIXED_DATE });
  const parsed = parseSave(raw);
  check(
    parsed.ok,
    `${runContext} / сохранение и восстановление`,
    parsed.ok ? '' : `${parsed.error.code}: ${parsed.error.message}`,
  );
  assertInvariants(parsed.state, `${runContext} / после восстановления`);
  expect(parsed.state).toEqual(state);
  return state;
}

describe('fuzz: инварианты учёта на случайных последовательностях команд (T-18)', () => {
  const fcSeed = readIntegerEnv('FC_SEED');
  const fcPath = process.env.FC_PATH;
  const numericOptions: fc.Parameters<[number, FuzzCommand[]]> = {
    numRuns: NUM_RUNS,
    verbose: readVerboseEnv(),
    ...(fcSeed !== undefined ? { seed: fcSeed } : {}),
    ...(fcSeed !== undefined && fcPath ? { path: fcPath } : {}),
  };

  it(
    `${NUM_RUNS} прогонов × ${STEPS_PER_RUN} шагов: после каждого шага — инварианты 3.3, в конце — сверка, сохранение и восстановление`,
    { timeout: 60_000 },
    async () => {
      // В fast-check 5 assert асинхронный: без await отказ стал бы unhandled rejection.
      await fc.assert(
        fc.property(gameSeedArb, scenarioArb, (gameSeed, commands) => {
          runScenario(gameSeed, commands);
        }),
        numericOptions,
      );

      if (process.env.FC_STATS === '1' || process.env.FC_STATS === 'true') {
        console.info(`[fuzz] ${JSON.stringify(stats)}`);
      }
    },
  );

  it('проверяет сохранённую часть истории при первом переполнении журнала за несколько дней', () => {
    let before = createNewGame(1, FIXED_DATE);
    for (let day = 0; day < 124; day++) before = playDay(before);
    expect(before.adaptationEvents).toHaveLength(496);
    const bulk = playDays(before, 2);
    if (!bulk.ok) throw new Error(bulk.error.message);
    const after = bulk.value.state;
    expectHistoryPrefix(before, after, 'первое переполнение', 2);
    expect(after.adaptationEvents[0]).toBe(before.adaptationEvents[4]);
    const reordered = after.adaptationEvents.slice();
    reordered[0] = reordered[1]!;
    expect(() =>
      expectHistoryPrefix(before, { ...after, adaptationEvents: reordered }, 'подмена', 2),
    ).toThrow('журнал адаптации изменён в прошлом');
  });

  it('генератор покрывает все виды команд и допустимые диапазоны', async () => {
    const samples = await fc.sample(fc.tuple(gameSeedArb, scenarioArb), {
      numRuns: 30,
      seed: 20260105,
    });
    const kinds = new Set<string>();
    for (const [gameSeed, commands] of samples) {
      expect(gameSeed).toBeGreaterThanOrEqual(1);
      expect(commands).toHaveLength(STEPS_PER_RUN);
      for (const command of commands) {
        kinds.add(command.kind);
        if (command.kind === 'playDays') {
          expect(command.days).toBeGreaterThanOrEqual(BULK_MIN_DAYS);
          expect(command.days).toBeLessThanOrEqual(7);
        }
        if (command.kind === 'upgrade') {
          expect(['upgrade_shop', 'open_network', 'open_store']).toContain(command.expansion);
        }
      }
    }
    expect([...kinds].sort()).toEqual([
      'addRule',
      'buy',
      'playDay',
      'playDays',
      'resetAdaptation',
      'sell',
      'setPrice',
      'toggleRule',
      'upgrade',
      'withdraw',
    ]);
  });
});
