/**
 * Доменные типы игры «От ларька до сети».
 *
 * Файл не содержит логики и не импортирует ничего, кроме типов, —
 * его можно безопасно использовать и в домене, и в UI, и в тестах.
 */

export type ProductId =
  | 'water'
  | 'bread'
  | 'chocolate'
  | 'chips'
  | 'milk'
  | 'coffee'
  | 'batteries'
  | 'icecream'
  | 'energy';

export type ProductCategory = 'drinks' | 'grocery' | 'snacks' | 'dairy' | 'household';

/** Уровень ассортимента: 1 — ларёк, 2 — магазин, 3 — сеть. */
export type ProductTier = 1 | 2 | 3;

/** Формат конкретной точки. */
export type StoreFormat = 'stall' | 'shop' | 'network';

/** Этап развития бизнеса (определяет лимиты и доступные механики). */
export type BusinessStage = 'stall' | 'shop' | 'network';

export type OperationType = 'PURCHASE' | 'SALE' | 'WITHDRAWAL' | 'EXPANSION';

export type ExpansionKind = 'upgrade_shop' | 'open_network' | 'open_store';

export type PurchaseSource = 'manual' | 'auto';
export type SaleSource = 'manual' | 'simulation';
export type OperationSource = 'manual' | 'auto' | 'simulation';

export interface ProductDef {
  id: ProductId;
  name: string;
  icon: string;
  category: ProductCategory;
  /** Закупочная цена у поставщика, целые рубли. */
  cost: number;
  /** Базовая розничная цена, целые рубли. */
  basePrice: number;
  /** Базовый спрос, шт/день при трафике 1.0 и коэффициенте 1.0. */
  baseDemand: number;
  /** Ценовая эластичность спроса. */
  elasticity: number;
  tier: ProductTier;
}

/** Числовые значения по каждому товару каталога (все 9 ключей обязательны). */
export type ProductNumberMap = Record<ProductId, number>;

export interface Store {
  id: string;
  name: string;
  format: StoreFormat;
  openedDay: number;
  stock: ProductNumberMap;
  /** Розничные цены магазина, целые рубли. */
  prices: ProductNumberMap;
  /** Коэффициент адаптации спроса для пары магазин×товар, старт 1.0. */
  demandFactor: ProductNumberMap;
}

export interface Customer {
  name: string;
  /** Эмодзи-аватар покупателя. */
  avatar: string;
}

/** Данные одного магазина за прошедший день — вход для адаптации спроса. */
export interface StoreDaySales {
  storeId: string;
  day: number;
  /** Остаток на начало дня (после утренней автоматизации). */
  stockStart: ProductNumberMap;
  /** Базовое ожидание без коэффициента адаптации и шума (может быть дробным). */
  baseInterest: ProductNumberMap;
  /** Целевой интерес после коэффициента адаптации и шума, целые единицы. */
  interest: ProductNumberMap;
  /** Фактически продано, шт. */
  sold: ProductNumberMap;
  /** Упущено из-за нехватки остатка, шт. */
  lost: ProductNumberMap;
}

/** Результат утреннего хука автоматизации в playDay. */
export interface AutomationHookResult {
  state: GameState;
  /** Только новые события автоматизации, созданные в это утро. */
  events: AutomationEvent[];
}

/** Результат хука адаптации в playDay. */
export interface AdaptationHookResult {
  state: GameState;
  /** Только новые сигналы адаптации, созданные после этого дня. */
  events: AdaptationEvent[];
}

/** Единица измерения условия развития для отображения прогресса. */
export type UpgradeConditionUnit = 'money' | 'count' | 'flag';

/** Одно условие перехода на следующий этап. */
export interface UpgradeCondition {
  label: string;
  current: number;
  target: number;
  met: boolean;
  unit: UpgradeConditionUnit;
}

/** Опция развития бизнеса с условиями, стоимостью и выгодами. */
export interface UpgradeOption {
  id: ExpansionKind;
  title: string;
  eligible: boolean;
  /** true — этот переход уже выполнен и повторно недоступен. */
  completed: boolean;
  conditions: UpgradeCondition[];
  cost: number;
  unlocks: string[];
  actionLabel: string;
}

interface OperationBase {
  id: string;
  /** Порядковый номер операции (совпадает с номером в id), сквозной по игре. */
  seq: number;
  day: number;
  storeId: string | null;
  source: OperationSource;
  amount: number;
  cashDelta: number;
  cashBefore: number;
  cashAfter: number;
}

export interface PurchaseItem {
  productId: ProductId;
  qty: number;
  unitCost: number;
  stockBefore: number;
  stockAfter: number;
}

export interface SaleItem {
  productId: ProductId;
  qty: number;
  unitPrice: number;
  stockBefore: number;
  stockAfter: number;
}

export interface PurchaseOperation extends OperationBase {
  type: 'PURCHASE';
  storeId: string;
  source: PurchaseSource;
  items: PurchaseItem[];
  supplier: string;
  /** Заполняется, если закупка создана правилом автоматизации. */
  ruleId?: string;
}

export interface SaleOperation extends OperationBase {
  type: 'SALE';
  storeId: string;
  source: SaleSource;
  items: SaleItem[];
  customer: Customer;
}

export interface WithdrawalOperation extends OperationBase {
  type: 'WITHDRAWAL';
  storeId: null;
  source: 'manual';
  items: [];
  /** Сколько денег ушло владельцу (совпадает с |cashDelta|). */
  ownerDelta: number;
}

