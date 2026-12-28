import {
  FORMAT_LABELS,
  MAX_TIER_BY_FORMAT,
  PRODUCT_CATALOG,
  PRODUCTS,
  TIER_LABELS,
  TRAFFIC_BY_FORMAT,
} from './config';
import type { ProductDef, ProductId, StoreFormat } from './types';

/**
 * Справочник товаров и производные от него подсказки для интерфейса.
 * Сами числа каталога живут в `config.ts` — здесь только выборки и расчёты.
 */

/** Статус остатка товара для подсветки на полке и в таблицах. */
export type StockStatus = 'out' | 'low' | 'ok';

/** Товар по id. Для неизвестного id возвращает undefined (защита от данных извне). */
export function getProduct(productId: ProductId): ProductDef | undefined {
  return PRODUCT_CATALOG[productId];
}

/** Все товары каталога в порядке отображения (9 штук). */
export function getAllProducts(): readonly ProductDef[] {
  return PRODUCTS;
}

/** Коэффициент трафика формата магазина: ларёк 1.0, магазин 1.8, сеть 2.2. */
export function getTraffic(format: StoreFormat): number {
  return TRAFFIC_BY_FORMAT[format];
}

/** Доступен ли товар в магазине данного формата (tier ≤ максимального для формата). */
export function isProductAvailable(format: StoreFormat, productId: ProductId): boolean {
  const product = PRODUCT_CATALOG[productId];
  if (!product) {
    return false;
  }
  return product.tier <= MAX_TIER_BY_FORMAT[format];
}

/**
 * Товары, доступные в магазине формата: ларёк — 4, магазин — 7, сеть — 9.
 * Порядок — как в каталоге.
 */
export function getAvailableProducts(format: StoreFormat): ProductDef[] {
  const maxTier = MAX_TIER_BY_FORMAT[format];
  return PRODUCTS.filter((product) => product.tier <= maxTier);
}

/** Маржа на единицу товара в рублях: цена продажи − закупка. Может быть отрицательной. */
export function getMargin(product: ProductDef, price: number): number {
  return price - product.cost;
}

/** Маржа в процентах от цены продажи (0, если цена не положительна). */
export function getMarginPercent(product: ProductDef, price: number): number {
  if (price <= 0) {
    return 0;
  }
  return ((price - product.cost) / price) * 100;
}

/**
 * Статус остатка:
 * - `out` — товара нет (продать нельзя);
 * - `low` — остатка меньше ожидаемого дневного интереса `baseDemand × factor`,
 *   то есть полки не дотягивают до одного дня торговли;
 * - `ok` — запаса хватает хотя бы на ожидаемый день.
 *
 * `factor` — коэффициент адаптации спроса (по умолчанию 1.0); нулевое или
 * некорректное значение трактуется как 1.0, чтобы не прятать низкий остаток.
 */
export function getStockStatus(stock: number, product: ProductDef, factor = 1): StockStatus {
  if (stock <= 0) {
    return 'out';
  }
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const expectedDailyInterest = product.baseDemand * safeFactor;
  return stock < expectedDailyInterest ? 'low' : 'ok';
}

/** Пояснение, почему товар недоступен в магазине этого формата. */
export function unavailableProductMessage(product: ProductDef, format: StoreFormat): string {
  return `Товар «${product.name}» недоступен в формате «${FORMAT_LABELS[format]}»: он откроется на этапе «${TIER_LABELS[product.tier]}».`;
}
