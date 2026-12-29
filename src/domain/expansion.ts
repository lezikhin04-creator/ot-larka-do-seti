import { getBusinessStage, getStageBenefits, STAGE_LABELS } from './capabilities';
import { FLAGSHIP_STORE_NAME, ID_PREFIXES, MAX_STORES, PRODUCT_IDS, UPGRADES } from './config';
import { generateId } from './ids';
import { formatRub } from './money';
import { createBasePrices } from './newGame';
import { applyOperation, getStore } from './operations';
import { fail, ok } from './result';
import { getTotalRevenue } from './selectors';
import type {
  ExpansionKind,
  ExpansionOperation,
  GameState,
  ProductNumberMap,
  Result,
  Store,
  StoreFormat,
  UpgradeCondition,
  UpgradeOption,
} from './types';

export { getTotalRevenue };

/**
 * Развитие бизнеса: «Ларёк → Магазин → Сеть → третья точка».
 *
 * Условия перехода проверяются и в селекторе `getUpgradeOptions` (для панели
 * развития), и повторно в каждом экшене — обойти проверку через UI нельзя.
 * Любой переход оплачивается одной операцией EXPANSION и не меняет прошлые
 * операции журнала.
 */

export interface ExpansionSuccess {
  state: GameState;
  operation: ExpansionOperation;
}

// ── Селекторы ────────────────────────────────────────────────────────────────

/** Активный магазин (для сцены и действий); если id не найден — первый магазин. */
export function getActiveStore(state: GameState): Store {
  const active = state.stores.find((store) => store.id === state.activeStoreId);
  const store = active ?? state.stores[0];
  if (!store) {
    throw new Error('getActiveStore: в состоянии нет ни одного магазина');
  }
  return store;
}

/** Переключает активный магазин. Несуществующий магазин — ошибка STORE_NOT_FOUND. */
export function setActiveStore(state: GameState, storeId: string): Result<GameState> {
  const store = getStore(state, storeId);
  if (!store) {
    return fail('STORE_NOT_FOUND', 'Магазин не найден.', { storeId });
  }
  if (state.activeStoreId === storeId) {
    return ok(state);
  }
  return ok({ ...state, activeStoreId: storeId });
}

function moneyCondition(label: string, current: number, target: number): UpgradeCondition {
  return { label, current, target, met: current >= target, unit: 'money' };
}

function flagCondition(label: string, value: boolean): UpgradeCondition {
  return { label, current: value ? 1 : 0, target: 1, met: value, unit: 'flag' };
}

function countCondition(label: string, current: number, target: number): UpgradeCondition {
  return { label, current, target, met: current >= target, unit: 'count' };
}

function makeOption(
  kind: ExpansionKind,
  conditions: UpgradeCondition[],
  completed: boolean,
): UpgradeOption {
  const def = UPGRADES[kind];
  return {
    id: kind,
    title: def.title,
    eligible: !completed && conditions.every((condition) => condition.met),
    completed,
    conditions,
    cost: def.cost,
    unlocks: getStageBenefits(kind),
    actionLabel: def.title,
  };
}

/**
 * Все три перехода с прогрессом по условиям.
 * Выполненный переход остаётся в списке (completed: true, eligible: false),
 * чтобы интерфейс мог показать его как пройденный этап.
 */
