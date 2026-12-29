# M0 · Каркас и сохранения

## Пользователь

Приступай к первуому этапу M0

## OpenCode · фрагмент ответа

> **Коммит:** `425d4c0` — `M0: каркас проекта, домен и персистентность (T-01—T-03)`
>
> ### Что сделано
>
> - **T-01 — каркас и CI**
>   - Vite 8 + React 19 + TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`), алиас `@/*`.
>   - ESLint flat config + Prettier, Vitest + jsdom + Testing Library, Playwright (1440×900 и 390×844).
>   - Локальные шрифты Manrope и Unbounded через `@fontsource-variable`.
>   - GitHub Actions: job `ci` и job `deploy` на GitHub Pages.
>   - Заглушки `README.md` и `docs/DESIGN.md`.
>
> - **T-02 — домен, конфиг, RNG**
>   - `types.ts`: все типы игры, включая `BulkReport`, `AdaptationChange`, `OperationItem`.
>   - `config.ts`: товары, этапы, трафик, дни недели, лимиты, параметры адаптации, валидаторы `validateAutomationRange` и `validateAdaptationConfig`.
>   - `rng.ts`: mulberry32 с сериализуемым состоянием, `nextInt`, `nextFloat`, `pick`, `shuffle`, `stochasticRound`.
>   - `ids.ts`: `generateId(prefix, counter)` и обратный `parseIdCounter`.
>   - `ui/lib/format.ts`: `formatRub`, `formatSignedRub`, `formatDateTime`.
>
> - **T-03 — сохранение и загрузка**
>   - `save.ts`: Zod-схема `PersistedSave`, `serializeSave`, `parseSave` с хуком миграций, `createEmptySlot`, проверка инвариантов операций, правил, событий автоматизации и адаптации, перекрёстных ссылок.
>   - `storage.ts`: адаптер `localStorage` (`load/save/clear`), ключ `ot-larka-do-seti.save.v1`, резервная копия повреждённой записи в `ot-larka-do-seti.save.corrupt.<ts>`, экспорт/импорт, `makeExportFilename`.
>   - `store.ts`: Zustand-стор с автосохранением по изменению ссылки на состояние, статусами «сохранено / ошибка / хранилище недоступно», импортом без изменения состояния при ошибке, сбросом и запуском новой игры.
>   - UI-кнопки экспорта, импорта и «Новая игра» сознательно отложены до T-28 (экран настроек) — API стора для них готов.
>
> ### Проверки
>
> | Проверка | Результат |
> |---|---|
> | `npm ci && npm run check` | зелёный |
> | Юнит- и компонентные тесты | **144 / 144** |
> | Покрытие | **98,87 % строк**, 96,2 % ветвей, 100 % функций |
> | Playwright | **4 / 4**, десктоп 1440 и мобильный 390 |
> | Визуальная проверка | пустое состояние, сохранённая игра, повреждённое сохранение; горизонтального скролла нет |

[К указателю](./INDEX.md)
