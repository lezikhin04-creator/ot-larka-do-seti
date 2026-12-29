import { useLayoutEffect, useId, useMemo, useRef, useState } from 'react';
import { getAdaptationSummary } from '@/domain/adaptation';
import { getAvailableProducts } from '@/domain/products';
import { PRODUCT_CATALOG } from '@/domain/config';
import type { AdaptationChange, AdaptationEvent, GameState, ProductId } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Badge, Button, EmptyState } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatDecimal, formatFactor, formatNumber, formatSignedFactor } from '@/ui/lib/format';
import { productIcon, productName } from '@/ui/lib/labels';

type Trend = 'up' | 'down' | 'flat';

interface AdaptationRow {
  key: string;
  storeId: string;
  storeName: string;
  productId: ProductId;
  productName: string;
  icon: string;
  factor: number;
  change: number | null;
  sold7: number;
  base7: number;
  last: AdaptationEvent | null;
  trend: Trend;
  trendDelta: number;
}

function pairKey(storeId: string, productId: ProductId): string {
  return `${storeId}\u0000${productId}`;
}

const TREND_LABEL: Record<Trend, string> = {
  up: '↗ растёт',
  down: '↘ падает',
  flat: '→ стабильно',
};

function trendOf(delta: number): Trend {
  if (delta > 0.005) return 'up';
  if (delta < -0.005) return 'down';
  return 'flat';
}

function storeNameOf(state: GameState, storeId: string): string {
  return state.stores.find((store) => store.id === storeId)?.name ?? storeId;
}

function describeSignal(last: AdaptationEvent | null): string {
  if (!last) {
    return '—';
  }
  if (last.censored) {
    return `День ${last.day}: продано ${last.sold} / база ${formatDecimal(last.baseInterest, 1)} — пропущено: дефицит`;
  }
  return `День ${last.day}: продано ${last.sold} / база ${formatDecimal(last.baseInterest, 1)} · ${formatFactor(last.factorBefore)} → ${formatFactor(last.factorAfter)}`;
}

// ── График ───────────────────────────────────────────────────────────────────

interface AdaptationChartProps {
  state: GameState;
  storeId: string;
  productId: ProductId;
  storeName: string;
}

const CHART = {
  width: 640,
  height: 264,
  left: 48,
  right: 18,
  top: 16,
  bottom: 36,
  barArea: 72,
} as const;

