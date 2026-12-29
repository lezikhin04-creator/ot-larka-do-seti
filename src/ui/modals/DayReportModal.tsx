import { FORMAT_LABELS } from '@/domain/config';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Badge, Button, Modal, StatCard } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatFactor, formatRub, formatSignedFactor, formatSignedRub } from '@/ui/lib/format';
import { describeAutomationEvent, productIcon, productName } from '@/ui/lib/labels';
import type { DayReport } from '@/ui/lib/reports';

export interface DayReportModalProps {
  report: DayReport;
}

/** Отчёт о прожитом дне: итоги по магазинам, правила, адаптация, касса до → после. */
export function DayReportModal({ report }: DayReportModalProps) {
  const closeModal = useUiStore((state) => state.closeModal);
  const game = gameStore((state) => state.game);

  const totals = report.stores.reduce(
    (acc, store) => ({
      revenue: acc.revenue + store.summary.revenue,
      receipts: acc.receipts + store.summary.receipts,
      lostUnits: acc.lostUnits + store.summary.lostUnits,
      lostRevenue: acc.lostRevenue + store.summary.lostRevenue,
    }),
    { revenue: 0, receipts: 0, lostUnits: 0, lostRevenue: 0 },
  );
  const cashDelta = report.cashAfter - report.cashBefore;
  const nextDay = game?.day ?? report.day + 1;
  const hasLost = totals.lostUnits > 0;

  return (
    <Modal
      title={`День ${report.day} прожит`}
      subtitle={`Наступил день ${nextDay}. Итоги дня — ниже.`}
      onClose={closeModal}
      size="lg"
      testId="day-report"
      footer={<Button onClick={closeModal}>Дальше</Button>}
    >
      <div className="report">
        <div className="stat-grid stat-grid--4">
          <StatCard
            label="Касса"
            value={`${formatRub(report.cashBefore)} → ${formatRub(report.cashAfter)}`}
            hint={`${formatSignedRub(cashDelta)} за день`}
            icon="💵"
            tone={cashDelta >= 0 ? 'forest' : 'tomato'}
            size="sm"
          />
          <StatCard
            label="Выручка"
            value={formatRub(totals.revenue)}
            hint={`Чеков: ${totals.receipts}`}
            icon="💰"
            tone="mustard"
            size="sm"
          />
          <StatCard
            label="Чеки"
            value={String(totals.receipts)}
            hint="покупок за день"
            icon="🧾"
            size="sm"
          />
          <StatCard
            label="Упущенные продажи"
            value={hasLost ? `${totals.lostUnits} шт` : 'нет'}
            hint={hasLost ? `недополучено ${formatRub(totals.lostRevenue)}` : 'товара хватило всем'}
            icon={hasLost ? '😕' : '👍'}
            tone={hasLost ? 'tomato' : 'plain'}
            size="sm"
          />
        </div>

        {report.stores.map((store) => {
          const changes = store.adaptationChanges;
          return (
            <section
              key={store.storeId}
              className="report-store"
              aria-label={`Итоги магазина «${store.storeName}»`}
            >
              <header className="report-store__head">
                <h3 className="report-store__title">{store.storeName}</h3>
                <Badge tone="neutral">{FORMAT_LABELS[store.format]}</Badge>
              </header>

              <dl className="report-store__facts">
                <div>
                  <dt>Выручка</dt>
                  <dd>{formatRub(store.summary.revenue)}</dd>
                </div>
                <div>
                  <dt>Чеков</dt>
                  <dd>{store.summary.receipts}</dd>
                </div>
                <div>
                  <dt>Продано</dt>
                  <dd>{store.summary.unitsSold} шт</dd>
                </div>
                <div className={cx(store.summary.lostUnits > 0 && 'is-warn')}>
                  <dt>Упущено</dt>
                  <dd>
                    {store.summary.lostUnits > 0
                      ? `${store.summary.lostUnits} шт · ${formatRub(store.summary.lostRevenue)}`
                      : '0 шт'}
                  </dd>
                </div>
              </dl>

              <div className="report-store__grid">
                <div>
                  <h4 className="report-store__subtitle">Срабатывания правил</h4>
                  {store.automationEvents.length === 0 ? (
                    <p className="muted">Правила не срабатывали.</p>
                  ) : (
                    <ul className="report-list">
                      {store.automationEvents.map((event) => (
                        <li
                          key={event.id}
                          className={cx(
                            'report-list__item',
                            event.status === 'executed'
                              ? 'report-list__item--ok'
                              : 'report-list__item--warn',
                          )}
                        >
                          <span aria-hidden="true">{event.status === 'executed' ? '✓' : '⚠'}</span>{' '}
                          {productIcon(event.productId)} {productName(event.productId)} —{' '}
                          {describeAutomationEvent(event)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="report-store__subtitle">Изменения адаптации</h4>
                  {changes.length === 0 ? (
                    <p className="muted">
                      Коэффициенты не изменились (нет товара на полках или был дефицит).
                    </p>
                  ) : (
                    <ul className="report-list">
                      {changes.map((change) => (
                        <li key={change.productId} className="report-list__item">
                          <span aria-hidden="true">{productIcon(change.productId)}</span>{' '}
                          {productName(change.productId)}:{' '}
                          <strong>{formatFactor(change.factorBefore)}</strong> →{' '}
                          <strong>{formatFactor(change.factorAfter)}</strong>{' '}
                          <span
                            className={cx('delta', change.delta > 0 ? 'delta--up' : 'delta--down')}
                          >
                            ({formatSignedFactor(change.delta)})
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          );
        })}

        <p className="report__note">
          Спрос обновляется вечером по фактическим продажам. День с дефицитом товара коэффициент не
          меняет: система не делает вывода из нехватки. Подробности — во вкладках «Операции» и
          «Адаптация».
        </p>
      </div>
    </Modal>
  );
}
