import { useEffect, useRef, useState } from 'react';
import { BULK_MAX_DAYS, BULK_MIN_DAYS, PRODUCT_CATALOG } from '@/domain/config';
import { playDays } from '@/domain/bulk';
import type { BulkReport } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Badge, Button, Modal, ProgressBar, StatCard } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatDays, formatRub, formatSignedFactor, formatSignedRub } from '@/ui/lib/format';

const PRESETS = [1, 7, 14, 30] as const;
/** Небольшая задержка, чтобы игрок увидел индикацию выполнения и защиту от двойного клика. */
const RUN_DELAY_MS = 80;

/** Модалка массовой симуляции N дней (1–30) с индикацией выполнения и защитой от закрытия. */
export function BulkModal() {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const openModal = useUiStore((state) => state.openModal);
  const pushToast = useUiStore((state) => state.pushToast);

  const [text, setText] = useState('7');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  if (!game) return null;

  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  const valid = Number.isInteger(parsed) && parsed >= BULK_MIN_DAYS && parsed <= BULK_MAX_DAYS;
  const validationError =
    text === '' || valid
      ? null
      : `Укажите целое число дней от ${BULK_MIN_DAYS} до ${BULK_MAX_DAYS}.`;
  const shownError = error ?? validationError;
  const lastDay = valid ? game.day + parsed - 1 : null;

  const handleRun = () => {
    if (pendingRef.current || !valid) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    // setTimeout, а не микротаска: браузер успевает отрисовать «Считаем дни…».
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const current = gameStore.getState().game;
      if (!current) {
        pendingRef.current = false;
        setPending(false);
        return;
      }
      try {
        const result = playDays(current, parsed);
        if (!result.ok) {
          setError(result.error.message);
          pushToast(result.error.message, 'error');
          pendingRef.current = false;
          setPending(false);
          return;
        }
        setGame(result.value.state);
        openModal({ type: 'bulkReport', report: result.value.report });
        pushToast(
          `Прожито ${formatDays(result.value.report.daysPlayed)}: касса ${formatRub(result.value.report.cashEnd)}.`,
          'success',
        );
      } catch (caught) {
        const message =
          caught instanceof Error ? caught.message : 'Не удалось прожить дни. Попробуйте ещё раз.';
        setError(message);
        pushToast(message, 'error');
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    }, RUN_DELAY_MS);
  };

  const footer = (
    <>
      <Button variant="secondary" onClick={closeModal} disabled={pending}>
        Отмена
      </Button>
      <Button onClick={handleRun} disabled={!valid || pending} loading={pending}>
        {valid ? `Прожить ${formatDays(parsed)}` : 'Прожить дни'}
      </Button>
    </>
  );

  return (
    <Modal
      title="Симуляция дней"
      subtitle="Несколько дней подряд по обычным правилам игры"
      onClose={closeModal}
      locked={pending}
      size="md"
      footer={footer}
      testId="bulk-modal"
    >
      <div className="form-grid">
        <div className="field">
          <label className="field__label" htmlFor="bulk-days">
            Сколько дней прожить
          </label>
          <input
            id="bulk-days"
            className="input"
            data-autofocus
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={text}
            disabled={pending}
            aria-invalid={shownError !== null}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                handleRun();
              }
            }}
          />
        </div>

        <div className="quick-row" role="group" aria-label="Быстрый выбор числа дней">
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={cx('chip-btn', parsed === preset && 'chip-btn--active')}
              aria-pressed={parsed === preset}
              disabled={pending}
              onClick={() => {
                setText(String(preset));
                setError(null);
              }}
            >
              {preset} {preset === 1 ? 'день' : preset < 5 ? 'дня' : 'дней'}
            </button>
          ))}
        </div>

        <p className="field-hint">
          За один раз можно прожить от {BULK_MIN_DAYS} до {BULK_MAX_DAYS} дней. Каждый день — как
          нажатие «Прожить день»: утром срабатывают правила автоматизации, днём идут продажи,
          вечером обновляются коэффициенты адаптации. Игра идёт с дня {game.day}
          {lastDay !== null ? ` по день ${lastDay}` : ''}.
        </p>

        {pending ? (
          <div className="bulk-pending" role="status" data-testid="bulk-pending">
            <span className="spinner" aria-hidden="true" />
            <span>Считаем дни… Это может занять пару секунд.</span>
            <ProgressBar value={1} max={1} label="Выполняется симуляция дней" tone="mustard" />
          </div>
        ) : null}

        {shownError ? (
          <p className="form-error" role="alert">
            {shownError}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export interface BulkReportModalProps {
  report: BulkReport;
}

/** Итоговый отчёт массовой симуляции. */
export function BulkReportModal({ report }: BulkReportModalProps) {
  const closeModal = useUiStore((state) => state.closeModal);
  const applyOperationsPreset = useUiStore((state) => state.applyOperationsPreset);
  const stores = gameStore((state) => state.game?.stores ?? []);
  const storeName = (storeId: string): string =>
    stores.find((store) => store.id === storeId)?.name ?? storeId;

  const cashDelta = report.cashEnd - report.cashStart;
  const hasLost = report.lostUnits > 0;
  const hasAdaptationChanges =
    report.adaptation.topGrowth.length > 0 || report.adaptation.topDecline.length > 0;
  const range =
    report.fromDay === report.toDay
      ? `день ${report.fromDay}`
      : `дни ${report.fromDay}–${report.toDay}`;

  return (
    <Modal
      title={`Симуляция: ${range}`}
      subtitle={`Прожито ${formatDays(report.daysPlayed)} · наступил день ${report.toDay + 1}`}
      onClose={closeModal}
      size="lg"
      testId="bulk-report"
      footer={
        <>
          <Button variant="secondary" onClick={closeModal}>
            Закрыть
          </Button>
          <Button
            onClick={() => applyOperationsPreset({ fromDay: report.fromDay, toDay: report.toDay })}
          >
            Показать операции
          </Button>
        </>
      }
    >
      <div className="report" data-testid="bulk-report-body">
        <div className="stat-grid stat-grid--3">
          <StatCard
            label="Дней прожито"
            value={String(report.daysPlayed)}
            hint={`${range}, операций: ${report.operationsCreated.purchase + report.operationsCreated.sale + report.operationsCreated.withdrawal + report.operationsCreated.expansion}`}
            icon="📅"
            size="sm"
          />
          <StatCard
            label="Касса: начало → конец"
            value={`${formatRub(report.cashStart)} → ${formatRub(report.cashEnd)}`}
            hint={`${formatSignedRub(cashDelta)} за период`}
            icon="💵"
            tone={cashDelta >= 0 ? 'forest' : 'tomato'}
            size="sm"
          />
          <StatCard
            label="Чеки"
            value={String(report.receipts)}
            hint={`продано ${report.unitsSold} шт`}
            icon="🧾"
            size="sm"
          />
          <StatCard
            label="Выручка"
            value={formatRub(report.revenue)}
            hint="Σ продаж"
            icon="💰"
            tone="mustard"
            size="sm"
          />
          <StatCard
            label="Закупки"
            value={formatRub(report.purchases)}
            hint="расходы периода"
            icon="📦"
            size="sm"
          />
          <StatCard
            label="Операционный результат"
            value={formatRub(report.operatingResult)}
            hint="выручка − закупки"
            icon="📊"
            tone={report.operatingResult >= 0 ? 'forest' : 'tomato'}
            size="sm"
          />
          <StatCard
            label="Дефицит"
            value={hasLost ? `${report.lostUnits} шт` : 'нет'}
            hint={hasLost ? `недополучено ${formatRub(report.lostRevenue)}` : 'полок хватило всем'}
            icon={hasLost ? '😕' : '👍'}
            tone={hasLost ? 'tomato' : 'plain'}
            size="sm"
          />
          <StatCard
            label="Автоматизация"
            value={`${report.automation.executed} из ${report.automation.executed + report.automation.skipped}`}
            hint={`пропущено ${report.automation.skipped}, из них из-за денег ${report.automation.skippedInsufficientFunds}`}
            icon="🤖"
            size="sm"
          />
          <StatCard
            label="Сумма автозакупок"
            value={formatRub(report.automation.purchasedAmount)}
            hint="исполненные правила"
            icon="⚙️"
            size="sm"
          />
        </div>

        {report.expansion > 0 || report.withdrawals > 0 ? (
          <p className="report__note">
            Отдельно от расходов: инвестиции в развитие {formatRub(report.expansion)}, выводы
            владельцу {formatRub(report.withdrawals)}.
          </p>
        ) : null}

        {report.emptyDays && report.emptyDays > 0 ? (
          <div className="notice notice--soft" role="status">
            <span>
              Дней без событий: {report.emptyDays}. Похоже, полки пусты или товар не продавался —
              закажите товар и проверьте правила.
            </span>
          </div>
        ) : null}

        <section className="report-store" aria-labelledby="bulk-auto-title">
          <h3 id="bulk-auto-title" className="report-store__title">
            Автоматизация
          </h3>
          <ul className="report-list">
            <li className="report-list__item report-list__item--ok">
              Сработало: <strong>{report.automation.executed}</strong> · закуплено на{' '}
              <strong>{formatRub(report.automation.purchasedAmount)}</strong>
            </li>
            <li
              className={cx(
                'report-list__item',
                report.automation.skipped > 0 ? 'report-list__item--warn' : 'report-list__item--ok',
              )}
            >
              Пропущено: <strong>{report.automation.skipped}</strong> · из-за нехватки денег:{' '}
              <strong>{report.automation.skippedInsufficientFunds}</strong>
            </li>
          </ul>
        </section>

        <section className="report-store" aria-labelledby="bulk-adapt-title">
          <h3 id="bulk-adapt-title" className="report-store__title">
            Адаптация спроса
          </h3>
          <p className="muted">
            Обновлений коэффициентов: {report.adaptation.updates} · пропущено из-за дефицита
            (цензурировано): {report.adaptation.censored}
          </p>
          {hasAdaptationChanges ? (
            <div className="report-store__grid">
              <div>
                <h4 className="report-store__subtitle">Сильнее всего выросли</h4>
                <ChangeList
                  title="Рост спроса"
                  changes={report.adaptation.topGrowth}
                  storeName={storeName}
                />
              </div>
              <div>
                <h4 className="report-store__subtitle">Сильнее всего упали</h4>
                <ChangeList
                  title="Падение спроса"
                  changes={report.adaptation.topDecline}
                  storeName={storeName}
                />
              </div>
            </div>
          ) : (
            <p className="muted">Коэффициенты за эти дни не изменились.</p>
          )}
        </section>
      </div>
    </Modal>
  );
}

interface ChangeListProps {
  title: string;
  changes: BulkReport['adaptation']['topGrowth'];
  storeName: (storeId: string) => string;
}

function ChangeList({ title, changes, storeName }: ChangeListProps) {
  if (changes.length === 0) {
    return <p className="muted">Нет изменений в эту сторону.</p>;
  }
  return (
    <ul className="report-list" aria-label={title}>
      {changes.map((change) => (
        <li key={`${change.storeId}-${change.productId}`} className="report-list__item">
          <span aria-hidden="true">{PRODUCT_CATALOG[change.productId].icon}</span>{' '}
          {PRODUCT_CATALOG[change.productId].name}
          <span className="muted"> · {storeName(change.storeId)}</span>:{' '}
          {change.factorBefore.toFixed(2)} → {change.factorAfter.toFixed(2)}{' '}
          <Badge tone={change.delta > 0 ? 'forest' : 'tomato'}>
            {formatSignedFactor(change.delta)}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
