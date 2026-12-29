import { useRef, useState } from 'react';
import {
  FLAGSHIP_STORE_NAME,
  FORMAT_LABELS,
  MAX_STORES,
  START_STORE_NAME,
  UPGRADES,
} from '@/domain/config';
import {
  getUpgradeOptions,
  openNetwork,
  openThirdStore,
  upgradeToShop,
  type ExpansionSuccess,
} from '@/domain/expansion';
import type { ExpansionKind, GameState, Result } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Badge, Button, Modal } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatRub } from '@/ui/lib/format';

const ACTIONS: Record<ExpansionKind, (state: GameState) => Result<ExpansionSuccess>> = {
  upgrade_shop: upgradeToShop,
  open_network: openNetwork,
  open_store: openThirdStore,
};

/** Что происходит после перехода — короткая подпись для модалки подтверждения. */
function confirmNote(kind: ExpansionKind): string {
  switch (kind) {
    case 'upgrade_shop':
      return `«${START_STORE_NAME}» станет магазином: вырастет трафик, откроются новые товары и слоты правил.`;
    case 'open_network':
      return `Магазин №1 станет флагманом «${FLAGSHIP_STORE_NAME}» формата «${FORMAT_LABELS.network}», откроется новый магазин «${UPGRADES.open_network.newStoreName ?? 'Новый магазин'}». Активным станет новый магазин.`;
    case 'open_store':
      return `Откроется точка «${UPGRADES.open_store.newStoreName ?? 'Новый магазин'}» формата «${FORMAT_LABELS.shop}». Точек в сети станет ${MAX_STORES}.`;
  }
}

export interface UpgradeConfirmModalProps {
  kind: ExpansionKind;
}

/** Подтверждение перехода: что спишется, что останется в кассе, что откроется. */
export function UpgradeConfirmModal({ kind }: UpgradeConfirmModalProps) {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const openModal = useUiStore((state) => state.openModal);
  const pushToast = useUiStore((state) => state.pushToast);

  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  if (!game) return null;
  const option = getUpgradeOptions(game).find((candidate) => candidate.id === kind);
  if (!option) {
    return (
      <Modal title="Развитие" onClose={closeModal} size="md">
        <p className="form-error" role="alert">
          Переход не найден. Закройте окно и попробуйте ещё раз.
        </p>
      </Modal>
    );
  }

  const def = UPGRADES[kind];
  const remaining = game.cash - def.cost;
  const unmet = option.conditions.filter((condition) => !condition.met);
  const canConfirm = option.eligible && remaining >= 0 && !pending;

  const handleConfirm = () => {
    if (pendingRef.current || !canConfirm) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = ACTIONS[kind](game);
      if (!result.ok) {
        setError(result.error.message);
        pushToast(result.error.message, 'error');
        return;
      }
      setGame(result.value.state);
      openModal({ type: 'celebration', kind });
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
      <Button onClick={handleConfirm} disabled={!canConfirm} loading={pending}>
        {option.title} за {formatRub(def.cost)}
      </Button>
    </>
  );

  return (
    <Modal
      title={option.title}
      subtitle={confirmNote(kind)}
      onClose={closeModal}
      locked={pending}
      size="md"
      footer={footer}
      testId="upgrade-confirm"
    >
      <div className="upgrade-confirm">
        <dl className="summary-list">
          <div className="summary-list__row">
            <dt>Спишется с кассы</dt>
            <dd className="amount amount--minus">−{formatRub(def.cost)}</dd>
          </div>
          <div className="summary-list__row">
            <dt>Сейчас в кассе</dt>
            <dd className="amount">{formatRub(game.cash)}</dd>
          </div>
          <div className={cx('summary-list__row', 'summary-list__row--total')}>
            <dt>Останется в кассе</dt>
            <dd className={cx('amount', remaining < 0 && 'amount--minus')}>
              {formatRub(Math.max(0, remaining))}
            </dd>
          </div>
        </dl>

        <div>
          <h3 className="subtitle">Что откроется</h3>
          <ul className="unlock-list">
            {option.unlocks.map((benefit) => (
              <li key={benefit}>{benefit}</li>
            ))}
          </ul>
        </div>

        <p className="field-hint">
          Оплата пройдёт одной операцией «Развитие». Прошлые операции, остатки и цены не изменятся.
        </p>

        {unmet.length > 0 ? (
          <p className="form-error" role="alert">
            Пока не выполнены условия: {unmet.map((condition) => condition.label).join(', ')}.
          </p>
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

const CELEBRATION: Record<
  ExpansionKind,
  { title: string; emoji: string; text: string; badge: string }
> = {
  upgrade_shop: {
    title: 'Магазин открыт!',
    emoji: '🎉',
    badge: 'Новый этап',
    text: `«${START_STORE_NAME}» модернизирован: теперь это полноценный магазин. Витрина стала больше, а полки — шире.`,
  },
  open_network: {
    title: 'Сеть запущена!',
    emoji: '🏬',
    badge: 'Сеть',
    text: `«${FLAGSHIP_STORE_NAME}» стал флагманом сети, а «${UPGRADES.open_network.newStoreName ?? 'новый магазин'}» уже открыт и выбран активным. Переключайтесь между магазинами на сцене.`,
  },
  open_store: {
    title: 'Третья точка открыта!',
    emoji: '🏪',
    badge: '3 точки',
    text: `«${UPGRADES.open_store.newStoreName ?? 'Новый магазин'}» открыт и выбран активным. В сети теперь ${MAX_STORES} точки — максимум.`,
  },
};

export interface UpgradeCelebrationModalProps {
  kind: ExpansionKind;
}

/** Празднование после успешного перехода: что открылось и куда идти дальше. */
export function UpgradeCelebrationModal({ kind }: UpgradeCelebrationModalProps) {
  const closeModal = useUiStore((state) => state.closeModal);
  const setActiveTab = useUiStore((state) => state.setActiveTab);
  const game = gameStore((state) => state.game);
  const info = CELEBRATION[kind];
  const option = game ? getUpgradeOptions(game).find((candidate) => candidate.id === kind) : null;
  const unlocks = option?.unlocks ?? [];

  return (
    <Modal
      title={info.title}
      onClose={() => {
        closeModal();
        setActiveTab('store');
      }}
      size="md"
      testId="upgrade-celebration"
      footer={
        <Button
          onClick={() => {
            closeModal();
            setActiveTab('store');
          }}
        >
          Отлично
        </Button>
      }
    >
      <div className="celebration">
        <div className="celebration__burst" aria-hidden="true">
          <span>{info.emoji}</span>
          {Array.from({ length: 12 }, (_, i) => (
            <i key={i} className="confetti" style={{ transform: `rotate(${i * 30}deg)` }} />
          ))}
        </div>
        <Badge tone="forest">{info.badge}</Badge>
        <p className="celebration__text">{info.text}</p>
        {unlocks.length > 0 ? (
          <>
            <h3 className="subtitle">Что разблокировано</h3>
            <ul className="unlock-list unlock-list--celebrate">
              {unlocks.map((benefit) => (
                <li key={benefit}>{benefit}</li>
              ))}
            </ul>
          </>
        ) : null}
        {game && game.stores.length > 1 ? (
          <p className="field-hint">
            Открыть другой магазин можно переключателем над сценой. Правила, цены и остатки у
            каждого магазина свои.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
