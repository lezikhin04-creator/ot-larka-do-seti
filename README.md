# От ларька до торговой сети

Начните с пустого ларька и 8 000 ₽, закупите первую партию и откройте сеть из трёх точек.
Игра работает в браузере. Сервер для хранения данных, аккаунт, ключи и платные сервисы не нужны.

![Ларёк в начале игры](./docs/screenshots/desktop/stall.png)

[Экран телефона](./docs/screenshots/mobile/stall.png) · [Флагман сети](./docs/screenshots/desktop/network.png) · [Все скриншоты](./docs/screenshots/)

## Быстрый старт

Нужен Node.js 22.12 или новее (рекомендуется 22 LTS, см. `.nvmrc`).

```bash
npm ci
npm run dev
```

Откройте `http://localhost:5173`. Сборка для продакшена: `npm run build && npm run preview`
(`http://localhost:4173`, база `./` — сборка работает и в подкаталоге GitHub Pages).

## Как проверить игру за несколько минут

1. Нажмите «Начать новую игру», затем «Поставка». Добавьте 10 бутылок воды по 20 ₽. На полке будет 10 штук, в кассе останется 7 800 ₽.
2. Попробуйте продать 11 бутылок. Игра покажет остаток и заблокирует чек. Продайте 2 бутылки по 35 ₽. Останется 8 бутылок и 7 870 ₽.
3. Заберите 100 ₽ владельцу. В кассе останется 7 770 ₽. В «Сверке» за первый день выручка составит 70 ₽, закупки 200 ₽, операционный результат −130 ₽. Вывод показан отдельно.
4. В «Автоматизации» создайте правило для хлеба с порогом 5 и целью 20. Проживите день. Утром магазин закупит 20 буханок за 500 ₽. В журнале правила есть ссылка на поставку.
5. В «Магазине» запустите «Симуляцию дней» на 14 дней. Из отчёта откройте журнал. Период уже выбран. Включите «Только автоматизация», найдите хлеб и раскройте запись, чтобы увидеть изменения кассы и остатка.
6. Откройте «Адаптацию», выберите хлеб и посмотрите график. Сброс возвращает коэффициенты к единице и очищает сигналы. Операции, запасы и деньги сохраняются.
7. На экране магазина проверьте условия развития. Накапливайте выручку и деньги в кассе, затем подтвердите расширение. У каждой точки свои товары, запасы, цены и спрос. Касса у сети общая.

В разделе «Товары» цену можно изменить нажатием на её значение. Поиск, фильтры и сортировка работают вместе. Журнал показывает по 25, 50 или 100 операций на странице. Итоги рассчитываются по всей выборке.

## Проверка в браузере

Перед первым запуском выполните `npx playwright install chromium firefox`. Команда `npm run test:e2e` собирает приложение и проверяет его в Chromium и Firefox при 1440×900, а также в мобильной эмуляции Chromium при 390×844. Дополнительно проверяются все вкладки при ширине от 320 до 1280 px.

В локальном прогоне M4 на Windows 539 тестов Vitest заняли 40 секунд, с измерением покрытия — 42 секунды. На собранном приложении 30 проверок Playwright заняли около полутора минут. Время зависит от компьютера.

