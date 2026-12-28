import { PRICE_MAX, PRICE_MIN } from './config';
import { formatRub } from './money';
import { getStore } from './operations';
import { getProduct, isProductAvailable, unavailableProductMessage } from './products';
import { fail, ok } from './result';
import type { GameState, ProductId, Result } from './types';

/**
 * Изменение розничной цены товара в конкретном магазине.
 *
 * Цена — целое число рублей от 1 до 9 999. Изменение цены не создаёт денежной
 * операции (деньги не двигаются), но сохраняется в состоянии и влияет
 * на будущий спрос; в уже созданных продажах остаётся старая цена.
 */
export function setPrice(
  state: GameState,
  storeId: string,
  productId: ProductId,
  price: number,
): Result<GameState> {
  const store = getStore(state, storeId);
  if (!store) {
    return fail('STORE_NOT_FOUND', 'Магазин не найден.');
  }

  const product = getProduct(productId);
  if (!product) {
    return fail('PRODUCT_UNAVAILABLE', 'Такого товара нет в каталоге.');
  }
  if (!isProductAvailable(store.format, productId)) {
    return fail('PRODUCT_UNAVAILABLE', unavailableProductMessage(product, store.format), {
      productId,
      requiredTier: product.tier,
    });
  }

  if (
    typeof price !== 'number' ||
    !Number.isInteger(price) ||
    price < PRICE_MIN ||
    price > PRICE_MAX
  ) {
    return fail(
      'INVALID_PRICE',
      `Цена должна быть целым числом от ${formatRub(PRICE_MIN)} до ${formatRub(PRICE_MAX)}.`,
      { min: PRICE_MIN, max: PRICE_MAX },
    );
  }

  if (store.prices[productId] === price) {
    // Цена не изменилась — возвращаем то же состояние, чтобы не будить автосохранение.
    return ok(state);
  }

  const stores = state.stores.map((candidate) =>
    candidate.id === store.id
      ? { ...candidate, prices: { ...candidate.prices, [productId]: price } }
      : candidate,
  );

  return ok({ ...state, stores });
}