export function getUpgradeOptions(state: GameState): UpgradeOption[] {
  const first = state.stores[0];
  const stage = getBusinessStage(state);
  const revenue = getTotalRevenue(state);
  const cash = state.cash;
  const freeStoreSlots = Math.max(0, MAX_STORES - state.stores.length);

  const revenueCondition = (kind: ExpansionKind): UpgradeCondition =>
    moneyCondition('Накопленная выручка', revenue, UPGRADES[kind].requiredRevenue);
  const cashCondition = (kind: ExpansionKind): UpgradeCondition =>
    moneyCondition('Касса', cash, UPGRADES[kind].requiredCash);

  const shopCompleted = first !== undefined && first.format !== 'stall';
  const upgradeShop = makeOption(
    'upgrade_shop',
    [
      flagCondition('Магазин №1 в формате «Ларёк»', first?.format === 'stall'),
      revenueCondition('upgrade_shop'),
      cashCondition('upgrade_shop'),
    ],
    shopCompleted,
  );

  const networkCompleted = stage === 'network';
  const openNetwork = makeOption(
    'open_network',
    [
      flagCondition('Магазин №1 в формате «Магазин»', first?.format === 'shop'),
      countCondition('Свободная точка для открытия', freeStoreSlots, 1),
      revenueCondition('open_network'),
      cashCondition('open_network'),
    ],
    networkCompleted,
  );

  const thirdStoreCompleted =
    state.milestones.thirdStoreDay !== null || state.stores.length >= MAX_STORES;
  const openStore = makeOption(
    'open_store',
    [
      flagCondition('Сеть открыта', stage === 'network'),
      countCondition('Свободная точка для открытия', freeStoreSlots, 1),
      revenueCondition('open_store'),
      cashCondition('open_store'),
    ],
    thirdStoreCompleted,
  );

  return [upgradeShop, openNetwork, openStore];
}

function describeUnmetConditions(option: UpgradeOption): string {
  return option.conditions
    .filter((condition) => !condition.met)
    .map((condition) => {
      if (condition.unit === 'money') {
        return `${condition.label}: ${formatRub(condition.current)} из ${formatRub(condition.target)}`;
      }
      if (condition.unit === 'flag') {
        return `${condition.label}: пока нет`;
      }
      return `${condition.label}: ${condition.current} из ${condition.target}`;
    })
    .join('; ');
}

function optionById(state: GameState, kind: ExpansionKind): UpgradeOption {
  const option = getUpgradeOptions(state).find((candidate) => candidate.id === kind);
  if (!option) {
    throw new Error(`expansion: опция «${kind}» не найдена`);
  }
  return option;
}

// ── Создание магазинов ───────────────────────────────────────────────────────

function createNumberMap(fill: (productId: (typeof PRODUCT_IDS)[number]) => number) {
  const map = {} as ProductNumberMap;
  for (const productId of PRODUCT_IDS) {
    map[productId] = fill(productId);
  }
  return map;
}

function createStore(state: GameState, name: string, format: StoreFormat, id: string): Store {
  return {
    id,
    name,
    format,
    openedDay: state.day,
    stock: createNumberMap(() => 0),
    prices: createBasePrices(),
    demandFactor: createNumberMap(() => state.config.adaptation.initial),
  };
}

function createExpansionOperation(
  state: GameState,
  kind: ExpansionKind,
  storeId: string,
): ExpansionOperation {
  const def = UPGRADES[kind];
  const seq = state.nextIds.operation;
  return {
    id: generateId(ID_PREFIXES.operation, seq),
    seq,
    day: state.day,
    type: 'EXPANSION',
    storeId,
    source: 'manual',
    items: [],
    amount: def.cost,
    cashDelta: -def.cost,
    cashBefore: state.cash,
    cashAfter: state.cash - def.cost,
    meta: { kind, title: def.title },
  };
}

// ── Экшены развития ──────────────────────────────────────────────────────────

/**
 * Модернизирует ларёк до магазина.
 * Ошибки: `ALREADY_UPGRADED`, `UPGRADE_NOT_AVAILABLE` (с перечнем невыполненных условий).
 */
export function upgradeToShop(state: GameState): Result<ExpansionSuccess> {
  const first = state.stores[0];
  if (!first) {
    return fail('UPGRADE_NOT_AVAILABLE', 'В игре нет магазина для модернизации.');
  }
  if (first.format !== 'stall') {
    return fail('ALREADY_UPGRADED', 'Ларёк уже модернизирован: повторный апгрейд недоступен.');
  }

  const option = optionById(state, 'upgrade_shop');
  if (!option.eligible) {
    return fail(
      'UPGRADE_NOT_AVAILABLE',
      `Модернизация пока недоступна: ${describeUnmetConditions(option)}.`,
      { cost: option.cost },
    );
  }

  const operation = createExpansionOperation(state, 'upgrade_shop', first.id);
  const prepared: GameState = {
    ...state,
    stores: state.stores.map((store) =>
      store.id === first.id ? { ...store, format: 'shop' } : store,
    ),
    milestones: {
      ...state.milestones,
      shopDay: state.milestones.shopDay ?? state.day,
    },
  };

  return ok({ state: applyOperation(prepared, operation), operation });
}

