import { INITIAL_CASH, MAX_STORES, PRODUCTS, RULE_SLOTS_BY_STAGE, UPGRADES } from '@/domain/config';
import { gameStore } from '@/game/store';
import { formatDateTime, formatRub } from '@/ui/lib/format';

const FACTS = [
  { label: 'Товаров в каталоге', value: String(PRODUCTS.length) },
  { label: 'Стартовая касса', value: formatRub(INITIAL_CASH) },
  { label: 'Магазинов в сети', value: `до ${MAX_STORES}` },
  {
    label: 'Слоты правил',
    value: `${RULE_SLOTS_BY_STAGE.stall} → ${RULE_SLOTS_BY_STAGE.shop} → ${RULE_SLOTS_BY_STAGE.network}`,
  },
];

const FOUNDATION_ITEMS = [
  {
    title: 'Каталог и спрос',
    text: '9 товаров трёх уровней, трафик формата, дни недели, ценовая эластичность и статусы остатков.',
  },
  {
    title: 'Деньги и журнал',
    text: 'Поставка «всё или ничего», продажа без оверселла, вывод владельцу и симуляция дня. Каждая операция хранит снимки «до → после».',
  },
  {
    title: 'Развитие, автоматизация, адаптация',
    text: 'Ларёк → магазин → сеть → третья точка, правила автозакупок, адаптация спроса, массовый прогон до 30 дней и сверка итогов.',
  },
];

const ROADMAP = [
  `Магазин: выручка от ${formatRub(UPGRADES.upgrade_shop.requiredRevenue)} и касса от ${formatRub(UPGRADES.upgrade_shop.requiredCash)}`,
  `Сеть: выручка от ${formatRub(UPGRADES.open_network.requiredRevenue)} и касса от ${formatRub(UPGRADES.open_network.requiredCash)}`,
  `Третья точка: выручка от ${formatRub(UPGRADES.open_store.requiredRevenue)} и касса от ${formatRub(UPGRADES.open_store.requiredCash)}`,
];

export function App() {
  const hydrated = gameStore((state) => state.hydrated);
  const game = gameStore((state) => state.game);
  const saveStatus = gameStore((state) => state.saveStatus);
  const bootNotice = gameStore((state) => state.bootNotice);
  const dismissBootNotice = gameStore((state) => state.dismissBootNotice);

  const saveLabel =
    saveStatus.state === 'saved' && saveStatus.savedAt
      ? `Сохранение найдено · ${formatDateTime(saveStatus.savedAt)}`
      : saveStatus.state === 'unavailable'
        ? 'Хранилище недоступно'
        : 'Сохранений пока нет';

  return (
    <div className="page">
      <header className="hero">
        <div className="hero__mark" aria-hidden="true">
          🏪
        </div>
        <div className="hero__text">
          <p className="hero__eyebrow">Тестовое задание · этап M2</p>
          <h1 className="hero__title">От ларька до сети</h1>
          <p className="hero__lead">
            Игра про магазин, учёт и автоматизацию. Бизнес-логика готова: развитие от ларька до
            сети, автозакупки, адаптация спроса, массовый прогон дней, сверка и fuzz-инварианты.
          </p>
        </div>
        <span className="badge">M2 · Бизнес-логика готова</span>
      </header>

      {bootNotice ? (
        <div className="notice" role="alert">
          <span>{bootNotice}</span>
          <button type="button" className="notice__close" onClick={dismissBootNotice}>
            Понятно
          </button>
        </div>
      ) : null}

      <section className="facts" aria-label="Ключевые параметры игры">
        {FACTS.map((fact) => (
          <div className="fact" key={fact.label}>
            <span className="fact__label">{fact.label}</span>
            <strong className="fact__value">{fact.value}</strong>
          </div>
        ))}
      </section>

      <main className="grid">
        <section className="card" aria-labelledby="foundation-title">
          <h2 id="foundation-title">Что уже работает</h2>
          <ul className="checklist">
            {FOUNDATION_ITEMS.map((item) => (
              <li key={item.title}>
                <strong>{item.title}.</strong> {item.text}
              </li>
            ))}
          </ul>
        </section>

        <section className="card" aria-labelledby="roadmap-title">
          <h2 id="roadmap-title">Путь бизнеса</h2>
          <ol className="roadmap">
            {ROADMAP.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="card__muted">
            Условия, цены и выгоды зашиты в конфиг и уже работают в движке. Интерфейс управления
            магазином появится на этапе M3.
          </p>
        </section>

        <section className="card card--wide" aria-labelledby="storage-title">
          <div className="card__row">
            <div>
              <h2 id="storage-title">Сохранение</h2>
              <p className="card__muted">
                Ключ <code>ot-larka-do-seti.save.v1</code>. После каждого действия состояние
                автоматически пишется в localStorage, а при загрузке и импорте проверяется схемой;
                повреждённая запись уходит в резервную копию, и игра стартует заново с понятным
                сообщением.
              </p>
            </div>
            <span
              className={`status status--${saveStatus.state}`}
              data-testid="save-status"
              aria-live="polite"
            >
              {hydrated ? saveLabel : 'Загрузка…'}
            </span>
          </div>
          {saveStatus.state === 'error' && saveStatus.message ? (
            <p className="error" role="alert">
              {saveStatus.message}
            </p>
          ) : null}
          {game ? (
            <p className="card__muted">
              В сохранении: день {game.day}, касса {formatRub(game.cash)}, операций{' '}
              {game.operations.length}.
            </p>
          ) : null}
        </section>
      </main>

      <footer className="footer">
        <span>
          M2: T-09…T-18 развитие · автоматизация · адаптация · массовый прогон · сверка · fuzz
        </span>
        <span>Без сервера, платных сервисов и ключей</span>
      </footer>
    </div>
  );
}