/** SVG-график: ступенчатая линия коэффициента, столбики продаж и линия базового ожидания. */
function AdaptationChart({ state, storeId, productId, storeName }: AdaptationChartProps) {
  const titleId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const events = useMemo(
    () =>
      state.adaptationEvents
        .filter((event) => event.storeId === storeId && event.productId === productId)
        .slice()
        .sort((a, b) => a.day - b.day),
    [state.adaptationEvents, storeId, productId],
  );
  const canvas = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>(CHART.width);
  const [hover, setHover] = useState<number | null>(null);
  const hasData = events.length > 0;
  useLayoutEffect(() => {
    if (!canvas.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) {
        setWidth(Math.min(CHART.width, Math.max(300, Math.round(entry.contentRect.width))));
      }
    });
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [hasData]);

  const config = state.config.adaptation;
  const product = PRODUCT_CATALOG[productId];

  const first = events[0];
  const last = events.at(-1);
  if (!first || !last) {
    return (
      <div className="chart-empty" data-testid="adaptation-chart-empty">
        <EmptyState
          icon="📈"
          title="Данных для графика пока нет"
          text={`Проживите день с товаром «${product.name}» на полках — здесь появятся линия коэффициента, столбики продаж и базовое ожидание.`}
        />
      </div>
    );
  }

  const W = width;
  const { height: H, left: L, right: R, top: T, bottom: B, barArea } = CHART;
  const plotRight = W - R;
  const plotBottom = H - B;
  const plotWidth = plotRight - L;
  const plotHeight = plotBottom - T;
  // Журнал ограничен по длине и очищается при сбросе. До первого сигнала история неизвестна.
  const startDay = first.day - 1;
  const span = last.day - startDay;
  const maxUnits = Math.max(1, ...events.map((event) => Math.max(event.sold, event.baseInterest)));
  const barWidth = Math.min(26, (plotWidth / span) * 0.6);

  const x = (day: number): number => L + ((day - startDay) / span) * plotWidth;
  const yFactor = (factor: number): number =>
    plotBottom - ((factor - config.min) / (config.max - config.min)) * plotHeight;
  const yUnits = (units: number): number => plotBottom - (units / maxUnits) * barArea;

  // Ступенчатая линия коэффициента: горизонталь до дня события, затем вертикаль к новому значению.
  let factorPath = `M ${x(startDay).toFixed(1)} ${yFactor(first.factorBefore).toFixed(1)}`;
  for (const event of events) {
    factorPath += ` H ${x(event.day).toFixed(1)} V ${yFactor(event.factorAfter).toFixed(1)}`;
  }
  const factorPoints = events.map((event) => ({
    day: event.day,
    x: x(event.day),
    y: yFactor(event.factorAfter),
  }));
  const baseLine = events
    .map((event) => `${x(event.day).toFixed(1)},${yUnits(event.baseInterest).toFixed(1)}`)
    .join(' ');
  const gridValues = [config.min, config.initial, config.max];
  const tickDays = [startDay, ...events.map((event) => event.day)];
  const shownTickDays =
    tickDays.length * 70 <= plotWidth
      ? tickDays
      : [startDay, tickDays[Math.floor(tickDays.length / 2)] ?? first.day, last.day];
  const selected = Math.min(activeIndex ?? events.length - 1, events.length - 1);
  const index = hover ?? selected;
  const active = events[index];
  const activePoint = hover !== null || activeIndex !== null ? factorPoints[index] : undefined;
  const tooltipWidth = 274;
  const tooltipHeight = 52;
  const tooltipX = activePoint
    ? Math.min(W - tooltipWidth - 4, Math.max(4, activePoint.x - tooltipWidth / 2))
    : 0;
  const tooltipY = activePoint
    ? Math.min(plotBottom - tooltipHeight - 4, Math.max(4, activePoint.y - tooltipHeight - 12))
    : 0;

  return (
    <figure className="chart" aria-labelledby={titleId}>
      <figcaption id={titleId} className="chart__caption">
        Коэффициент спроса, продажи и базовое ожидание · {storeName} · {product.icon} {product.name}
      </figcaption>
      <div className="chart__canvas" ref={canvas} onMouseLeave={() => setHover(null)}>
        <svg
          className="chart__svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`График адаптации спроса: ${product.name}, ${storeName}. Дней с данными: ${events.length}. Текущий коэффициент ${formatFactor(last.factorAfter)}.`}
        >
          {gridValues.map((value, index) => (
            <g key={value} className="chart__grid">
              <line
                x1={L}
                x2={plotRight}
                y1={yFactor(value)}
                y2={yFactor(value)}
                className={cx(index === 1 && 'chart__grid-line--initial')}
              />
              <text x={L - 8} y={yFactor(value) + 4} textAnchor="end" className="chart__axis-label">
                {formatFactor(value)}
              </text>
            </g>
          ))}

          {events.map((event) => {
            const barY = yUnits(event.sold);
            const barHeight = plotBottom - barY;
            return (
              <rect
                key={`bar-${event.day}`}
                x={x(event.day) - barWidth / 2}
                y={barY}
                width={barWidth}
                height={Math.max(0, barHeight)}
                rx={4}
                className="chart__bar"
              />
            );
          })}

          <polyline points={baseLine} className="chart__base-line" />

          <path d={factorPath} className="chart__factor-line" />

          {factorPoints.map((point, index) => (
            <circle
              key={`dot-${point.day}`}
              cx={point.x}
              cy={point.y}
              r={activePoint === point ? 5.5 : Math.min(4, plotWidth / span / 2)}
              className={cx(
                'chart__point',
                events[index]?.censored ? 'chart__point--censored' : 'chart__point--normal',
              )}
            />
          ))}

          {shownTickDays.map((day) => (
            <text
              key={`tick-${day}`}
              x={x(day)}
              y={plotBottom + 20}
              textAnchor={day === last.day ? 'end' : 'middle'}
              className="chart__axis-label"
            >
              {day === 0 ? 'старт' : `д. ${day}`}
            </text>
          ))}

          {active && activePoint ? (
            <g className="chart__tooltip" pointerEvents="none">
              <line
                x1={activePoint.x}
                x2={activePoint.x}
                y1={T}
                y2={plotBottom}
                className="chart__guide"
              />
              <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height={tooltipHeight} rx={10} />
              <text x={tooltipX + 12} y={tooltipY + 20} className="chart__tooltip-text">
                День {active.day} · продано {active.sold} шт · база{' '}
                {formatDecimal(active.baseInterest, 1)}
              </text>
              <text x={tooltipX + 12} y={tooltipY + 38} className="chart__tooltip-text">
                {active.censored
                  ? 'дефицит — коэффициент не менялся'
                  : `коэффициент ${formatFactor(active.factorBefore)} → ${formatFactor(active.factorAfter)}`}
              </text>
            </g>
          ) : null}

          {events.map((event, index) => {
            const point = factorPoints[index];
            if (!point) return null;
            const half = plotWidth / span / 2;
            const rectX = Math.max(L, point.x - half);
            const rectW = Math.min(W - rectX, half * 2);
            return (
              <rect
                key={`hit-${event.day}`}
                x={rectX}
                y={T}
                width={rectW}
                height={plotHeight}
                className="chart__hit"
                onMouseMove={() => setHover(index)}
                onClick={() => setActiveIndex(index)}
              />
            );
          })}
        </svg>
      </div>

      <div className="chart__legend" aria-hidden="true">
        <span className="chart__legend-item">
          <span className="chart__swatch chart__swatch--factor" /> Коэффициент спроса
        </span>
        <span className="chart__legend-item">
          <span className="chart__swatch chart__swatch--bar" /> Продано, шт
        </span>
        <span className="chart__legend-item">
          <span className="chart__swatch chart__swatch--base" /> Базовое ожидание, шт
        </span>
      </div>

      {events.length > 1 && (
        <input
          type="range"
          className="chart__slider"
          aria-label="День на графике"
          min={0}
          max={events.length - 1}
          value={selected}
          aria-valuetext={`День ${events[selected]?.day}`}
          onFocus={() => setHover(null)}
          onChange={(event) => {
            setHover(null);
            setActiveIndex(Number(event.currentTarget.value));
          }}
        />
      )}
      <p className="chart__status" role="status" data-testid="adaptation-chart-status">
        {active ? (
          <>
            День {active.day}: продано <strong>{active.sold} шт</strong>, базовое ожидание{' '}
            {formatDecimal(active.baseInterest, 1)}. Коэффициент{' '}
            {active.censored ? (
              <>
                остался <strong>{formatFactor(active.factorAfter)}</strong> — день с дефицитом не
                учитывается.
              </>
            ) : (
              <>
                <strong>
                  {formatFactor(active.factorBefore)} → {formatFactor(active.factorAfter)}
                </strong>
                .
              </>
            )}
          </>
        ) : (
          'Выберите день на графике.'
        )}
      </p>
    </figure>
  );
}

