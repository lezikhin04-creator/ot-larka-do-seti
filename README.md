# От ларька до торговой сети

Игра про магазин, учёт, автоматизацию и развитие бизнеса: от одного ларька до торговой сети.
Тестовое задание. Локальное SPA без сервера, платных сервисов и ключей.

> **Статус: завершены M0 «Каркас» (T-01…T-03) и M1 «Игровое ядро» (T-04…T-08).**
> Это рабочая версия README: полная документация для сдачи будет собрана в T-35.
> Игровой движок готов и покрыт тестами; автоматизация и адаптация подключатся в M2,
> игровой интерфейс — в M3. Сейчас на странице — статусная заглушка.

## Быстрый старт

Нужен Node.js 22.12 или новее (рекомендуется 22 LTS, см. `.nvmrc`).

```bash
npm ci
npm run dev
```

Откройте `http://localhost:5173`. Сборка для продакшена: `npm run build && npm run preview`
(`http://localhost:4173`, база `./` — сборка работает и в подкаталоге GitHub Pages).

## Скрипты

| Скрипт | Что делает |
|---|---|
| `npm run dev` | Vite dev-сервер |
| `npm run build` | проверка типов и продакшен-сборка в `dist/` |
| `npm run preview` | локальный предпросмотр собранного `dist/` |
| `npm run lint` | ESLint (flat config, typescript-eslint, react-hooks) |
| `npm run format:check` / `npm run format` | проверка / автоисправление форматирования Prettier |
| `npm run typecheck` | `tsc --noEmit` для приложения и конфигов |
| `npm run test` / `npm run test:watch` | юнит- и компонентные тесты (Vitest + jsdom + Testing Library) |
| `npm run test:coverage` | тесты с покрытием и порогами для `src/domain` и `src/game` |
| `npm run test:e2e` | сборка и Playwright (chromium, 1440×900 и мобильный 390×844) |
| `npm run check` | `format:check` → `lint` → `typecheck` → `test` → `build` — единый quality gate |

## Что уже работает

