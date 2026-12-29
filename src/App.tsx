import { Activity, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { INITIAL_CASH, MAX_STORES, PRODUCTS, RULE_SLOTS_BY_STAGE } from '@/domain/config';
import { createNewGame } from '@/domain/newGame';
import { gameStore } from '@/game/store';
import { resetUiState, useUiStore, type TabId } from '@/game/uiStore';
import { Storefront } from '@/ui/components/Storefront';
import { AppShell } from '@/ui/AppShell';
import { ToastHost, Button } from '@/ui/components';
import { ErrorBoundary } from '@/ui/ErrorBoundary';
import { formatRub } from '@/ui/lib/format';
import { ModalHost } from '@/ui/modals/ModalHost';
import { AdaptationScreen } from '@/ui/screens/AdaptationScreen';
import { AutomationScreen } from '@/ui/screens/AutomationScreen';
import { OperationsScreen } from '@/ui/screens/OperationsScreen';
import { ProductsScreen } from '@/ui/screens/ProductsScreen';
import { ReconciliationScreen } from '@/ui/screens/ReconciliationScreen';
import { StoreScreen } from '@/ui/screens/StoreScreen';

const START_FACTS = [
  { label: 'Товаров в каталоге', value: String(PRODUCTS.length) },
  { label: 'Стартовая касса', value: formatRub(INITIAL_CASH) },
  { label: 'Магазинов в сети', value: `до ${MAX_STORES}` },
  {
    label: 'Слоты правил',
    value: `${RULE_SLOTS_BY_STAGE.stall} → ${RULE_SLOTS_BY_STAGE.shop} → ${RULE_SLOTS_BY_STAGE.network}`,
  },
];

const START_STEPS = [
  {
    icon: '📦',
    title: 'Закажите товар',
    text: 'Оформите первую поставку в ларёк: касса уменьшится, полки наполнятся.',
  },
  {
    icon: '🧾',
    title: 'Продайте или проживите день',
    text: 'Покупатели придут сами. Следите за чеками, упущенными продажами и остатками.',
  },
  {
    icon: '📈',
    title: 'Растите и автоматизируйте',
    text: 'Настройте цены, правила автозакупок и пройдите путь от ларька до сети из трёх точек.',
  },
];

/** Экран до начала игры: короткое знакомство и кнопка «Начать новую игру». */
function StartScreen() {
  const startNewGame = gameStore((state) => state.startNewGame);

  const handleStart = () => {
    const fresh = createNewGame();
    startNewGame(fresh);
    resetUiState();
  };

  return (
    <section className="start-screen" aria-labelledby="start-title" data-testid="start-screen">
      <div className="start-hero">
        <div className="start-hero__copy">
          <p className="eyebrow">День 1 · Ларёк у дома</p>
          <h2 id="start-title" className="start-hero__title">
            Откройте свой первый ларёк
          </h2>
          <p className="start-hero__lead">
            У вас {formatRub(INITIAL_CASH)} и пустые полки. Соберите первый заказ, назначьте цены и
            вырастите бизнес до сети из трёх магазинов.
          </p>
          <div className="start-hero__actions">
            <Button size="lg" onClick={handleStart}>
              Начать новую игру <span aria-hidden="true">→</span>
            </Button>
          </div>
        </div>
        <Storefront name="Ларёк у дома" format="stall" stocked />
      </div>

      <ol className="start-steps">
        {START_STEPS.map((step) => (
          <li key={step.title} className="start-step">
            <span className="start-step__icon" aria-hidden="true">
              {step.icon}
            </span>
            <h3 className="start-step__title">{step.title}</h3>
            <p className="start-step__text">{step.text}</p>
          </li>
        ))}
      </ol>

      <section className="start-facts" aria-label="Ключевые параметры игры">
        <h3 className="start-facts__title">Что внутри</h3>
        <dl className="facts">
          {START_FACTS.map((fact) => (
            <div key={fact.label} className="fact">
              <dt className="fact__label">{fact.label}</dt>
              <dd className="fact__value">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </section>
  );
}

function ActiveScreen({ tab }: { tab: TabId }) {
  switch (tab) {
    case 'store':
      return <StoreScreen />;
    case 'products':
      return <ProductsScreen />;
    case 'operations':
      return <OperationsScreen />;
    case 'automation':
      return <AutomationScreen />;
    case 'adaptation':
      return <AdaptationScreen />;
    case 'reconciliation':
      return <ReconciliationScreen />;
  }
}

// При переходах сохраняем фильтры и позицию прокрутки уже открытых разделов.
function GameScreens() {
  const activeTab = useUiStore((state) => state.activeTab);
  const preset = useUiStore((state) => state.operationsPreset);
  const [visited, setVisited] = useState<TabId[]>([activeTab]);
  if (!visited.includes(activeTab)) setVisited([...visited, activeTab]);
  const scroll = useRef<Partial<Record<TabId, number>>>({});
  const previousPreset = useRef(preset);
  useLayoutEffect(() => {
    if (previousPreset.current !== preset) {
      scroll.current.operations = 0;
      previousPreset.current = preset;
    }
    const y = scroll.current[activeTab] ?? 0;
    if (window.scrollY !== y) window.scrollTo(0, y);
    const remember = () => {
      scroll.current[activeTab] = window.scrollY;
    };
    window.addEventListener('scroll', remember);
    return () => window.removeEventListener('scroll', remember);
  }, [activeTab, preset]);
  return visited.map((tab) => (
    <Activity key={tab} mode={tab === activeTab ? 'visible' : 'hidden'}>
      <ActiveScreen tab={tab} />
    </Activity>
  ));
}

/** Корень приложения: гидратация, уведомление после загрузки, оболочка, экран и слои модалок/тостов. */
export function App() {
  const game = gameStore((state) => state.game);
  const hydrated = gameStore((state) => state.hydrated);
  const bootNotice = gameStore((state) => state.bootNotice);
  const dismissBootNotice = gameStore((state) => state.dismissBootNotice);
  const session = useUiStore((state) => state.session);
  const saveStatus = gameStore((state) => state.saveStatus);

  useEffect(() => {
    if (!gameStore.getState().hydrated) {
      gameStore.getState().hydrate();
    }
  }, []);

  return (
    <ErrorBoundary>
      <a className="skip-link" href="#main">
        Перейти к содержимому
      </a>
      <AppShell>
        {bootNotice ? (
          <div className="notice notice--soft" role="alert" data-testid="boot-notice">
            <span>{bootNotice}</span>
            <button type="button" className="notice__close" onClick={dismissBootNotice}>
              Понятно
            </button>
          </div>
        ) : null}
        {saveStatus.state === 'error' && saveStatus.message ? (
          <div className="notice" role="alert">
            {saveStatus.message} Скачайте прогресс в настройках.
          </div>
        ) : null}
        {!hydrated ? (
          <p className="app-loading" role="status">
            Загружаем игру…
          </p>
        ) : game === null ? (
          <StartScreen />
        ) : (
          <GameScreens key={session} />
        )}
      </AppShell>
      <ToastHost />
      <ModalHost />
    </ErrorBoundary>
  );
}
