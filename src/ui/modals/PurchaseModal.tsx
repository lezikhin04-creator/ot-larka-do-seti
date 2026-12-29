import { useMemo, useRef, useState } from 'react';
import { PRODUCT_CATALOG } from '@/domain/config';
import { getStore } from '@/domain/operations';
import { getAvailableProducts } from '@/domain/products';
import { previewPurchase, purchase } from '@/domain/purchases';
import type { ProductId } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button, IconButton, Modal, Stepper } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatRub } from '@/ui/lib/format';

interface PurchaseLine {
  /** Стабильный ключ строки для React (товар может быть удалён и добавлен снова). */
  key: number;
  productId: ProductId;
  qty: number;
  invalid?: boolean;
}

export interface PurchaseModalProps {
  storeId: string;
  initialProductId?: ProductId;
}

/** Максимум единиц одного товара в одной строке заказа. */
const MAX_QTY = 999;
const QUICK_ADD = [5, 10] as const;

/**
 * Оформление поставки: несколько позиций, степперы, живой расчёт суммы,
 * индикатор «Хватит / Не хватает N ₽» и кнопка «Уменьшить до доступного».
 * Все деньги считает домен (`previewPurchase`, `purchase`).
 */
export function PurchaseModal({ storeId, initialProductId }: PurchaseModalProps) {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const pushToast = useUiStore((state) => state.pushToast);

  const nextKey = useRef(1);
  const makeLine = (productId: ProductId, qty: number): PurchaseLine => {
    const line = { key: nextKey.current, productId, qty };
    nextKey.current += 1;
    return line;
  };

  const [lines, setLines] = useState<PurchaseLine[]>(() => {
    if (!game) return [];
    const store = getStore(game, storeId);
    if (!store) return [];
    const available = getAvailableProducts(store.format);
    const initial = available.find((product) => product.id === initialProductId);
    return initial ? [{ key: 0, productId: initial.id, qty: 1 }] : [];
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  const preview = useMemo(() => {
    if (!game) {
      return null;
    }
    return previewPurchase(
      game,
      storeId,
      lines.map((line) => ({ productId: line.productId, qty: line.qty })),
    );
  }, [game, storeId, lines]);

  if (!game || !preview) {
    return null;
  }

  const store = getStore(game, storeId);
  if (!store) {
    return (
      <Modal title="Поставка" onClose={closeModal} size="md">
        <p className="form-error" role="alert">
          Магазин не найден. Закройте окно и выберите магазин заново.
        </p>
      </Modal>
    );
  }

  const available = getAvailableProducts(store.format);
  const inOrder = new Set(lines.map((line) => line.productId));
  const freeProducts = available.filter((product) => !inOrder.has(product.id));
  const invalid = lines.some((line) => line.invalid);
  const canSubmit = !invalid && preview.canAfford && preview.totalQty > 0 && !pending;
  const canShrink = !preview.canAfford && preview.affordableTotal > 0;

  const addLine = (productId: ProductId) => {
    if (inOrder.has(productId)) return;
    setError(null);
    setLines((current) => [...current, makeLine(productId, 1)]);
  };

  const removeLine = (key: number) => {
    setError(null);
    setLines((current) => current.filter((line) => line.key !== key));
  };

  const setQty = (key: number, qty: number) => {
    setError(null);
    setLines((current) =>
      current.map((line) =>
        line.key === key ? { ...line, qty: Math.min(MAX_QTY, Math.max(1, qty)) } : line,
      ),
    );
  };

  const shrinkToAffordable = () => {
    setError(null);
    const affordable = new Map(
      preview.rows.map((row) => [row.productId, row.affordableQty] as const),
    );
    setLines((current) =>
      current
        .map((line) => ({ ...line, qty: affordable.get(line.productId) ?? 0 }))
        .filter((line) => line.qty > 0),
    );
  };

  const handleSubmit = () => {
    if (pendingRef.current || !canSubmit) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = purchase(game, {
        storeId,
        items: preview.rows
          .filter((row) => row.qty > 0)
          .map((row) => ({ productId: row.productId, qty: row.qty })),
        source: 'manual',
      });
      if (!result.ok) {
        setError(result.error.message);
        pushToast(result.error.message, 'error');
        return;
      }
      const { state, operation } = result.value;
      setGame(state);
      const summary = operation.items
        .map((item) => `${PRODUCT_CATALOG[item.productId].name} +${item.qty}`)
        .join(', ');
      pushToast(`Поставка на ${formatRub(operation.amount)}: ${summary}`, 'success');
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
        {preview.totalQty > 0 ? `Оформить за ${formatRub(preview.total)}` : 'Оформить поставку'}
      </Button>
    </>
  );

  return (
    <Modal
      title="Поставка товара"
      subtitle={`Магазин «${store.name}» · в кассе ${formatRub(game.cash)}`}
      onClose={closeModal}
      locked={pending}
      size="lg"
      footer={footer}
      testId="purchase-modal"
    >
      <div className="order">
        <div className="field">
          <label className="field__label" htmlFor="purchase-add-product">
            Добавить товар в заказ
          </label>
          <select
            id="purchase-add-product"
            className="input"
            data-autofocus
            value=""
            disabled={freeProducts.length === 0 || pending}
            onChange={(event) => {
              const value = event.target.value;
              if (value) addLine(value as ProductId);
            }}
          >
            <option value="">
              {freeProducts.length === 0 ? 'Все доступные товары уже в заказе' : 'Выберите товар…'}
            </option>
            {freeProducts.map((product) => (
              <option key={product.id} value={product.id}>
                {product.icon} {product.name} — закупка {formatRub(product.cost)}, на полке{' '}
                {store.stock[product.id]} шт
              </option>
            ))}
          </select>
        </div>

        {lines.length === 0 ? (
          <div className="order__empty" role="status">
            <span aria-hidden="true">🧺</span>
            <p>
              Заказ пуст. Добавьте товар из списка выше — сумма и остаток в кассе посчитаются сразу.
            </p>
          </div>
        ) : (
          <ul className="order__list" aria-label="Позиции заказа">
            {lines.map((line) => {
              const product = PRODUCT_CATALOG[line.productId];
              const row = preview.rows.find((candidate) => candidate.productId === line.productId);
              const amount = line.qty * product.cost;
              const short = row !== undefined && row.affordableQty < row.qty;
              return (
                <li
                  key={line.key}
                  className="order-row"
                  data-testid={`order-row-${line.productId}`}
                >
                  <div className="order-row__info">
                    <span className="order-row__icon" aria-hidden="true">
                      {product.icon}
                    </span>
                    <div>
                      <strong className="order-row__name">{product.name}</strong>
                      <span className="order-row__meta">
                        Закупка {formatRub(product.cost)} · на полке {store.stock[line.productId]}{' '}
                        шт
                      </span>
                    </div>
                  </div>
                  <div className="order-row__controls">
                    <Stepper
                      label={`Количество: ${product.name}`}
                      value={line.qty}
                      min={1}
                      max={MAX_QTY}
                      onInvalidChange={(bad) => {
                        if (Boolean(line.invalid) !== bad)
                          setLines((current) =>
                            current.map((item) =>
                              item.key === line.key ? { ...item, invalid: bad } : item,
                            ),
                          );
                      }}
                      onChange={(qty) => setQty(line.key, qty)}
                      disabled={pending}
                      size="sm"
                    />
                    <div className="order-row__quick">
                      {QUICK_ADD.map((add) => (
                        <button
                          key={add}
                          type="button"
                          className="chip-btn"
                          disabled={line.invalid || pending || line.qty >= MAX_QTY}
                          aria-label={`Добавить ${add} шт: ${product.name}`}
                          onClick={() => setQty(line.key, line.qty + add)}
                        >
                          +{add}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="order-row__amount">
                    <strong>{formatRub(amount)}</strong>
                    {short ? (
                      <span className="order-row__short">доступно {row.affordableQty} шт</span>
                    ) : null}
                  </div>
                  <IconButton
                    label={`Убрать «${product.name}» из заказа`}
                    size="sm"
                    disabled={pending}
                    onClick={() => removeLine(line.key)}
                  >
                    ✕
                  </IconButton>
                </li>
              );
            })}
          </ul>
        )}

        <div
          className={cx(
            'money-check',
            preview.totalQty === 0
              ? 'money-check--idle'
              : preview.canAfford
                ? 'money-check--ok'
                : 'money-check--short',
          )}
          data-testid="purchase-indicator"
          role="status"
        >
          <div className="money-check__head">
            {preview.totalQty === 0 ? (
              <strong>Заказ пока пуст</strong>
            ) : preview.canAfford ? (
              <strong>✓ Хватит</strong>
            ) : (
              <strong>Не хватает {formatRub(preview.shortfall)}</strong>
            )}
            <span>
              {preview.totalQty} шт · {formatRub(preview.total)} из {formatRub(preview.cash)}
            </span>
          </div>
          {preview.totalQty > 0 && !preview.canAfford ? (
            <>
              <p className="money-check__text">
                Заказ стоит {formatRub(preview.total)}, в кассе {formatRub(preview.cash)}. Не
                хватает {formatRub(preview.shortfall)} — уменьшите количество или выберите товар
                дешевле.
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={shrinkToAffordable}
                disabled={invalid || !canShrink || pending}
              >
                Уменьшить до доступного
              </Button>
              {!canShrink ? (
                <p className="money-check__text">
                  В кассе не хватает денег даже на одну единицу из заказа.
                </p>
              ) : null}
            </>
          ) : null}
        </div>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