// ── Экран ────────────────────────────────────────────────────────────────────

function ChangeItem({
  change,
  last,
  state,
  onShowChart,
}: {
  change: AdaptationChange;
  last: AdaptationEvent | null;
  state: GameState;
  onShowChart: () => void;
}) {
  const product = PRODUCT_CATALOG[change.productId];
  return (
    <li className="change-item" data-testid={`adapt-change-${change.storeId}-${change.productId}`}>
      <div className="change-item__main">
        <span className="change-item__icon" aria-hidden="true">
          {product.icon}
        </span>
        <div className="change-item__text">
          <p className="change-item__title">
            <strong>{product.name}</strong> · {storeNameOf(state, change.storeId)}:{' '}
            <span className="nowrap">
              {formatFactor(change.factorBefore)} → {formatFactor(change.factorAfter)}
            </span>{' '}
            <Badge tone={change.delta > 0 ? 'forest' : 'tomato'}>
              {formatSignedFactor(change.delta)}
            </Badge>
          </p>
          <p className="change-item__detail">
            {last
              ? `Последний сигнал — день ${last.day}: продано ${last.sold} шт при базовом ожидании ${formatDecimal(last.baseInterest, 1)}${last.censored ? ' (дефицит, коэффициент не менялся)' : ''}.`
              : 'Коэффициент изменился по итогам прожитых дней.'}
          </p>
        </div>
      </div>
      <button type="button" className="link-btn" onClick={onShowChart}>
        График
      </button>
    </li>
  );
}

