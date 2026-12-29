import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button } from '@/ui/components';

/** Приветственная карточка новой игры; скрывается навсегда после «Понятно». */
export function OnboardingCard() {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const openModal = useUiStore((state) => state.openModal);
  if (!game || game.onboarding.dismissed) return null;

  return (
    <section className="onboarding" aria-labelledby="onboarding-title" data-testid="onboarding">
      <span className="onboarding__icon" aria-hidden="true">
        🧭
      </span>
      <div className="onboarding__text">
        <h2 id="onboarding-title" className="onboarding__title">
          Цель — от ларька до сети
        </h2>
        <ol className="onboarding__steps">
          <li>Закажите товар.</li>
          <li>Продайте или проживите день.</li>
          <li>Следите за кассой и остатками.</li>
        </ol>
      </div>
      <div className="onboarding__actions">
        <Button size="sm" onClick={() => setGame({ ...game, onboarding: { dismissed: true } })}>
          Понятно
        </Button>
        <button type="button" className="link-btn" onClick={() => openModal({ type: 'help' })}>
          Как играть
        </button>
      </div>
    </section>
  );
}
