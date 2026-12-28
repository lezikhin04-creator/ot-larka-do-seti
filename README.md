# От ларька до торговой сети

Игра про магазин, учёт, автоматизацию и развитие бизнеса: от одного ларька до торговой сети.
Тестовое задание. Локальное SPA без сервера, платных сервисов и ключей.

> **Статус: M0 «Каркас» (T-01, T-02, T-03) завершён.**
> Это рабочая заглушка README: полная документация для сдачи будет собрана в T-35.
> Сейчас в приложении нет игрового цикла — он появится в M1–M2, интерфейс — в M3.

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

## Что уже работает (M0)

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
  domain/          # чистые типы, конфиг, RNG, id, схема сохранения и их тесты
  game/            # адаптер localStorage и Zustand-стор с автосохранением
  ui/lib/          # форматирование денег и дат для интерфейса
  test/            # setup для Vitest
  App.tsx, main.tsx, index.css
e2e/               # Playwright-сценарии (появятся в T-32)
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