/** Экран «Адаптация»: как система учитывает фактические продажи и что можно сбросить. */
export function AdaptationScreen() {
  const game = gameStore((state) => state.game);
  const openModal = useUiStore((ui) => ui.openModal);

  const chartRef = useRef<HTMLElement>(null);
  const [storeFilter, setStoreFilter] = useState('all');
  const [chartStoreId, setChartStoreId] = useState<string | null>(null);
  const [chartProductId, setChartProductId] = useState<ProductId | null>(null);

  const summary = useMemo(() => (game ? getAdaptationSummary(game) : null), [game]);

  const eventsByPair = useMemo(() => {
    const map = new Map<string, AdaptationEvent[]>();
    for (const event of game?.adaptationEvents ?? []) {
      const key = pairKey(event.storeId, event.productId);
      const list = map.get(key);
      if (list) list.push(event);
      else map.set(key, [event]);
    }
    return map;
  }, [game?.adaptationEvents]);

  if (!game || !summary) return null;

  const config = game.config.adaptation;
  const cutoff = game.day - 7;
  const changeMap = new Map(
    summary.changes.map((change) => [pairKey(change.storeId, change.productId), change.delta]),
  );

  const rows: AdaptationRow[] = [];
  for (const store of game.stores) {
    if (storeFilter !== 'all' && store.id !== storeFilter) continue;
    for (const product of getAvailableProducts(store.format)) {
      const key = pairKey(store.id, product.id);
      const events = eventsByPair.get(key) ?? [];
      const factor = store.demandFactor[product.id] ?? config.initial;
      const recent = events.filter((event) => event.day >= cutoff);
      const sold7 = recent.reduce((sum, event) => sum + event.sold, 0);
      const base7 = recent.reduce((sum, event) => sum + event.baseInterest, 0);
      // Для тренда сравниваем текущий коэффициент с тем, что было до 7-дневного окна.
      let pastFactor = config.initial;
      for (const event of events) {
        if (event.day < cutoff) pastFactor = event.factorAfter;
      }
      const trendDelta = factor - pastFactor;
      const change = changeMap.get(key);
      rows.push({
        key,
        storeId: store.id,
        storeName: store.name,
        productId: product.id,
        productName: product.name,
        icon: product.icon,
        factor,
        change: change !== undefined ? change : null,
        sold7,
        base7,
        last: events[events.length - 1] ?? null,
        trend: trendOf(trendDelta),
        trendDelta,
      });
    }
  }

  // Выбранная пара для графика: при фильтре по магазину — только из него.
  const chartStore =
    game.stores.find(
      (store) => store.id === chartStoreId && (storeFilter === 'all' || store.id === storeFilter),
    ) ??
    game.stores.find((store) => store.id === storeFilter) ??
    game.stores[0];
  const chartProducts = chartStore ? getAvailableProducts(chartStore.format) : [];
  const chartProduct =
    chartProducts.find((product) => product.id === chartProductId) ?? chartProducts[0];
  const chartEventsCount =
    chartStore && chartProduct
      ? game.adaptationEvents.filter(
          (event) => event.storeId === chartStore.id && event.productId === chartProduct.id,
        ).length
      : 0;

  const journalEvents = [...game.adaptationEvents]
    .filter((event) => storeFilter === 'all' || event.storeId === storeFilter)
    .reverse();
  const JOURNAL_LIMIT = 20;
  const shownJournal = journalEvents.slice(0, JOURNAL_LIMIT);

  const totalChanges = summary.changes.length;
  const topGrowth = summary.topGrowth.slice(0, 3);
  const topDecline = summary.topDecline.slice(0, 3);
  const hasChanges = topGrowth.length > 0 || topDecline.length > 0;
  const hasAnyActivity =
    game.adaptationEvents.length > 0 ||
    summary.changes.length > 0 ||
    game.adaptationResets.length > 0 ||
    game.stores.some((store) =>
      getAvailableProducts(store.format).some(
        (product) =>
          Math.abs((store.demandFactor[product.id] ?? config.initial) - config.initial) > 0.005,
      ),
    );

  const selectChartPair = (storeId: string, productId: ProductId) => {
    setChartStoreId(storeId);
    setChartProductId(productId);
    chartRef.current?.scrollIntoView?.({ block: 'start' });
    // Если выбран другой магазин, чем в фильтре, показываем все магазины, чтобы строка не исчезла.
    if (storeFilter !== 'all' && storeFilter !== storeId) {
      setStoreFilter('all');
    }
  };

  const lastReset = game.adaptationResets[game.adaptationResets.length - 1];

  return (
    <div className="screen screen--adaptation" data-testid="screen-adaptation">
      <header className="screen__head">
        <div>
          <p className="eyebrow">Адаптация спроса</p>
          <h2 className="screen__title">Спрос подстраивается под покупателей</h2>
          <p className="screen__lead">
            Система смотрит, сколько товара реально купили за день, сравнивает с базовым ожиданием и
            плавно меняет коэффициент спроса. Это влияет только на будущие дни — прошлые операции
            остаются прежними.
          </p>
        </div>
        <div className="screen__aside">
          <Button
            variant="danger-outline"
            onClick={() => openModal({ type: 'resetAdaptation' })}
            icon={<span aria-hidden="true">↺</span>}
          >
            Сбросить адаптацию
          </Button>
        </div>
      </header>

      <section className="intro-card" aria-labelledby="adapt-intro-title">
        <div className="intro-card__main">
          <h3 id="adapt-intro-title" className="intro-card__title">
            📈 Что и как адаптируется
          </h3>
          <p>
            Для каждого товара в каждой точке игра рассчитывает ожидаемые продажи с учётом цены,
            трафика и дня недели. Коэффициент спроса умножает это ожидание. Например, при ожидании
            10 штук и коэффициенте 1.20 спрос до случайных колебаний составит 12 штук.
          </p>
          <p className="formula">
            Новый коэффициент = текущий + α × (продажи / ожидание − текущий) + β × (1 − текущий)
          </p>
          <ul className="intro-card__facts">
            <li>
              Чем больше продано по сравнению с ожиданием, тем выше сигнал. Коэффициент приближается
              к сигналу и одновременно немного смещается к 1.
            </li>
            <li>
              Если товар закончился и покупателям его не хватило или полка изначально была пуста,
              коэффициент не меняется. Пополните запасы для следующего дня.
            </li>
            <li>
              На графике видна история для выбранной точки. Сброс действует сразу на всю сеть.
            </li>
          </ul>
        </div>
        <dl className="param-grid">
          <div className="param">
            <dt>α — скорость обучения</dt>
            <dd>{config.alpha.toFixed(2)}</dd>
          </div>
          <div className="param">
            <dt>β — возврат к среднему</dt>
            <dd>{config.beta.toFixed(2)}</dd>
          </div>
          <div className="param">
            <dt>Границы коэффициента</dt>
            <dd>
              {formatFactor(config.min)} … {formatFactor(config.max)}
            </dd>
          </div>
          <div className="param">
            <dt>Старт</dt>
            <dd>{formatFactor(config.initial)}</dd>
          </div>
        </dl>
        <div className="intro-card__foot">
          <Button variant="secondary" size="sm" onClick={() => openModal({ type: 'help' })}>
            Как работает адаптация — в справке
          </Button>
          {game.adaptationResets.length > 0 && lastReset ? (
            <span className="field-hint" data-testid="adaptation-resets">
              Сбросов адаптации: {game.adaptationResets.length} · последний — день {lastReset.day}.
            </span>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="adapt-changed-title" data-testid="adaptation-changes">
        <div className="section-head">
          <div>
            <h3 id="adapt-changed-title" className="section-title">
              Что изменилось
            </h3>
            <p className="section-lead">
              {totalChanges > 0
                ? `Коэффициенты изменились у ${totalChanges} ${totalChanges === 1 ? 'пары' : totalChanges < 5 ? 'пар' : 'пар'} «магазин × товар». Показаны топ-3 роста и топ-3 падения за всё время.`
                : 'Пока ни один коэффициент не отличался от стартового значения.'}
            </p>
          </div>
          <div className="summary-pills" aria-label="Сводка по журналу сигналов">
            <Badge tone="forest">обновлений: {formatNumber(summary.updates)}</Badge>
            <Badge tone="neutral">пропущено: {formatNumber(summary.censored)}</Badge>
          </div>
        </div>

        {!hasChanges ? (
          <EmptyState
            icon="📊"
            title="Изменений пока нет"
            text={
              hasAnyActivity
                ? 'После сброса коэффициенты вернулись к 1.00, а журнал сигналов очищен. Проживите несколько дней, чтобы спрос снова начал подстраиваться.'
                : 'Закажите товар и проживите несколько дней — коэффициенты изменятся там, где фактические продажи отличаются от базового ожидания.'
            }
          />
        ) : (
          <div className="changes-grid">
            <div className="changes-col">
              <h4 className="changes-col__title">
                <span aria-hidden="true">📈</span> Сильнее всего выросли
              </h4>
              {topGrowth.length === 0 ? (
                <p className="muted">Нет товаров с ростом коэффициента.</p>
              ) : (
                <ul className="change-list" aria-label="Топ-3 роста коэффициента">
                  {topGrowth.map((change) => (
                    <ChangeItem
                      key={`${change.storeId}-${change.productId}`}
                      change={change}
                      last={
                        eventsByPair.get(pairKey(change.storeId, change.productId))?.at(-1) ?? null
                      }
                      state={game}
                      onShowChart={() => selectChartPair(change.storeId, change.productId)}
                    />
                  ))}
                </ul>
              )}
            </div>
            <div className="changes-col changes-col--down">
              <h4 className="changes-col__title">
                <span aria-hidden="true">📉</span> Сильнее всего упали
              </h4>
              {topDecline.length === 0 ? (
                <p className="muted">Нет товаров с падением коэффициента.</p>
              ) : (
                <ul className="change-list" aria-label="Топ-3 падения коэффициента">
                  {topDecline.map((change) => (
                    <ChangeItem
                      key={`${change.storeId}-${change.productId}`}
                      change={change}
                      last={
                        eventsByPair.get(pairKey(change.storeId, change.productId))?.at(-1) ?? null
                      }
                      state={game}
                      onShowChart={() => selectChartPair(change.storeId, change.productId)}
                    />
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="adapt-table-title" data-testid="adaptation-table-section">
        <div className="section-head section-head--wrap">
          <div>
            <h3 id="adapt-table-title" className="section-title">
              Коэффициенты по товарам
            </h3>
            <p className="section-lead">
              Шкала показывает коэффициент на отрезке {formatFactor(config.min)}–
              {formatFactor(config.max)}, отметка — {formatFactor(config.initial)}. Нажмите
              «График», чтобы открыть пару на графике.
            </p>
          </div>
          <div className="field field--inline">
            <label className="field__label" htmlFor="adapt-store-filter">
              Магазин
            </label>
            <select
              id="adapt-store-filter"
              className="input"
              value={storeFilter}
              onChange={(event) => {
                setStoreFilter(event.target.value);
                setChartStoreId(null);
                setChartProductId(null);
              }}
            >
              <option value="all">Все магазины</option>
              {game.stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon="🏪"
            title="Нет доступных товаров"
            text="В выбранном магазине пока нет товаров для анализа адаптации."
          />
        ) : (
          <div className="table-wrap" tabIndex={0}>
            <table
              className="data-table responsive-table adaptation-table"
              data-testid="adaptation-table"
            >
              <caption className="sr-only">
                Коэффициенты адаптации спроса по магазинам и товарам
              </caption>
              <thead>
                <tr>
                  <th scope="col">Товар</th>
                  <th scope="col">Коэффициент</th>
                  <th scope="col">Изменение</th>
                  <th scope="col">Продано за 7 дней</th>
                  <th scope="col">Базовое ожидание за 7 дней</th>
                  <th scope="col">Последний сигнал</th>
                  <th scope="col">Тренд</th>
                  <th scope="col">
                    <span className="sr-only">График</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const selected =
                    chartStore?.id === row.storeId && chartProduct?.id === row.productId;
                  const tone =
                    row.change === null ? 'neutral' : row.change > 0 ? 'forest' : 'tomato';
                  return (
                    <tr
                      key={row.key}
                      className={cx('adapt-row', selected && 'adapt-row--selected')}
                      data-testid={`adapt-row-${row.storeId}-${row.productId}`}
                    >
                      <td data-label="Товар">
                        <div className="product-cell">
                          <span className="product-cell__icon" aria-hidden="true">
                            {row.icon}
                          </span>
                          <div>
                            <strong className="product-cell__name">{row.productName}</strong>
                            <span className="product-cell__sub">{row.storeName}</span>
                          </div>
                        </div>
                      </td>
                      <td data-label="Коэффициент">
                        <div className="factor-cell">
                          <Badge
                            tone={
                              row.factor > 1.005
                                ? 'forest'
                                : row.factor < 0.995
                                  ? 'tomato'
                                  : 'neutral'
                            }
                          >
                            {formatFactor(row.factor)}
                          </Badge>
                          <span
                            className="factor-scale"
                            role="img"
                            aria-label={`Коэффициент ${formatFactor(row.factor)} на шкале от ${formatFactor(config.min)} до ${formatFactor(config.max)}, середина ${formatFactor(config.initial)}`}
                          >
                            <span
                              className="factor-scale__fill"
                              style={{
                                width: `${Math.min(100, Math.max(0, ((row.factor - config.min) / (config.max - config.min)) * 100))}%`,
                              }}
                            />
                            <span
                              className="factor-scale__mark"
                              style={{
                                left: `${((config.initial - config.min) / (config.max - config.min)) * 100}%`,
                              }}
                            />
                          </span>
                        </div>
                      </td>
                      <td data-label="Изменение">
                        {row.change === null ? (
                          <span className="muted">—</span>
                        ) : (
                          <Badge tone={tone}>{formatSignedFactor(row.change)}</Badge>
                        )}
                      </td>
                      <td data-label="Продано за 7 дней">{row.sold7} шт</td>
                      <td data-label="Базовое ожидание за 7 дней">{formatDecimal(row.base7, 1)}</td>
                      <td data-label="Последний сигнал" className="signal-cell">
                        {describeSignal(row.last)}
                      </td>
                      <td data-label="Тренд">
                        <span
                          className={cx('trend', `trend--${row.trend}`)}
                          title={`Изменение за 7 дней: ${formatSignedFactor(row.trendDelta)}`}
                        >
                          {TREND_LABEL[row.trend]}
                        </span>
                      </td>
                      <td data-label="" className="adapt-chart-cell">
                        <Button
                          variant={selected ? 'primary' : 'secondary'}
                          size="sm"
                          aria-label={`Показать график: ${row.productName}, ${row.storeName}`}
                          aria-pressed={selected}
                          onClick={() => selectChartPair(row.storeId, row.productId)}
                        >
                          График
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {chartStore && chartProduct ? (
        <section
          ref={chartRef}
          className="panel"
          aria-labelledby="adapt-chart-title"
          data-testid="adaptation-chart"
        >
          <div className="section-head section-head--wrap">
            <div>
              <h3 id="adapt-chart-title" className="section-title">
                График коэффициента
              </h3>
              <p className="section-lead">
                Ступенчатая линия — коэффициент после каждого дня, столбики — фактические продажи,
                пунктир — базовое ожидание без коэффициента и шума.
              </p>
            </div>
            <div className="chart-controls">
              <div className="field field--inline">
                <label className="field__label" htmlFor="adapt-chart-store">
                  Магазин
                </label>
                <select
                  id="adapt-chart-store"
                  className="input"
                  value={chartStore.id}
                  onChange={(event) => {
                    setChartStoreId(event.target.value);
                    setChartProductId(null);
                  }}
                >
                  {(storeFilter === 'all'
                    ? game.stores
                    : game.stores.filter((store) => store.id === storeFilter)
                  ).map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field field--inline">
                <label className="field__label" htmlFor="adapt-chart-product">
                  Товар
                </label>
                <select
                  id="adapt-chart-product"
                  className="input"
                  value={chartProduct.id}
                  onChange={(event) => setChartProductId(event.target.value as ProductId)}
                >
                  {chartProducts.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.icon} {product.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          <AdaptationChart
            key={pairKey(chartStore.id, chartProduct.id) + game.adaptationResets.length}
            state={game}
            storeId={chartStore.id}
            productId={chartProduct.id}
            storeName={chartStore.name}
          />
          {chartEventsCount === 0 ? (
            <p className="field-hint">
              Для этой пары ещё нет сигналов: график появится после первого прожитого дня с товаром
              на полке.
            </p>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="adapt-journal-title" data-testid="adaptation-journal">
        <div className="section-head">
          <div>
            <h3 id="adapt-journal-title" className="section-title">
              Журнал сигналов
            </h3>
            <p className="section-lead">
              Последние события адаптации: что продано, каким было базовое ожидание и как изменился
              коэффициент. Серым отмечены дни, когда не хватило товара.
            </p>
          </div>
        </div>

        {shownJournal.length === 0 ? (
          <EmptyState
            icon="📭"
            title={
              game.adaptationEvents.length === 0
                ? 'Журнал сигналов пуст'
                : 'По этому магазину сигналов пока нет'
            }
            text={
              game.adaptationEvents.length === 0
                ? 'Проживите день, чтобы система увидела фактические продажи и сравнила их с базовым ожиданием. После сброса журнал очищается.'
                : 'Выберите «Все магазины» или другой магазин, чтобы увидеть сигналы.'
            }
          />
        ) : (
          <>
            <p className="table-count" data-testid="adaptation-journal-count">
              Показаны последние {shownJournal.length} из {formatNumber(journalEvents.length)}{' '}
              сигналов
              {storeFilter !== 'all' ? ' выбранного магазина' : ''}.
            </p>
            <div className="table-wrap" tabIndex={0}>
              <table
                className="data-table responsive-table journal-table"
                data-testid="journal-table"
              >
                <caption className="sr-only">Журнал сигналов адаптации спроса</caption>
                <thead>
                  <tr>
                    <th scope="col">День</th>
                    <th scope="col">Магазин</th>
                    <th scope="col">Товар</th>
                    <th scope="col">Продано</th>
                    <th scope="col">Базовое ожидание</th>
                    <th scope="col">Продано / ожидание</th>
                    <th scope="col">Коэффициент</th>
                    <th scope="col">Сигнал</th>
                  </tr>
                </thead>
                <tbody>
                  {shownJournal.map((event, index) => (
                    <tr
                      key={`${event.day}-${event.storeId}-${event.productId}-${index}`}
                      className={cx('journal-row', event.censored && 'journal-row--censored')}
                      data-testid={`journal-row-${event.day}-${event.productId}`}
                    >
                      <td data-label="День">
                        <strong>{event.day}</strong>
                      </td>
                      <td data-label="Магазин">{storeNameOf(game, event.storeId)}</td>
                      <td data-label="Товар">
                        <span aria-hidden="true">{productIcon(event.productId)}</span>{' '}
                        {productName(event.productId)}
                      </td>
                      <td data-label="Продано">{event.sold} шт</td>
                      <td data-label="Базовое ожидание">{formatDecimal(event.baseInterest, 1)}</td>
                      <td data-label="Продано / ожидание">{formatDecimal(event.ratio, 2)}</td>
                      <td data-label="Коэффициент">
                        {event.censored ? (
                          <span className="muted">
                            {formatFactor(event.factorBefore)} → {formatFactor(event.factorAfter)}{' '}
                            (без изменений)
                          </span>
                        ) : (
                          <strong>
                            {formatFactor(event.factorBefore)} → {formatFactor(event.factorAfter)}
                          </strong>
                        )}
                      </td>
                      <td data-label="Сигнал">
                        {event.censored ? (
                          <Badge tone="neutral">пропущено: дефицит</Badge>
                        ) : (
                          <Badge tone="forest">обновлён</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {journalEvents.length > JOURNAL_LIMIT ? (
              <p className="field-hint">
                В журнале хранятся последние 500 сигналов, здесь показаны {JOURNAL_LIMIT} самых
                свежих. Выберите магазин, чтобы сузить список.
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