/**
 * Открывает сеть: магазин №1 становится флагманом `network` («Центральный магазин»),
 * создаётся магазин №2 «Магазин на углу» формата `shop`, активным становится новый магазин.
 * Ошибки: `NETWORK_ALREADY_OPEN`, `NETWORK_NOT_AVAILABLE`.
 */
export function openNetwork(state: GameState): Result<ExpansionSuccess> {
  if (getBusinessStage(state) === 'network') {
    return fail('NETWORK_ALREADY_OPEN', 'Сеть уже открыта.');
  }

  const option = optionById(state, 'open_network');
  if (!option.eligible) {
    return fail(
      'NETWORK_NOT_AVAILABLE',
      `Открытие сети пока недоступно: ${describeUnmetConditions(option)}.`,
      { cost: option.cost },
    );
  }

  const def = UPGRADES.open_network;
  const newStoreId = generateId(ID_PREFIXES.store, state.nextIds.store);
  const newStore = createStore(state, def.newStoreName ?? 'Новый магазин', 'shop', newStoreId);
  const operation = createExpansionOperation(state, 'open_network', newStoreId);

  const prepared: GameState = {
    ...state,
    stores: [
      ...state.stores.map((store) =>
        store.id === state.stores[0]?.id
          ? { ...store, name: FLAGSHIP_STORE_NAME, format: 'network' as const }
          : store,
      ),
      newStore,
    ],
    activeStoreId: newStore.id,
    milestones: {
      ...state.milestones,
      networkDay: state.milestones.networkDay ?? state.day,
    },
    nextIds: { ...state.nextIds, store: state.nextIds.store + 1 },
  };

  return ok({ state: applyOperation(prepared, operation), operation });
}

/**
 * Открывает третью точку «Точка в спальном районе» формата `shop`.
 * Четвёртый магазин открыть нельзя (`STORE_LIMIT_REACHED`).
 * Ошибки: `STORE_LIMIT_REACHED`, `THIRD_STORE_NOT_AVAILABLE`.
 */
export function openThirdStore(state: GameState): Result<ExpansionSuccess> {
  if (getBusinessStage(state) === 'network' && state.stores.length >= MAX_STORES) {
    return fail(
      'STORE_LIMIT_REACHED',
      `В сети уже ${MAX_STORES} магазина — больше открыть нельзя.`,
      { maxStores: MAX_STORES },
    );
  }

  const option = optionById(state, 'open_store');
  if (option.completed) {
    return fail(
      'THIRD_STORE_NOT_AVAILABLE',
      'Третья точка уже открыта: повторное открытие недоступно.',
    );
  }
  if (!option.eligible) {
    return fail(
      'THIRD_STORE_NOT_AVAILABLE',
      `Открытие третьей точки пока недоступно: ${describeUnmetConditions(option)}.`,
      { cost: option.cost },
    );
  }

  const def = UPGRADES.open_store;
  const newStoreId = generateId(ID_PREFIXES.store, state.nextIds.store);
  const newStore = createStore(state, def.newStoreName ?? 'Новый магазин', 'shop', newStoreId);
  const operation = createExpansionOperation(state, 'open_store', newStoreId);

  const prepared: GameState = {
    ...state,
    stores: [...state.stores, newStore],
    activeStoreId: newStore.id,
    milestones: {
      ...state.milestones,
      thirdStoreDay: state.milestones.thirdStoreDay ?? state.day,
    },
    nextIds: { ...state.nextIds, store: state.nextIds.store + 1 },
  };

  return ok({ state: applyOperation(prepared, operation), operation });
}

/** Подпись этапа для сообщений (реэкспорт из capabilities для удобства). */
export { STAGE_LABELS };
