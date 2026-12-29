import { CATEGORY_LABELS, FORMAT_LABELS, PRODUCT_CATALOG, TIER_LABELS } from '@/domain/config';
import { formatRub } from '@/domain/money';
import type { StockStatus } from '@/domain/products';
import type {
  AutomationEvent,
  Operation,
  OperationSource,
  OperationType,
  ProductCategory,
  ProductDef,
} from '@/domain/types';
import type { Tone } from './tone';

export { CATEGORY_LABELS, FORMAT_LABELS, TIER_LABELS };

/** Подписи типов операций для журнала и отчётов. */
export const OPERATION_TYPE_LABELS: Record<OperationType, string> = {
  PURCHASE: 'Поставка',
  SALE: 'Продажа',
  WITHDRAWAL: 'Вывод',
  EXPANSION: 'Развитие',
};

export const OPERATION_TYPE_TONES: Record<OperationType, Tone> = {
  PURCHASE: 'mustard',
  SALE: 'forest',
  WITHDRAWAL: 'ink',
  EXPANSION: 'tomato',
};

export const SOURCE_LABELS: Record<OperationSource, string> = {
  manual: 'вручную',
  auto: 'авто',
  simulation: 'симуляция',
};

export const STOCK_STATUS_LABELS: Record<StockStatus, string> = {
  ok: 'в наличии',
  low: 'заканчивается',
  out: 'нет',
};

export const STOCK_STATUS_TONES: Record<StockStatus, Tone> = {
  ok: 'forest',
  low: 'mustard',
  out: 'tomato',
};

export const CATEGORY_TONES: Record<ProductCategory, Tone> = {
  drinks: 'forest',
  grocery: 'mustard',
  snacks: 'tomato',
  dairy: 'mint',
  household: 'ink',
};

/** Название товара по id (для данных из внешних источников — с запасным вариантом). */
export function productName(productId: string): string {
  return PRODUCT_CATALOG[productId as keyof typeof PRODUCT_CATALOG]?.name ?? productId;
}

/** Иконка товара по id. */
export function productIcon(productId: string): string {
  return PRODUCT_CATALOG[productId as keyof typeof PRODUCT_CATALOG]?.icon ?? '📦';
}

/** Краткий состав операции: «Вода 0,5 л ×12, Хлеб ×8». */
export function describeOperationItems(operation: Operation): string {
  if (operation.type === 'WITHDRAWAL') {
    return 'Вывод владельцу';
  }
  if (operation.type === 'EXPANSION') {
    return operation.meta.title;
  }
  if (operation.items.length === 0) {
    return '—';
  }
  return operation.items
    .map((item) => `${productIcon(item.productId)} ${productName(item.productId)} ×${item.qty}`)
    .join(', ');
}

/** Суммарное количество единиц в операции (0 для вывода и развития). */
export function operationUnits(operation: Operation): number {
  if (operation.type !== 'PURCHASE' && operation.type !== 'SALE') {
    return 0;
  }
  return operation.items.reduce((sum, item) => sum + item.qty, 0);
}

/** Текст «не хватило N ₽» для пропущенного правила. */
export function describeShortfall(shortfall: number): string {
  return `не хватило ${formatRub(shortfall)}`;
}

/** Короткое описание результата события автоматизации. */
export function describeAutomationEvent(event: AutomationEvent): string {
  if (event.status === 'executed') {
    return `Сработало в день ${event.day}: +${event.qty} шт, −${formatRub(event.cost)}`;
  }
  return `Пропущено в день ${event.day}: ${describeShortfall(event.shortfall)}`;
}

/** Склонение этапа для подсказок о товарах. */
export function stageForTier(product: ProductDef): string {
  return TIER_LABELS[product.tier];
}
