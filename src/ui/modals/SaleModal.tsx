import { useRef, useState } from 'react';
import { PRODUCT_CATALOG } from '@/domain/config';
import { getStore } from '@/domain/operations';
import { getAvailableProducts } from '@/domain/products';
import { sell } from '@/domain/sales';
import type { ProductId } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button, Modal, Stepper } from '@/ui/components';
import { formatRub } from '@/ui/lib/format';

export interface SaleModalProps {
  storeId: string;
  initialProductId?: ProductId;
}

const MAX_SALE_QTY = 999;

/**
 * Ручная продажа: товар + количество. Если запрошено больше остатка, показывается
 * красный блок с фактическим остатком, а кнопка «Продать» блокируется —
 * операция не создаётся.
 */
export function SaleModal({ storeId, initialProductId }: SaleModalProps) {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const pushToast = useUiStore((state) => state.pushToast);

  const [productId, setProductId] = useState<ProductId>(() => {
    if (!game) return 'water';
    const store = getStore(game, storeId);
    if (!store) return 'water';
    const available = getAvailableProducts(store.format);
    const preferred = available.find((product) => product.id === initialProductId);
    if (preferred) return preferred.id;
    const withStock = available.find((product) => store.stock[product.id] > 0);
    return (withStock ?? available[0])?.id ?? 'water';
  });
  const [invalid, setInvalid] = useState(false);
  const [qty, setQty] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  if (!game) return null;
  const store = getStore(game, storeId);
  if (!store) {
    return (
      <Modal title="Продажа" onClose={closeModal}>
        <p className="form-error" role="alert">
          Магазин не найден. Закройте окно и выберите магазин заново.
        </p>
      </Modal>
    );
  }

  const available = getAvailableProducts(store.format);
  const product = PRODUCT_CATALOG[productId];
  const stock = store.stock[productId];
  const price = store.prices[productId];
  const total = qty * price;
  const over = qty > stock;
  const canSubmit = !invalid && !over && qty >= 1 && !pending;

  const handleSubmit = () => {
    if (pendingRef.current || !canSubmit) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = sell(game, {
        storeId,
        items: [{ productId, qty }],
        source: 'manual',
      });
      if (!result.ok) {
        setError(result.error.message);
        pushToast(result.error.message, 'error');
        return;
      }
      const { state, operation } = result.value;
      setGame(state);
      pushToast(
        `Продано: ${product.name} ×${qty} · ${formatRub(operation.amount)}. Покупатель: ${operation.customer.avatar} ${operation.customer.name}.`,
        'success',
      );
      closeModal();
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const footer = (
    <>
      <Button variant="secondary" onClick={closeModal} disabled={pending}>
        Отмена
      </Button>
      <Button onClick={handleSubmit} disabled={!canSubmit} loading={pending}>
        {qty >= 1 ? `Продать за ${formatRub(total)}` : 'Продать'}
      </Button>
    </>
  );

  return (
    <Modal
      title="Ручная продажа"
      subtitle={`Магазин «${store.name}» · касса ${formatRub(game.cash)}`}
      onClose={closeModal}
      locked={pending}
      size="md"
      footer={footer}
      testId="sale-modal"
    >
      <div className="form-grid">
        <div className="field">
          <label className="field__label" htmlFor="sale-product">
            Товар
          </label>
          <select
            id="sale-product"
            className="input"
            data-autofocus
            value={productId}
            disabled={pending}
            onChange={(event) => {
              setProductId(event.target.value as ProductId);
              setQty(1);
              setInvalid(false);
              setError(null);
            }}
          >
            {available.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.icon} {candidate.name} — {formatRub(store.prices[candidate.id])} · в
                наличии {store.stock[candidate.id]} шт
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <span className="field__label" id="sale-qty-label">
            Количество
          </span>
          <div className="sale-qty">
            <Stepper
              key={productId}
              onInvalidChange={setInvalid}
              label="Количество к продаже"
              value={qty}
              min={1}
              max={Math.max(MAX_SALE_QTY, stock)}
              onChange={(value) => {
                setQty(value);
                setError(null);
              }}
              disabled={pending}
            />
            {stock > 0 ? (
              <button
                type="button"
                className="chip-btn"
                disabled={invalid || pending || qty === stock}
                onClick={() => {
                  setQty(stock);
                  setError(null);
                }}
              >
                Весь остаток: {stock} шт
              </button>
            ) : null}
          </div>
        </div>

        <div className="sale-summary">
          <span>
            {product.icon} {product.name} × {qty} по {formatRub(price)}
          </span>
          <strong>{formatRub(total)}</strong>
        </div>

        {over ? (
          <div className="deficit-block" role="alert" data-testid="sale-deficit">
            <strong>
              {stock === 0
                ? `«${product.name}» — в наличии 0 шт`
                : `Недостаточно товара: в наличии ${stock} шт, запрошено ${qty} шт`}
            </strong>
            <p>
              {stock === 0
                ? 'Продать нечего: сначала оформите поставку этого товара.'
                : `Продать можно не больше ${stock} шт. Уменьшите количество — продажа больше остатка невозможна.`}
            </p>
            {stock > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setQty(stock)}
                disabled={pending}
              >
                Уменьшить до {stock} шт
              </Button>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