export interface ExpansionMeta {
  kind: ExpansionKind;
  title: string;
}

export interface ExpansionOperation extends OperationBase {
  type: 'EXPANSION';
  storeId: string;
  source: 'manual';
  items: [];
  meta: ExpansionMeta;
}

export type Operation =
  PurchaseOperation | SaleOperation | WithdrawalOperation | ExpansionOperation;

/** Позиция любой операции с товарами. */
export type OperationItem = PurchaseItem | SaleItem;

export interface AutomationRule {
  id: string;
  storeId: string;
  productId: ProductId;
  enabled: boolean;
  /** Заказывать, если остаток ≤ threshold. */
  threshold: number;
  /** Заказать до targetStock (qty = targetStock − остаток). */
  targetStock: number;
  createdDay: number;
}

interface AutomationEventBase {
  id: string;
  day: number;
  ruleId: string;
  storeId: string;
  productId: ProductId;
  stockBefore: number;
  stockAfter: number;
  cashBefore: number;
  cashAfter: number;
  /** Количество, которое правило хотело заказать. */
  qty: number;
  /** Стоимость заказа (для пропуска — требуемая сумма). */
  cost: number;
}

export interface AutomationExecutedEvent extends AutomationEventBase {
  status: 'executed';
  /** Операция PURCHASE, созданная этим срабатыванием. */
  opId: string;
}

export interface AutomationSkippedEvent extends AutomationEventBase {
  status: 'skipped_insufficient_funds';
  /** Сколько денег не хватило: cost − cashBefore. */
  shortfall: number;
}

export type AutomationEvent = AutomationExecutedEvent | AutomationSkippedEvent;

export interface AdaptationConfig {
  initial: number;
  alpha: number;
  beta: number;
  min: number;
  max: number;
}

export interface AdaptationEvent {
  day: number;
  storeId: string;
  productId: ProductId;
  /** Фактически продано за день, шт. */
  sold: number;
  /** Базовое ожидание без коэффициента и шума. */
  baseInterest: number;
  ratio: number;
  factorBefore: number;
  factorAfter: number;
  /** true — день исключён из обучения из-за дефицита товара. */
  censored: boolean;
}

export interface DaySummary {
  day: number;
  storeId: string;
  receipts: number;
  unitsSold: number;
  revenue: number;
  lostUnits: number;
  lostRevenue: number;
  automationEvents: number;
  /** Число нецензурированных обновлений коэффициентов за день. */
  adaptationUpdates: number;
  /** Краткий список изменившихся коэффициентов этого магазина за день. */
  adaptationChanges?: AdaptationChange[];
}

/** Изменение коэффициента адаптации по паре магазин×товар за период (для отчёта массового прогона). */
export interface AdaptationChange {
  storeId: string;
  productId: ProductId;
  factorBefore: number;
  factorAfter: number;
  /** factorAfter − factorBefore. */
  delta: number;
}

export interface BulkOperationsCreated {
  purchase: number;
  sale: number;
  withdrawal: number;
  expansion: number;
}

export interface BulkAutomationReport {
  executed: number;
  skipped: number;
  skippedInsufficientFunds: number;
  purchasedAmount: number;
}

export interface BulkAdaptationReport {
  updates: number;
  censored: number;
  topGrowth: AdaptationChange[];
  topDecline: AdaptationChange[];
}

/** Итог массовой генерации N игровых дней (playDays). */
export interface BulkReport {
  fromDay: number;
  toDay: number;
  daysPlayed: number;
  operationsCreated: BulkOperationsCreated;
  revenue: number;
  purchases: number;
  expansion: number;
  withdrawals: number;
  operatingResult: number;
  cashStart: number;
  cashEnd: number;
  receipts: number;
  unitsSold: number;
  lostUnits: number;
  lostRevenue: number;
  automation: BulkAutomationReport;
  adaptation: BulkAdaptationReport;
  /** Дни, за которые не было ни одного события (например, пустой ассортимент). */
  emptyDays?: number;
}

export interface Milestones {
  shopDay: number | null;
  networkDay: number | null;
  thirdStoreDay: number | null;
}

export interface NextIds {
  operation: number;
  rule: number;
  automationEvent: number;
  store: number;
}

export interface GameConfigState {
  adaptation: AdaptationConfig;
}

export interface OnboardingState {
  dismissed: boolean;
}

export interface GameState {
  version: number;
  createdAt: string;
  day: number;
  /** Касса бизнеса (общая для всех магазинов), целые рубли. */
  cash: number;
  /** Касса на старте игры — база для сверки. */
  initialCash: number;
  /** Сколько всего забрал владелец (отдельно от кассы). */
  ownerWithdrawn: number;
  stores: Store[];
  activeStoreId: string;
  operations: Operation[];
  rules: AutomationRule[];
  automationEvents: AutomationEvent[];
  adaptationEvents: AdaptationEvent[];
  adaptationResets: { day: number }[];
  dailyStats: DaySummary[];
  milestones: Milestones;
  config: GameConfigState;
  rngState: number;
  nextIds: NextIds;
  onboarding: OnboardingState;
}

/** Типизированная ошибка бизнес-правила: код для логики, message — для игрока. */
export interface GameError {
  code: string;
  message: string;
  details?: Record<string, number | string>;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: GameError };
