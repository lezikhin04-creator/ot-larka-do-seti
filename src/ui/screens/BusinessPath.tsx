import { getBusinessStage, getRuleSlots } from '@/domain/capabilities';
import { getUpgradeOptions } from '@/domain/expansion';
import type { ExpansionKind, GameState, UpgradeCondition, UpgradeOption } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Badge, Button, ProgressBar } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatRub } from '@/ui/lib/format';

function formatConditionValue(condition: UpgradeCondition): string {
  if (condition.unit === 'money') {
    return `${formatRub(condition.current)} / ${formatRub(condition.target)}`;
  }
  if (condition.unit === 'flag') {
    return condition.met ? 'выполнено' : 'пока нет';
  }
  return `${condition.current} / ${condition.target}`;
}

function conditionRatio(condition: UpgradeCondition): number {
  if (condition.unit === 'flag') {
    return condition.met ? 1 : 0;
  }
  if (condition.target <= 0) {
    return condition.met ? 1 : 0;
  }
  return Math.min(1, Math.max(0, condition.current / condition.target));
}

export interface UpgradeCardProps {
  option: UpgradeOption;
  onChoose: (kind: ExpansionKind) => void;
}

/** Карточка перехода: условия с прогрессом, стоимость, выгоды и кнопка действия. */
export function UpgradeCard({ option, onChoose }: UpgradeCardProps) {
  const unmet = option.conditions.filter((condition) => !condition.met).length;
  return (
    <article
      className={cx('upgrade-card', !option.eligible && 'upgrade-card--locked')}
      data-testid={`upgrade-${option.id}`}
    >
      <header className="upgrade-card__head">
        <h3 className="upgrade-card__title">{option.title}</h3>
        <Badge tone="mustard">{formatRub(option.cost)}</Badge>
      </header>

      <ul className="upgrade-card__conditions" aria-label="Условия перехода">
        {option.conditions.map((condition) => (
          <li key={condition.label} className={cx('condition', condition.met && 'condition--met')}>
            <div className="condition__row">
              <span className="condition__label">
                <span aria-hidden="true">{condition.met ? '✓' : '○'}</span> {condition.label}
              </span>
              <span className="condition__value">{formatConditionValue(condition)}</span>
            </div>
            <ProgressBar
              value={conditionRatio(condition)}
              max={1}
              label={`${condition.label}: ${formatConditionValue(condition)}`}
              tone={condition.met ? 'forest' : 'mustard'}
            />
          </li>
        ))}
      </ul>

      <div className="upgrade-card__unlocks">
        <h4 className="upgrade-card__subtitle">Что откроется</h4>
        <ul className="unlock-list">
          {option.unlocks.map((benefit) => (
            <li key={benefit}>{benefit}</li>
          ))}
        </ul>
      </div>

      <div className="upgrade-card__action">
        <Button
          block
          disabled={!option.eligible}
          onClick={() => onChoose(option.id)}
          aria-label={`${option.title} за ${formatRub(option.cost)}`}
        >
          {option.title} за {formatRub(option.cost)}
        </Button>
        {unmet > 0 ? (
          <p className="upgrade-card__note">
            Кнопка станет доступна, когда все условия будут выполнены (осталось: {unmet}).
          </p>
        ) : (
          <p className="upgrade-card__note upgrade-card__note--ok">
            Все условия выполнены — можно переходить.
          </p>
        )}
      </div>
    </article>
  );
}

const PATH_STEPS = [
  { id: 'stall', label: 'Ларёк' },
  { id: 'shop', label: 'Магазин' },
  { id: 'network', label: 'Сеть' },
  { id: 'third', label: 'Третья точка' },
] as const;

type PathStepId = (typeof PATH_STEPS)[number]['id'];

function stepState(step: PathStepId, state: GameState): 'done' | 'current' | 'upcoming' {
  const stage = getBusinessStage(state);
  const { shopDay, networkDay, thirdStoreDay } = state.milestones;
  switch (step) {
    case 'stall':
      return shopDay !== null || stage !== 'stall' ? 'done' : 'current';
    case 'shop':
      if (networkDay !== null) return 'done';
      return stage === 'shop' ? 'current' : 'upcoming';
    case 'network':
      if (thirdStoreDay !== null) return 'done';
      return stage === 'network' ? 'current' : 'upcoming';
    case 'third':
      return thirdStoreDay !== null || state.stores.length >= 3 ? 'done' : 'upcoming';
  }
}

/** «Путь бизнеса»: лента этапов, текущая цель и карточки доступных переходов. */
export function BusinessPath() {
  const game = gameStore((state) => state.game);
  const openModal = useUiStore((state) => state.openModal);
  if (!game) return null;

  const options = getUpgradeOptions(game);
  const pending = options.filter((option) => !option.completed);
  const nextGoal = pending[0];
  const slots = getRuleSlots(game);
  const stage = getBusinessStage(game);

  return (
    <section className="path" aria-labelledby="path-title">
      <div className="path__head">
        <div>
          <p className="eyebrow">Развитие</p>
          <h2 id="path-title" className="section-title">
            Путь бизнеса
          </h2>
        </div>
        {stage === 'network' ? (
          <p className="path__hint" data-testid="network-rules-hint">
            Слотов правил: {slots} — общие для всей сети. Свободно: {slots - game.rules.length}.
          </p>
        ) : null}
      </div>

      <ol className="path-steps" aria-label="Этапы бизнеса">
        {PATH_STEPS.map((step, index) => {
          const state = stepState(step.id, game);
          return (
            <li
              key={step.id}
              className={cx('path-step', `path-step--${state}`)}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <span className="path-step__dot" aria-hidden="true">
                {state === 'done' ? '✓' : index + 1}
              </span>
              <span className="path-step__label">{step.label}</span>
              {state === 'done' ? <span className="sr-only"> (пройдено)</span> : null}
              {state === 'current' ? <span className="sr-only"> (текущий этап)</span> : null}
            </li>
          );
        })}
      </ol>

      <div className="path__goal" data-testid="current-goal">
        {nextGoal ? (
          <>
            <span className="path__goal-label">Текущая цель</span>
            <strong className="path__goal-title">{nextGoal.title}</strong>
            <span className="path__goal-text">
              Выполнено условий: {nextGoal.conditions.filter((c) => c.met).length} из{' '}
              {nextGoal.conditions.length}. Стоимость перехода — {formatRub(nextGoal.cost)}.
            </span>
          </>
        ) : (
          <>
            <span className="path__goal-label">Цель достигнута</span>
            <strong className="path__goal-title">Сеть из трёх точек работает!</strong>
            <span className="path__goal-text">
              Все этапы пройдены. Управляйте ценами, правилами и ассортиментом.
            </span>
          </>
        )}
      </div>

      {pending.length > 0 ? (
        <div className="upgrade-grid">
          {pending.map((option) => (
            <UpgradeCard
              key={option.id}
              option={option}
              onChoose={(kind) => openModal({ type: 'upgrade', kind })}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
