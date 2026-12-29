import { gameStore } from '@/game/store';
import { getAvailableProducts } from '@/domain/products';
import { useMemo, useEffect, useState } from 'react';
import { useUiStore } from '@/game/uiStore';
import { Storefront } from '@/ui/components/Storefront';
import { PRODUCT_CATALOG, TIER_LABELS } from '@/domain/config';
import { getDailySeries, getProductRows, getTodayStats, type ProductRow } from '@/domain/selectors';
import type { GameState, SaleOperation, Store } from '@/domain/types';
import { Badge, Button, Sparkline, StatCard } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatRub } from '@/ui/lib/format';
import { STOCK_STATUS_LABELS, STOCK_STATUS_TONES } from '@/ui/lib/labels';

export interface StoreSceneProps {
  state: GameState;
  store: Store;
}

function shelfFillPercent(row: ProductRow): number {
  const product = PRODUCT_CATALOG[row.productId];
  const daily = product.baseDemand * Math.max(row.demandFactor, 0.1);
  const target = Math.max(1, Math.ceil(daily * 2));
  return Math.min(100, Math.round((row.stock / target) * 100));
}

function receiptText(operation: SaleOperation): string {
  return operation.items
    .map((item) => `${PRODUCT_CATALOG[item.productId].name} ×${item.qty}`)
    .join(', ');
}

// Реагируем только на новую ручную операцию. При загрузке или смене точки эффект не повторяется.
function TradeEffect({ storeId }: { storeId: string }) {
  const [effect, setEffect] = useState<{ id: string; delivery: boolean } | null>(null);
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    // При отмене CSS-анимации браузер не посылает animationend.
    const clearEffect = () => setEffect(null);
    reduced?.addEventListener('change', clearEffect);
    const unsubscribe = gameStore.subscribe(({ game }, previous) => {
      const op = game?.operations.at(-1);
      if (
        !op ||
        !previous.game ||
        op.seq !== previous.game.nextIds.operation ||
        op.source !== 'manual' ||
        reduced?.matches ||
        op.type === 'EXPANSION' ||
        (op.storeId !== null && op.storeId !== storeId)
      )
        return;
      setEffect({ id: op.id, delivery: op.type === 'PURCHASE' });
    });
    return () => {
      unsubscribe();
      reduced?.removeEventListener('change', clearEffect);
    };
  }, [storeId]);
  if (!effect) return null;
  return (
    <span
      key={effect.id}
      className={cx('trade-effect', effect.delivery ? 'trade-effect--box' : 'trade-effect--coin')}
      onAnimationEnd={() => setEffect(null)}
    >
      {effect.delivery ? '📦' : '₽'}
    </span>
  );
}

/**
 * Игровая сцена магазина: витрина по формату, полки, покупатели прошлого дня,
 * последние чеки и KPI. Только читает селекторы и открывает модалку поставки —
 * бизнес-логики внутри нет.
 */