- **T-01. Каркас.** Vite 8 + React 19 + TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`),
  алиас `@/*` → `src/*`, ESLint + Prettier, Vitest + Testing Library, Playwright-конфиг
  (десктоп 1440×900 и мобильный 390×844), GitHub Actions: `ci` и `deploy` на GitHub Pages.
- **T-02. Доменные типы, конфиг и RNG.** Все правила и числа игры — в `src/domain/config.ts`
  (9 товаров, этапы и цены развития, трафик, дни недели, параметры адаптации, лимиты);
  типы — в `src/domain/types.ts`; детерминированный mulberry32 с сериализуемым состоянием,
  `stochasticRound`, детерминированные id — в `src/domain/rng.ts` и `src/domain/ids.ts`.
- **T-03. Персистентность.** Zod-схема сохранения (`app`, `version`, `savedAt`, `state`),
  хук миграций по версии, адаптер `localStorage`, автосохранение через подписку Zustand,
  статус «сохранено / ошибка», экспорт и импорт JSON, запуск новой игры и сброс с очисткой слота.

### M1. Игровое ядро (T-04…T-08)

Все доменные функции — чистые (без обращений к DOM, `Date.now()` и `Math.random()`),
возвращают `Result<T>` с типизированной ошибкой `{ code, message, details? }` и не мутируют
входное состояние. Русские тексты ошибок готовы для показа игроку.

- **T-04. Каталог, стартовое состояние, цены** (`products.ts`, `newGame.ts`, `prices.ts`,
  `operations.ts`). `createNewGame(seed?, now?)`: касса 8 000 ₽, день 1, «Ларёк у дома»
  (`stall`), пустые полки, базовые цены, `demandFactor = 1.0`. Доступность товаров:
  `stall` — 4 товара 1-го уровня, `shop` — 7 (добавляются Молоко, Кофе, Батарейки),
  `network` — все 9 (добавляются Мороженое и Энергетик). `setPrice` принимает целое
  1…9 999 ₽ для доступного магазину товара; неизменённая цена возвращает тот же объект
  состояния. `getStockStatus`: `out` при остатке ≤ 0, `low` при остатке меньше
  `baseDemand × demandFactor`, иначе `ok`. `applyOperation` — единая точка проведения
  операции: проверяет инварианты (цепочка кассы, снимки остатков, арифметика позиций)
  и при нарушении бросает `Error` (это баг, а не бизнес-ошибка).
- **T-05. Поставка** (`purchases.ts`, `order.ts`). `previewPurchase` показывает строки,
  итог, `canAfford`, `shortfall` и `affordableQty`: касса распределяется последовательно
  по строкам, поэтому стоимость урезанного заказа не превышает кассу. `purchase` работает
  по принципу «всё или ничего»: при нехватке денег — `INSUFFICIENT_FUNDS` с полями
  `required`, `available`, `shortfall` и сообщением «Не хватает 320 ₽: заказ стоит
  1 600 ₽, в кассе 1 280 ₽. Уменьшите количество или выберите товар дешевле.»
  Остальные ошибки: `EMPTY_ORDER`, `PRODUCT_UNAVAILABLE` (с пояснением, на каком этапе
  откроется товар), `DUPLICATE_ITEM`, `INVALID_QTY`, `STORE_NOT_FOUND`, `INVALID_INPUT`
  (автозакупка без `ruleId`). Успех — операция `PURCHASE` с `supplier: 'Поставщик'`.
- **T-06. Ручная продажа** (`sales.ts`, `customers.ts`). `sell`: цена берётся из магазина
  на момент продажи и фиксируется в строке чека; при нехватке хотя бы одной позиции чек
  отклоняется целиком (`INSUFFICIENT_STOCK`, сообщение перечисляет все дефициты:
  «Вода 0,5 л — в наличии 3 шт, запрошено 5 шт»; код `SALE_STOCKOUT` из тикета — это
  тот же отказ, в журнал он не пишется). Остальные ошибки: `EMPTY_SALE`,
  `INVALID_QTY`, `DUPLICATE_ITEM`, `PRODUCT_UNAVAILABLE`, `INVALID_CUSTOMER`,
  `STORE_NOT_FOUND`. Если покупатель не передан, он генерируется детерминированно
  (`makeCustomer`, 20 имён и эмодзи-аватаров) через RNG состояния; неудачная продажа
  RNG не тратит. Отказ в журнал операций не пишется.
- **T-07. Вывод владельцу** (`withdrawals.ts`). `withdraw(state, amount)`: целое
  `1 ≤ amount ≤ cash`, иначе `INVALID_AMOUNT` или `INSUFFICIENT_CASH`. Успех — операция
  `WITHDRAWAL` (`storeId: null`, `ownerDelta = amount`, `cashDelta = −amount`) и рост
  `ownerWithdrawn`. Вывод — распределение прибыли, а не расход: он не входит в закупки
  и не меняет операционный результат. `getMaxWithdrawable(state) = state.cash`.
- **T-08. Симуляция дня** (`demand.ts`, `receipts.ts`, `day.ts`). `playDay(state, hooks?)`:
  утренний хук автоматизации → спрос и продажи по каждому магазину → хук адаптации →
  итоги в `dailyStats` → `day + 1`. В M1 оба хука по умолчанию — no-op; их интерфейсы
  (`runAutomation`, `applyAdaptation`) уже готовы для M2.

Формулы спроса (все параметры — в `src/domain/config.ts`):

```text
priceFactor  = clamp((price / basePrice)^(−elasticity), 0.5, 1.6)
baseInterest = baseDemand × traffic(format) × priceFactor × dowFactor(day)
traffic: stall 1.0 · shop 1.8 · network 2.2
dowFactor: Пн–Чт 0.9 · Пт 1.1 · Сб–Вс 1.3 (day 1 — понедельник)
noise        = 0.75 + 0.25 × (rng() + rng())        ∈ [0.75, 1.25], среднее 1.0
interest     = stochasticRound(baseInterest × demandFactor × noise)
sold         = min(interest, stock)   lost = max(0, interest − stock)
```

Проданные единицы попадают в общий пул, перемешиваются и разбиваются на корзины
по 1–3 единицы; каждая корзина получает покупателя и проводится через `sell`
(`source: 'simulation'`). Поэтому число чеков = числу покупателей с покупкой, а
`Σ SALE.amount = DaySummary.revenue`, `Σ lost × price = lostRevenue`.
RNG (mulberry32) хранится в `state.rngState` и обновляется после каждого шага, поэтому
одинаковое состояние и seed дают одинаковый день, а разные seed — разные чеки и остатки.

Допущения M1: цены и `demandFactor` меняются только явными действиями (адаптация — в M2);
`playDay` не вызывает `applyOperation` для автоматизации, так как её хук по умолчанию
ничего не делает; лимит массового прогона и отчёты появятся в M2.

## Сохранение прогресса

- Ключ в `localStorage`: `ot-larka-do-seti.save.v1`.
- Формат: `{ app: 'ot-larka-do-seti', version: 1, savedAt: ISO, state: GameState }`.
- Автосохранение срабатывает после каждого изменения ссылки на `game` (то есть после доменного
  действия), а не на каждый рендер. При переполнении или недоступности хранилища игра остаётся
  в памяти, а интерфейс показывает понятную ошибку.
- Повреждённая запись (не JSON, неверная схема, чужая версия) не роняет приложение: она
  копируется в `ot-larka-do-seti.save.corrupt.<timestamp>`, основной ключ очищается,
  игра стартует заново и показывает уведомление.
- Экспорт: pretty-JSON, имя файла `larek-save-YYYY-MM-DD.json` (хелпер `makeExportFilename`).
  Импорт валидируется той же схемой; при ошибке текущее состояние не меняется.
- «Новая игра» и загрузка готового `GameState` доступны в API стора (`resetGame`, `startNewGame`);
  кнопки в интерфейсе появятся в T-28 вместе с экраном настроек.
- Сброс вручную: очистить ключ `ot-larka-do-seti.save.v1` в DevTools → Application → Local Storage
  или вызвать «Новую игру» после T-28. Резервные копии повреждённых записей не удаляются
  автоматически.

## Структура репозитория

```text
src/
  domain/          # чистые типы, конфиг, RNG, id, схема сохранения
    config.ts      # каталог, лимиты, цены этапов, коэффициенты спроса
    types.ts       # доменные типы
    rng.ts, ids.ts # mulberry32, stochasticRound, детерминированные id
    result.ts      # Result<T>: ok() / fail()
    money.ts       # formatRub для домена и UI
    products.ts    # доступность товаров, маржа, статус остатка
    newGame.ts     # createNewGame, createBasePrices
    operations.ts  # getStore, applyOperation, проверка инвариантов
    prices.ts      # setPrice
    order.ts       # общая валидация строк заказа и чека
    customers.ts   # makeCustomer: имена и эмодзи-аватары
    purchases.ts   # previewPurchase, purchase
    sales.ts       # sell
    withdrawals.ts # withdraw, getMaxWithdrawable
    demand.ts      # priceFactor, baseInterest, шум, sampleInterest
    receipts.ts    # buildReceipts: пул единиц → корзины 1–3 → покупатели
    day.ts         # playDay, хуки автоматизации и адаптации
    save.ts        # Zod-схема сохранения и миграции
    __tests__/     # юнит-тесты по модулям + сквозной сценарий M1
  game/            # адаптер localStorage и Zustand-стор с автосохранением
  ui/lib/          # форматирование денег и дат для интерфейса
  test/            # setup для Vitest
  App.tsx, main.tsx, index.css
e2e/               # Playwright-сценарии (smoke; сценарии игры — в T-32)
docs/              # PLAN.md, TICKETS.md, tickets.csv, DESIGN.md
.github/workflows/ # ci.yml: quality gate и деплой на GitHub Pages
```

## Документация

- [docs/PLAN.md](./docs/PLAN.md) — анализ требований, правила, экономика, архитектура и матрица трассировки.
- [docs/TICKETS.md](./docs/TICKETS.md) — 40 тикетов с критериями приёмки.
- [docs/tickets.csv](./docs/tickets.csv) — машиночитаемый список тикетов.
- [docs/DESIGN.md](./docs/DESIGN.md) — дизайн-система (заготовка, наполняется в T-19).

## CI и деплой

Workflow `.github/workflows/ci.yml`:

- `ci` — на каждый push и pull request: `npm ci` → `npm run check` → `npm run test:coverage`,
  затем артефакт `dist/`.
- `deploy` — только для push в `main` после зелёного `ci`: публикация `dist/` на GitHub Pages.

Чтобы деплой заработал, в настройках репозитория включите **Settings → Pages → Source:
GitHub Actions**. Секреты и переменные окружения не требуются. Локальный аналог проверки:
`npm ci && npm run check && npm run test:coverage`.
