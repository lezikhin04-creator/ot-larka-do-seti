import { getActiveStore, setActiveStore } from '@/domain/expansion';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button, StoreSwitcher } from '@/ui/components';
import { getLowStockStoreIds } from '@/ui/lib/stores';
import { BusinessPath } from './BusinessPath';
import { OnboardingCard } from './OnboardingCard';
import { PlayDayButton } from './PlayDayButton';
import { StoreScene } from './StoreScene';

/** Экран «Магазин»: сцена, действия, путь бизнеса. */
export function StoreScreen() {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const openModal = useUiStore((state) => state.openModal);
  if (!game) return null;

  const store = getActiveStore(game);

  const lowStoreIds = getLowStockStoreIds(game);

  const switchTo = (storeId: string) => {
    const result = setActiveStore(game, storeId);
    if (result.ok && result.value !== game) {
      setGame(result.value);
    }
  };

  return (
    <div className="screen screen--store" data-testid="screen-store">
      <header className="screen__head">
        <div>
          <h2 className="screen__title">{store.name}</h2>
        </div>
      </header>

      <OnboardingCard />
      <StoreSwitcher
        stores={game.stores}
        activeStoreId={store.id}
        onSelect={switchTo}
        lowStoreIds={lowStoreIds}
      />

      <div className="action-bar" role="group" aria-label="Действия магазина">
        <Button
          onClick={() => openModal({ type: 'purchase', storeId: store.id })}
          icon={<span aria-hidden="true">📦</span>}
        >
          Поставка
        </Button>
        <Button
          variant="secondary"
          onClick={() => openModal({ type: 'sale', storeId: store.id })}
          icon={<span aria-hidden="true">🧾</span>}
        >
          Продать
        </Button>
        <Button
          variant="secondary"
          onClick={() => openModal({ type: 'withdraw' })}
          icon={<span aria-hidden="true">💸</span>}
        >
          Забрать деньги
        </Button>
        <PlayDayButton />
        <Button
          variant="ghost"
          onClick={() => openModal({ type: 'bulk' })}
          icon={<span aria-hidden="true">⏩</span>}
        >
          Симуляция дней
        </Button>
      </div>

      <StoreScene state={game} store={store} />

      <BusinessPath />
    </div>
  );
}
