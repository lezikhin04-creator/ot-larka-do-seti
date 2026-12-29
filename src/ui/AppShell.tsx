import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { getHeaderStats } from '@/domain/selectors';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { cx } from '@/ui/lib/cx';
import { formatGameDay, formatRub } from '@/ui/lib/format';
import { MAIN_TABS, tabMeta } from '@/ui/lib/navigation';

export interface AppShellProps {
  children: ReactNode;
}

/**
 * Оболочка приложения: шапка с логотипом, KPI (касса, у владельца), чипы дня
 * и этапа, кнопки справки и настроек и навигация по шести разделам.
 * Активная вкладка хранится в UI-сторе и переживает переключение экранов.
 */
export function AppShell({ children }: AppShellProps) {
  const game = gameStore((state) => state.game);
  const activeTab = useUiStore((state) => state.activeTab);
  const setActiveTab = useUiStore((state) => state.setActiveTab);
  const openModal = useUiStore((state) => state.openModal);
  const highlightedRuleId = useUiStore((state) => state.highlightedRuleId);

  const nav = useRef<HTMLDivElement>(null);
  const saveStatus = gameStore((state) => state.saveStatus);
  const hasGame = !!game;
  useLayoutEffect(() => {
    const bar = nav.current;
    const current = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !current) return;
    const showActiveTab = () => {
      const dx = current.getBoundingClientRect().left - bar.getBoundingClientRect().left;
      if (dx < 0 || dx + current.offsetWidth > bar.clientWidth)
        bar.scrollLeft += dx + (current.offsetWidth - bar.clientWidth) / 2;
    };
    showActiveTab();
    window.addEventListener('resize', showActiveTab);
    return () => window.removeEventListener('resize', showActiveTab);
  }, [activeTab, hasGame]);
  const stats = game ? getHeaderStats(game) : null;
  const activeMeta = tabMeta(activeTab);

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-header__inner">
          <div className="brand">
            <span className="brand__mark" aria-hidden="true">
              🏪
            </span>
            <div className="brand__text">
              <p className="brand__eyebrow">Симулятор магазина</p>
              <h1 className="brand__title">От ларька до сети</h1>
            </div>
          </div>

          {stats ? (
            <div className="app-status">
              <dl className="app-kpis" aria-label="Показатели бизнеса">
                <div className="app-kpi app-kpi--cash">
                  <dt>Касса</dt>
                  <dd key={stats.cash} data-testid="header-cash">
                    {formatRub(stats.cash)}
                  </dd>
                </div>
                <div className="app-kpi app-kpi--owner">
                  <dt>У владельца</dt>
                  <dd key={stats.ownerWithdrawn} data-testid="header-owner">
                    {formatRub(stats.ownerWithdrawn)}
                  </dd>
                </div>
              </dl>
              <div className="app-chips" aria-label="День и этап">
                <span className="chip chip--day" data-testid="day-chip">
                  {formatGameDay(stats.day)}
                </span>
                <span className="chip chip--stage" data-testid="stage-chip">
                  Этап: {stats.stageLabel}
                </span>
                <span className="chip chip--stores" data-testid="stores-chip">
                  Точек: {stats.storesCount} из {stats.maxStores}
                </span>
              </div>
            </div>
          ) : null}
          <div className="app-actions">
            <button
              type="button"
              className="app-action"
              onClick={() => openModal({ type: 'help' })}
              aria-label="Справка «Как играть»"
              title="Справка: как играть и как всё устроено"
            >
              <span className="app-action__icon" aria-hidden="true">
                ❓
              </span>
              <span className="app-action__label">Справка</span>
            </button>
            <button
              type="button"
              className="app-action"
              onClick={() => openModal({ type: 'settings' })}
              aria-label="Открыть настройки и сохранение"
              title="Настройки и сохранение"
            >
              <span className="app-action__icon" aria-hidden="true">
                ⚙️
              </span>
              <span className="app-action__label">Настройки</span>
            </button>
          </div>
        </div>

        {game ? (
          <nav className="main-nav" aria-label="Разделы игры">
            <div className="main-nav__inner" ref={nav}>
              {MAIN_TABS.map((tab) => {
                const active = tab.id === activeTab;
                const attention = tab.id === 'automation' && highlightedRuleId !== null;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={cx('main-nav__btn', active && 'main-nav__btn--active')}
                    aria-current={active ? 'page' : undefined}
                    title={tab.hint}
                    data-testid={`nav-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <span className="main-nav__icon" aria-hidden="true">
                      {tab.icon}
                    </span>
                    <span className="main-nav__label">{tab.label}</span>
                    {attention && !active ? (
                      <span className="main-nav__dot" aria-label="Есть выбранное правило" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </nav>
        ) : null}
      </header>

      <main
        id="main"
        className="app-main"
        tabIndex={-1}
        data-testid="app-main"
        data-tab={game ? activeTab : 'start'}
        aria-label={game ? `Раздел «${activeMeta.label}»` : 'Начало игры'}
      >
        {children}
      </main>

      <footer className="app-footer">
        <span>«От ларька до сети» — локальная игра в браузере без сервера и внешних сервисов.</span>
        <span data-testid="save-status" role="status">
          {saveStatus.state === 'saved'
            ? 'Сохранено в браузере'
            : saveStatus.state === 'error'
              ? 'Ошибка сохранения'
              : saveStatus.state === 'unavailable'
                ? 'Хранилище недоступно'
                : 'Сохранений пока нет'}
        </span>
      </footer>
    </div>
  );
}