[Отчёт M4 и матрица проверок R-01…R-20](./docs/QA.md) · [Словарь игровых терминов](./docs/DESIGN.md#словарь)

| Что проверяется | Где |
|---|---|
| Загрузка, ошибки хранилища, повреждённый JSON | [App.test.tsx](./src/__tests__/App.test.tsx), [smoke.spec.ts](./e2e/smoke.spec.ts) |
| Поставка, ограничения ввода, цены, правила, выбор магазина, клавиатура и уведомления | [Gameplay.test.tsx](./src/__tests__/Gameplay.test.tsx) |
| Путь до третьей точки, пропуск и срабатывание автозаказа, 14 и 30 дней симуляции, сверка, сброс спроса, перезагрузка и импорт | [acceptance.spec.ts](./e2e/acceptance.spec.ts) |
| Навигация с клавиатуры, фокус диалогов, ширина страниц, серьёзные и критические нарушения axe | [accessibility.spec.ts](./e2e/accessibility.spec.ts) |
| Проверка ширины при изменении размера окна, анимации и настройка уменьшенного движения | [layout.spec.ts](./e2e/layout.spec.ts), [motion.spec.ts](./e2e/motion.spec.ts) |
| Двойной клик, пустой магазин, вывод всей кассы, повторный сброс, запрет или переполнение хранилища | [edge.spec.ts](./e2e/edge.spec.ts) |
| 3 магазина, 6 правил, 90 дней, 10 573 операции, скорость поиска и сохранность данных | [volume.spec.ts](./e2e/volume.spec.ts) |

Чтобы обновить снимки [десктопа](./docs/screenshots/desktop/) и [телефона](./docs/screenshots/mobile/), запустите в PowerShell:

```powershell
$env:SCREENSHOTS = '1'
npm run test:e2e -- acceptance
Remove-Item Env:SCREENSHOTS
```

Для повторяемых снимков приёмочный тест меняет начальное значение генератора случайных чисел в своём сохранении на 942. В обычной игре число покупателей, состав чеков и денежные итоги после симуляции могут отличаться между партиями. Для быстрого прохождения тест меняет цену воды перед крупной ручной продажей. В ручном режиме количество выбирает игрок. В симуляции высокая цена снижает спрос.

## Сохранение партии

Игра автоматически записывает партию в хранилище браузера. Открывайте её по тому же адресу в том же профиле. Для переноса на другой компьютер или резервной копии выберите «Настройки» → «Экспортировать прогресс». При импорте проверьте день и кассу перед заменой партии. Если браузер запрещает запись или закончилось место, скачайте текущую партию до закрытия вкладки. При перезагрузке несохранённые действия будут потеряны.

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
| `npm run test:coverage` | покрытие всего приложения по строкам ≥ 75%, для `src/domain` ≥ 90% строк и ≥ 85% ветвей |
| `npm run test:e2e` | сборка и Playwright (Chromium, Firefox и мобильная эмуляция) |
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
  итоги в `dailyStats` → `day + 1`. С M2 хуки по умолчанию боевые: утром —
  `runAutomation` (алиас `runAutomationRules` в `day.ts`), вечером — `applyAdaptation`
  (алиас `adaptDemand`). Подробности — в разделе M2 ниже.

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

Допущения M1 сняты в M2: `playDay` утром исполняет правила автоматизации (через тот же
`purchase` → `applyOperation`), вечером обновляет коэффициенты адаптации, а массовый прогон
ограничен 30 днями и возвращает отчёт.

### M2. Бизнес-логика (T-09…T-18)

- **T-09. Развитие «Ларёк → Магазин»** (`expansion.ts`, `capabilities.ts`).
  `getUpgradeOptions(state)` возвращает три опции (`upgrade_shop`, `open_network`,
  `open_store`) с `eligible`, `completed`, условиями `conditions[]`
  (`label`, `current`, `target`, `met`, `unit`), `cost`, `unlocks[]` и `actionLabel`.
  Выполненный переход остаётся в списке с `completed: true` и `eligible: false`.
  `upgradeToShop(state)` повторно проверяет условия (защита от обхода UI), списывает
  8 000 ₽ операцией `EXPANSION`, переводит магазин №1 в формат `shop` и фиксирует
  `milestones.shopDay`. Условия: накопленная выручка ≥ 5 000 ₽ (Σ `SALE.amount`),
  касса ≥ 11 000 ₽. Ошибки: `UPGRADE_NOT_AVAILABLE`, `ALREADY_UPGRADED`.
- **T-10. Сеть и третья точка** (`expansion.ts`). `openNetwork(state)`: магазин №1
  становится флагманом `network` с именем «Центральный магазин», создаётся магазин №2
  «Магазин на углу» (`shop`, пустые полки, базовые цены, `demandFactor = 1.0`,
  `openedDay = day`), `activeStoreId` переключается на новую точку, `EXPANSION.storeId` —
  новый магазин. Условия: магазин №1 в формате `shop`, выручка ≥ 18 000 ₽, касса
  ≥ 25 000 ₽; цена 18 000 ₽. `openThirdStore(state)`: условия — сеть открыта, выручка
  ≥ 45 000 ₽, касса ≥ 25 000 ₽; цена 18 000 ₽; создаёт «Точку в спальном районе» (`shop`)
  и тоже делает её активной. Максимум 3 магазина. Ошибки: `NETWORK_NOT_AVAILABLE`,
  `NETWORK_ALREADY_OPEN`, `THIRD_STORE_NOT_AVAILABLE`, `STORE_LIMIT_REACHED`. Остатки, цены,
  правила и коэффициенты магазинов независимы; `setActiveStore` / `getActiveStore` —
  в том же модуле.
- **T-11. Возможности этапов и баланс** (`capabilities.ts`). `getBusinessStage`
  (`stall` / `shop` / `network`), `getRuleSlots` (1 / 3 / 6), `getTraffic`,
  `getAvailableProducts`, `getBulkMaxDays` (30), `getStageBenefits` (выгоды перехода) —
  единый источник для UI и тестов. Балансный тест (`capabilities.test.ts`) на 10 seed'ах
  проверяет достижимость этапов стратегией «докупать до 2-дневного запаса, продавать дни,
  брать доступные апгрейды»: магазин — не позже дня 10, сеть — не позже 25, третья точка —
  не позже 32. Фактические дни зафиксированы в тесте (худшие: 8 / 22 / 27); `config.ts`
  не менялся.
- **T-12. Автоматизация: правила и CRUD** (`automation.ts`). Правило
  `{ id, storeId, productId, enabled, threshold, targetStock, createdDay }`; `addRule`,
  `updateRule`, `toggleRule`, `removeRule` иммутабельны. Валидация: магазин и товар
  существуют, товар доступен формату, `0 ≤ threshold < targetStock ≤ 999`, целые числа,
  одна пара магазин×товар — одно правило, число правил ≤ слотов этапа (с учётом всех
  магазинов). Ошибки: `RULE_LIMIT_REACHED` (с текстом «Доступно N правил на этапе “…”»),
  `RULE_DUPLICATE`, `RULE_INVALID`, `RULE_NOT_FOUND`; при ошибке состояние не меняется.
  Удаление правила не удаляет его события и операции: они хранят `ruleId`, магазин и товар.
- **T-13. Исполнение правил утром** (`automation.ts`, `day.ts`). `runAutomation`
  вызывается утренним хуком `playDay` первым шагом. Включённые правила исполняются
  в порядке `createdDay`, затем по id. Если `stock ≤ threshold`, заказ равен
  `targetStock − stock`, стоимость — `qty × product.cost`. При достатке денег создаётся
  `PURCHASE` с `source: 'auto'` и `ruleId`, а также событие `executed` с `opId`,
  `stockBefore/stockAfter`, `cashBefore/cashAfter`, `qty`, `cost`. При нехватке — событие
  `skipped_insufficient_funds` с `shortfall = cost − cashBefore`, а деньги, остатки и журнал
  операций не меняются. За день правило срабатывает не более одного раза; выключенные
  правила не исполняются; журнал событий автоматизации не обрезается. В `DaySummary`
  пишется `automationEvents` — число событий магазина за день.
- **T-14. Адаптация спроса** (`adaptation.ts`). После продаж дня по каждому доступному
  товару магазина считается `baseInterest` (без `demandFactor` и шума),
  `ratio = sold / baseInterest` (при `baseInterest = 0` → 0).
  - **Сигналы:** фактические продажи дня против базового ожидания; при дефиците
    (`stockStart ≤ 0` или `lost > 0`) день цензурируется — коэффициент не меняется,
    но в журнал пишется событие с `censored: true` и `factorBefore === factorAfter`
    («пропущено: дефицит»).
  - **Параметры:** `initial = 1.0`, `alpha = 0.30`, `beta = 0.02`, `min = 0.5`,
    `max = 2.0` (`DEFAULT_ADAPTATION_CONFIG`; `config.adaptation` хранится в состоянии и
    проверяется `validateAdaptationConfig`: `min > 0`, `min < max`, `initial ∈ [min, max]`,
    `alpha ∈ (0, 1]`, `beta ∈ [0, 1)`).
  - **Правило:** для нецензурированного дня
    `f_new = clamp(f + α × (ratio − f) + β × (1 − f), min, max)`. При `ratio = f = 1`
    коэффициент не меняется, при `ratio > f` растёт, при `ratio < f` — падает.
  - **Ограничения:** коэффициент всегда в `[min, max]`; журнал `adaptationEvents` хранит
    только последние 500 событий (включая цензурированные); адаптация влияет только на
    будущие дни — прошлые операции, итоги и журналы не переписываются.
  - `resetAdaptation(state)` возвращает всем коэффициентам `initial`, очищает журнал
    сигналов и добавляет `{ day }` в `adaptationResets`; операции, касса, остатки, правила,
    события автоматизации и `dailyStats` остаются теми же объектами. Селекторы:
    `getAdaptationSummary`, `getAdaptationSeries`, `getLastSignal`. В `DaySummary` —
    `adaptationUpdates` (число нецензурированных событий) и `adaptationChanges`
    (изменившиеся коэффициенты, `|delta| > 1e-9`).
- **T-15. Массовый прогон N дней** (`bulk.ts`). `playDays(state, days)`: `days` — целое
  `1…30`, иначе `INVALID_DAYS` без изменения состояния. Каждый день — обычный `playDay`
  (автоматизация утром, продажи, адаптация вечером); состояние коммитится один раз и
  возвращается `{ state, report }`, где `BulkReport` содержит `fromDay`, `toDay`,
  `daysPlayed`, `operationsCreated` по типам, `revenue`, `purchases`, `expansion`,
  `withdrawals`, `operatingResult`, `cashStart`, `cashEnd`, `receipts`, `unitsSold`,
  `lostUnits`, `lostRevenue`, `automation { executed, skipped, skippedInsufficientFunds,
  purchasedAmount }`, `adaptation { updates, censored, topGrowth, topDecline }` и
  `emptyDays`. Результат глубоко равен `days` последовательным `playDay`.
- **T-16. Показатели и выборки** (`selectors.ts`). Чистые селекторы без кэша внутри домена:
  `getPeriodSummary`, `getOperations` (фильтры по типам, магазинам, дням, источнику,
  `ruleId`, поиск по id/названию товара/покупателю/магазину/«авто»/«вручную», сортировки,
  пагинация, итоги), `getDailySeries`, `getProductRows`, `getHeaderStats`, `getTodayStats`,
  `getTotalRevenue` (Σ `SALE.amount` за всё время). Вывод владельцу всегда считается по
  всему бизнесу и не обнуляет операционный результат магазина.
- **T-17. Сверка** (`reconciliation.ts`). `normalizePeriod` (целые дни ≥ 1,
  `fromDay ≤ toDay`, период не в будущем; иначе `INVALID_PERIOD`), `cashAt` и `stockAt`
  (пересчёт от текущего состояния назад по журналу), `checkCashChain` (непрерывность
  `cashBefore/cashAfter`, `seq`, итог), `getCashBridge` (денежный мост
  `cashStart + revenue − purchases − investments − withdrawals = calculatedEnd`,
  `discrepancy = actualEnd − calculatedEnd`), `getLedgerCrossCheck` (показатели против
  журнала), `getStockReconciliation` (по строкам доступных товаров: начало, приход, расход,
  расчётный и фактический остаток), `getReconciliation(state, period, storeId?)` →
  `{ overallOk, cashBridge, crossCheck, stock, owner }`. Денежный мост и `owner` всегда
  считаются по всему бизнесу; `crossCheck` и `stock` — по выбранному магазину.
  На состоянии после `playDays` с закупками, продажами, выводами и развитием все
  расхождения равны нулю; при порче кассы или остатка сверка показывает ненулевое
  расхождение и `overallOk: false`.

### Fuzz-тест инвариантов (T-18)

`src/domain/__tests__/invariants.fuzz.test.ts` (fast-check 5) запускает 100 прогонов по
80 случайных команд: `purchase` (0–3 строки, случайные товары и количества), `sell`,
`withdraw`, `addRule`, `toggleRule`, `playDay`, `playDays(1…7)`, `setPrice` (включая
невалидные значения), `resetAdaptation` и попытки `upgradeToShop` / `openNetwork` /
`openThirdStore`. После каждого шага проверяются инварианты раздела 3.3 плана:

1. **Состояние:** день и касса — целые, `cash ≥ 0`, `ownerWithdrawn ≥ 0`, корректный
   `rngState`; 1–3 магазина с уникальными id, активный магазин существует, `openedDay`
   в пределах прожитых дней; форматы, состав товаров и цены в допустимых границах
   (1…9 999 ₽); `demandFactor` в `[min, max]`.
2. **Развитие:** согласованность этапа, форматов, имён и вех (`shopDay`, `networkDay`,
   `thirdStoreDay`); правила в лимите слотов этапа, уникальные id и пары магазин×товар,
   значения в допустимых диапазонах.
3. **Журнал операций:** сквозные `seq` и id; неубывание дней; непрерывная цепочка
   `cashBefore → cashAfter` и итог, равный `state.cash`; для `PURCHASE`
   `amount = Σ qty·unitCost`, `cashDelta = −amount`, снимки остатков; для `SALE`
   `amount = Σ qty·unitPrice`, `cashDelta = +amount`, остаток не уходит ниже нуля; для
   `WITHDRAWAL` — `storeId: null`, `ownerDelta = amount`, `cashDelta = −amount`; для
   `EXPANSION` — сумма и `meta.kind` из конфига. Остатки магазинов и `ownerWithdrawn`
   равны пересчёту по журналу; счётчики `nextIds` согласованы с длинами коллекций.
4. **Автоматизация:** порядок и нумерация событий; `executed` взаимно однозначно
   соответствует `PURCHASE` с `source: 'auto'` (тот же `ruleId`, магазин, день, суммы и
   снимки, `opId`), `skipped_insufficient_funds` не меняет деньги и остатки,
   `shortfall = cost − cashBefore > 0`; одно правило — не более одного события в день.
5. **Адаптация:** журнал ≤ 500 событий; цепочка `factorBefore/factorAfter` от `initial`
   (после сброса — заново от `initial`, события старше последнего сброса не допускаются);
   цензурированные дни не меняют коэффициент; нецензурированные точно совпадают с
   формулой (допуск 1e-12); итоговый коэффициент магазина равен последнему событию пары.
6. **Итоги дней:** покрыты все завершённые дни 1…`day − 1`; `revenue`, `unitsSold` и
   `receipts` равны продажам симуляции из журнала; `automationEvents` и
   `adaptationUpdates`/`adaptationChanges` согласованы с событиями (если журнал не
   сбрасывался после этого дня и обрезка буфера не затронула его события).
7. **Команды и отказы:** отказ возвращает допустимый код и не меняет ни одного поля
   состояния («всё или ничего»); успешная команда меняет ровно то, что должна (остатки
   только целевого магазина, `ownerWithdrawn += amount` у вывода, цены только у целевой
   пары магазин×товар и т. д.); `playDay`/`playDays` не переписывают прошлые операции,
   итоги, события и правила, а отчёт массового прогона сходится с журналом и итогами.
8. **В конце прогона:** `getReconciliation` за 5 случайных валидных периодов (и для всего
   бизнеса, и для каждого магазина) — `overallOk === true`, `cashBridge.discrepancy === 0`,
   все строки сверки сходятся, `owner.total === ownerWithdrawn`; сохранение
   `stringifySave → parseSave` проходит схему и восстанавливает состояние без потерь.

Бюджет: 100 × 80 шагов укладываются примерно в 7–9 секунд (лимит теста — 60 с, бюджет
тикета — 30 с). В конце тест печатает сводку покрытия при `FC_STATS=1` (в запуске с
`--silent=false`).

Воспроизведение упавшего прогона:

```bash
# Упавший прогон печатает seed и path (например, { seed: -399383448, path: "0:0:…" }).
FC_SEED=-399383448 npm test -- invariants.fuzz
# При необходимости — точный path и подробный лог генерации:
FC_SEED=-399383448 FC_PATH="0:0:…" FC_VERBOSE=1 npm test -- invariants.fuzz
# Сводка покрытия (нужен --silent=false, иначе Vitest скрывает console.info):
FC_STATS=1 npm test -- invariants.fuzz --silent=false
```

В PowerShell переменные задаются через `$env:FC_SEED = "-399383448"` перед командой.
Сам fuzz-тест детерминирован по seed игры (`[1, 2^31−1]`), который генерирует fast-check;
seed и path из отчёта достаточно, чтобы повторить тот же пример. Корректность проверки
подтверждена ручными мутациями: списание на 1 ₽ больше в продаже ломает инвариант цепочки
кассы, а прибавка `+0.01` к формуле адаптации ловится fuzz-инвариантом с воспроизведением
по `FC_SEED`.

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
- Откройте «Настройки» для экспорта и импорта. Файл можно загрузить и до начала игры. Перед заменой сохранения игра показывает день, кассу и число операций из файла.
- «Начать новую игру» в настройках требует двух подтверждений. Сначала экспортируйте текущую партию, если хотите к ней вернуться.
- Автосохранение привязано к браузеру и адресу страницы. При смене порта, профиля или устройства перенесите прогресс через JSON. Без доступа к хранилищу или при исчерпании квоты новые данные останутся только в памяти до закрытия вкладки.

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
    day.ts         # playDay, хуки автоматизации и адаптации, итоги дня
    capabilities.ts # этап, слоты правил, трафик, выгоды переходов
    expansion.ts   # getUpgradeOptions, upgradeToShop, openNetwork, openThirdStore
    automation.ts  # правила автозакупок, runAutomation, события срабатываний
    adaptation.ts  # коэффициенты спроса, сигналы, буфер 500, resetAdaptation
    bulk.ts        # playDays(1…30) и BulkReport
    selectors.ts   # сводки, выборки операций, серии, строки товаров
    reconciliation.ts # период, cashAt/stockAt, денежный мост, сверка остатков
    save.ts        # Zod-схема сохранения и миграции
    __tests__/     # юнит-тесты по модулям, сценарии M1/M2, fuzz инвариантов
  game/            # адаптер localStorage и Zustand-стор с автосохранением
    uiStore.ts     # вкладки, диалоги, уведомления и переходы к операциям
  ui/
    components/    # SVG-витрина, кнопки, диалоги, показатели и поля ввода
    screens/       # магазин, товары, операции, автоматизация, адаптация, сверка
    modals/        # игровые действия, отчёты, справка и настройки
    lib/           # форматирование, подписи и составление отчётов
    styles/        # палитра, сетка, экраны и адаптивные таблицы
  test/            # setup для Vitest
  App.tsx, main.tsx, index.css
e2e/               # Playwright и axe-core
docs/              # PLAN.md, TICKETS.md, tickets.csv, DESIGN.md
.github/workflows/ # ci.yml: quality gate и деплой на GitHub Pages
```

## Документация

- [docs/PLAN.md](./docs/PLAN.md) — анализ требований, правила, экономика, архитектура и матрица трассировки.
- [docs/TICKETS.md](./docs/TICKETS.md) — 40 тикетов с критериями приёмки.
- [docs/tickets.csv](./docs/tickets.csv) — машиночитаемый список тикетов.
- [docs/DESIGN.md](./docs/DESIGN.md) — дизайн-система, поведение экранов и словарь.

## CI и деплой

Workflow `.github/workflows/ci.yml`:

- `ci` — на каждый push и pull request: `npm ci` → `npm run check` → `npm run test:coverage`,
  затем Chromium, Firefox, Playwright, отчёты тестов и сборка `dist/`.
- `deploy` — только для push в `main` после зелёного `ci`: публикация `dist/` на GitHub Pages.

Чтобы деплой заработал, в настройках репозитория включите **Settings → Pages → Source:
GitHub Actions**. Секреты и переменные окружения не требуются. Локальный аналог проверки:
`npm ci && npm run check && npm run test:coverage && npx playwright install chromium firefox && npx playwright test`.