export function StoreScene({ state, store }: StoreSceneProps) {
  const openModal = useUiStore((ui) => ui.openModal);
  const rows = useMemo(() => getProductRows(state, store.id), [state, store.id]);
  const available = rows.filter((row) => row.available);
  const locked = rows.filter((row) => !row.available);
  const today = getTodayStats(state, store.id);
  const series = getDailySeries(state, { storeId: store.id, lastDays: 7 });

  const lastDay = state.day - 1;
  const lastSummary = state.dailyStats.find(
    (summary) => summary.storeId === store.id && summary.day === lastDay,
  );
  const lastDaySales = useMemo(
    () =>
      state.operations.filter(
        (operation): operation is SaleOperation =>
          operation.type === 'SALE' && operation.storeId === store.id && operation.day === lastDay,
      ),
    [state.operations, store.id, lastDay],
  );

  const todaySales = useMemo(
    () =>
      state.operations.filter(
        (operation): operation is SaleOperation =>
          operation.type === 'SALE' &&
          operation.storeId === store.id &&
          operation.day === state.day,
      ),
    [state.operations, store.id, state.day],
  );

  const receipts = todaySales.length > 0 ? todaySales : lastDaySales;
  const receiptsDay = todaySales.length > 0 ? state.day : lastDay;
  const recentReceipts = receipts.slice(-5).reverse();

  const isEmpty = available.every((row) => row.stock === 0);
  const stranded =
    isEmpty &&
    state.stores.every((point) =>
      getAvailableProducts(point.format).every(
        (p) => point.stock[p.id] === 0 && p.cost > state.cash,
      ),
    );
  const buyers = lastDaySales.slice(0, 4);
  const hasHistory = Boolean(lastSummary);

  const leftAlive = lastSummary ? lastSummary.unitsSold + lastSummary.lostUnits : 0;

  return (
    <section className="scene-card" aria-label={`Сцена магазина «${store.name}»`}>
      <div
        className={`scene scene--${store.format}`}
        data-testid="store-scene"
        data-format={store.format}
      >
        <div className="scene__stage">
          <div className="scene__art" aria-hidden="true">
            <Storefront
              key={store.format}
              name={store.name}
              format={store.format}
              stocked={!isEmpty}
            />
            <TradeEffect key={store.id} storeId={store.id} />
            {store.format === 'network' && state.stores.length > 1 ? (
              <div className="scene__map">
                {state.stores.map((point) => (
                  <span
                    key={point.id}
                    className={cx(
                      'scene__map-dot',
                      point.id === store.id && 'scene__map-dot--here',
                    )}
                  />
                ))}
                <span className="scene__map-label">точки сети</span>
              </div>
            ) : null}
          </div>

          {hasHistory && lastSummary ? (
            <div
              className="scene__queue"
              data-testid="scene-queue"
              key={`queue-${lastDay}`}
              aria-live="polite"
            >
              <p className="scene__queue-title">Покупатели дня {lastDay}</p>
              {buyers.length === 0 && lastSummary.lostUnits === 0 ? (
                <p className="scene__queue-empty">
                  {leftAlive === 0
                    ? 'Покупателей не было: полки пусты или спрос нулевой.'
                    : 'Покупатели разошлись без покупок.'}
                </p>
              ) : (
                <div className="scene__buyers">
                  {buyers.map((sale, index) => (
                    <div
                      className="buyer"
                      key={sale.id}
                      style={{ animationDelay: `${index * 120}ms` }}
                    >
                      <span className="buyer__avatar" aria-hidden="true">
                        {sale.customer.avatar}
                      </span>
                      <span className="buyer__bubble">
                        {receiptText(sale)} · {formatRub(sale.amount)}
                      </span>
                    </div>
                  ))}
                  {lastSummary.lostUnits > 0 ? (
                    <div
                      className="buyer buyer--miss"
                      style={{ animationDelay: `${buyers.length * 120}ms` }}
                    >
                      <span className="buyer__avatar" aria-hidden="true">
                        😕
                      </span>
                      <span className="buyer__bubble buyer__bubble--miss">
                        Не хватило товара: {lastSummary.lostUnits} шт ·{' '}
                        {formatRub(lastSummary.lostRevenue)}
                      </span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          ) : (
            <p className="scene__hint">
              Проживите день — здесь появятся покупатели, чеки и упущенные продажи.
            </p>
          )}
        </div>

        <div className="scene__shelves">
          <div className="scene__shelves-head">
            <h3 className="scene__shelves-title">Полки</h3>
            <span className="scene__shelves-note">
              {available.length} из {rows.length} товаров доступно
            </span>
          </div>

          {isEmpty ? (
            <div className="scene__empty" role="status">
              <span className="scene__empty-icon" aria-hidden="true">
                🧺
              </span>
              {stranded ? (
                <>
                  <p>
                    Все полки пусты. Денег в кассе не хватает даже на один товар. В настройках можно
                    загрузить сохранение или начать новую игру.
                  </p>
                  <Button size="sm" onClick={() => openModal({ type: 'settings' })}>
                    Перейти в настройки
                  </Button>
                </>
              ) : (
                <>
                  <p>Полки пусты. Пополните запасы.</p>
                  <Button
                    size="sm"
                    onClick={() => openModal({ type: 'purchase', storeId: store.id })}
                  >
                    Оформить поставку
                  </Button>
                </>
              )}
            </div>
          ) : null}

          <ul className="shelves">
            {available.map((row) => {
              const fill = shelfFillPercent(row);
              return (
                <li
                  key={row.productId}
                  className={cx('shelf', `shelf--${row.status}`)}
                  data-testid={`shelf-${row.productId}`}
                >
                  <span className="shelf__icon" aria-hidden="true">
                    {row.icon}
                  </span>
                  <span className="shelf__name">{row.name}</span>
                  <span className="shelf__stock" key={row.stock}>
                    {row.stock} шт
                  </span>
                  <span
                    className="shelf__bar"
                    role="progressbar"
                    aria-label={`Запас «${row.name}»`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={fill}
                  >
                    <span className="shelf__bar-fill" style={{ width: `${fill}%` }} />
                  </span>
                  <span className="shelf__meta">
                    <span className="shelf__price">{formatRub(row.price)}</span>
                    <Badge tone={STOCK_STATUS_TONES[row.status]}>
                      {STOCK_STATUS_LABELS[row.status]}
                    </Badge>
                  </span>
                </li>
              );
            })}
          </ul>

          {locked.length > 0 ? (
            <div className="scene__soon" data-testid="scene-soon">
              <h4 className="scene__soon-title">Скоро откроется</h4>
              <ul className="soon-list">
                {locked.map((row) => (
                  <li key={row.productId} className="soon-item">
                    <span aria-hidden="true">🔒</span>
                    <span className="soon-item__icon" aria-hidden="true">
                      {row.icon}
                    </span>
                    <span className="soon-item__name">{row.name}</span>
                    <span className="soon-item__tier">· {TIER_LABELS[row.tier]}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>

      <div className="scene-kpis">
        <div className="scene-kpis__grid">
          <StatCard
            label="Выручка за сегодня"
            value={formatRub(today.revenue)}
            hint={`Чеков: ${today.receipts}`}
            icon="💰"
            tone="forest"
            size="sm"
          />
          <StatCard
            label="Закупки за сегодня"
            value={formatRub(today.purchases)}
            icon="📦"
            tone="mustard"
            size="sm"
          />
          <StatCard
            label="Чеков за сегодня"
            value={String(today.receipts)}
            hint="ручных и из симуляции"
            icon="🧾"
            size="sm"
          />
          <StatCard
            label="Остатки по закупке"
            value={formatRub(today.stockValue)}
            hint="стоимость товара на полках"
            icon="🏷️"
            size="sm"
          />
        </div>
        <div className="scene-kpis__trend">
          <span className="scene-kpis__trend-label">Выручка по дням</span>
          <Sparkline
            values={series.map((point) => point.revenue)}
            label={
              series.length > 0
                ? `Выручка за последние ${series.length} дн.: ${series
                    .map((point) => `${point.revenue} ₽`)
                    .join(', ')}`
                : 'Выручки ещё не было'
            }
          />
        </div>
      </div>

      <div className="scene-receipts" data-testid="scene-receipts">
        <h3 className="scene-receipts__title">Последние чеки</h3>
        {recentReceipts.length === 0 ? (
          <p className="scene-receipts__empty">
            Чеков пока нет — продайте товар или проживите день.
          </p>
        ) : (
          <>
            <p className="scene-receipts__day">День {receiptsDay}</p>
            <ul className="receipt-list">
              {recentReceipts.map((sale) => (
                <li key={sale.id} className="receipt">
                  <span className="receipt__who">
                    <span aria-hidden="true">{sale.customer.avatar}</span> {sale.customer.name}
                  </span>
                  <span className="receipt__items">{receiptText(sale)}</span>
                  <span className="receipt__sum">{formatRub(sale.amount)}</span>
                  <Badge tone={sale.source === 'simulation' ? 'mint' : 'mustard'}>
                    {sale.source === 'simulation' ? 'симуляция' : 'вручную'}
                  </Badge>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
