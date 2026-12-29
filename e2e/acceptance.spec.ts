import { SAVE_STORAGE_KEY } from '../src/domain/config';
import type { GameState } from '../src/domain/types';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const stateOf = (page: Page): Promise<GameState> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).state, SAVE_STORAGE_KEY);

test('Торговля, дефицит, автоматизация, сверка и сеть', async ({ page }, info) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(6500);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const id = (s: string) => page.getByTestId(s);
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const modal = page.getByRole('dialog');
  const confirm = (name: RegExp) => modal.getByRole('button', { name }).click();
  const tab = (key: string) => id('nav-' + key).click();
  const escape = () => page.keyboard.press('Escape');
  const check = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    const extra = await page.evaluate(() =>
      Math.max(
        0,
        ...[
          document.documentElement,
          ...Array.from(document.querySelectorAll('.dialog__body')),
        ].map((el) => el.scrollWidth - el.clientWidth),
      ),
    );
    expect.soft(extra, name).toBeLessThanOrEqual(1);
    if (process.env.SCREENSHOTS && info.project.name.endsWith('chromium')) {
      const folder = info.project.name.split('-')[0];
      await page.screenshot({
        path: 'docs/screenshots/' + folder + '/' + name + '.png',
        scale: 'css',
        animations: 'disabled',
        style: '.toasts {display:none!important}',
      });
    }
  };
  const buy = async (qty: string) => {
    await button('Поставка').click();
    await page.locator('#purchase-add-product').selectOption('water');
    await modal.getByRole('spinbutton').fill(qty);
  };
  const sell = async (qty: string) => {
    await button('Продать').click();
    await page.locator('#sale-product').selectOption('water');
    await modal.getByRole('spinbutton').fill(qty);
  };
  const upgrade = async (name: RegExp) => {
    await button(name).click();
    await confirm(name);
    await expect(id('upgrade-celebration')).toBeVisible();
    if (name.test('Открыть сеть')) await check('celebration');
    await escape();
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  await button('Начать новую игру').waitFor();
  await check('welcome');
  await button('Начать новую игру').click();
  await button('Понятно').click();
  await expect(id('header-cash')).toHaveText('8 000 ₽');
  // Повторяемая партия для проверки итогов и снимков. Меняется только seed тестового сохранения.
  await page.evaluate((key) => {
    const fresh = JSON.parse(localStorage.getItem(key)!);
    fresh.state.rngState = 942;
    localStorage.setItem(key, JSON.stringify(fresh));
  }, SAVE_STORAGE_KEY);
  await page.reload();
  await expect(id('store-scene')).toBeVisible();
  await check('stall');
  await buy('500');
  await expect(id('purchase-indicator')).toContainText('Не хватает 2 000 ₽');
  await expect(button(/^Оформить за/)).toBeDisabled();
  await check('purchase');
  await button('Уменьшить до доступного').click();
  await expect(modal.getByRole('spinbutton')).toHaveValue('400');
  await confirm(/^Оформить за/);
  await expect(id('shelf-water')).toContainText('400 шт');
  await expect(id('header-cash')).toHaveText('0 ₽');
  expect((await stateOf(page)).operations[0]).toMatchObject({ type: 'PURCHASE', cashDelta: -8000 });
  await check('stocked');
  await sell('401');
  await expect(id('sale-deficit')).toContainText('400');
  await expect(button(/^Продать за/)).toBeDisabled();
  expect((await stateOf(page)).operations).toHaveLength(1);
  await modal.getByRole('spinbutton').fill('2');
  await check('sale');
  await confirm(/^Продать за/);
  await expect(id('header-cash')).toHaveText('70 ₽');
  await expect(id('shelf-water')).toContainText('398 шт');
  await button('Забрать деньги').click();
  await page.locator('#withdraw-amount').fill('60');
  await confirm(/^Вывести/);
  await expect(id('header-owner')).toHaveText('60 ₽');
  await expect(id('header-cash')).toHaveText('10 ₽');
  expect((await stateOf(page)).operations.at(-1)).toMatchObject({
    type: 'WITHDRAWAL',
    cashDelta: -60,
  });

  await tab('automation');
  await button('Новое правило').click();
  await page.locator('#rule-product').selectOption('bread');
  await confirm(/Добавить правило/);
  await tab('store');
  await button('Прожить день').click();
  await expect(id('day-report')).toBeVisible();
  await check('day');
  await escape();
  await tab('automation');
  await expect(id('automation-log-table')).toContainText('Пропущено');
  await tab('store');
  await sell('300');
  await confirm(/^Продать за/);
  await button('Прожить день').click();
  await escape();
  await tab('automation');
  await expect(id('automation-log-table')).toContainText('Сработало');
  await page.locator('#auto-rules-title').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await check('automation');
  await button(/^Открыть операцию/)
    .first()
    .click();
  await expect(page.locator('[data-testid^=op-detail-]')).toContainText('Закупка по правилу');
  await tab('store');
  await button('Симуляция дней').click();
  await page.locator('#bulk-days').fill('14');
  await confirm(/^Прожить/);
  await expect(id('bulk-report')).toBeVisible();
  await check('bulk');
  await button('Показать операции').click();
  await expect(page.locator('#ops-from')).toHaveValue('3');
  await expect(page.locator('#ops-to')).toHaveValue('16');
  await button(/Вперёд/).click();
  await expect(id('operations-count')).toContainText('26–');
  await page.getByLabel('Только автоматизация').check();
  await page.locator('#ops-search').fill('хлеб');
  await expect(id('operations-table')).toContainText('Хлеб');
  const orders = (await stateOf(page)).operations.filter(
    (op) => op.source === 'auto' && op.day >= 3 && op.day <= 16,
  );
  expect(orders.length).toBeGreaterThan(0);
  const total = orders.reduce((sum, op) => sum + op.amount, 0);
  await expect(id('operations-totals').locator('.stat-card__value').first()).toHaveText(
    String(orders.length),
  );
  await expect(id('operations-totals').locator('.stat-card__value').nth(2)).toHaveText(
    total.toLocaleString('ru-RU') + ' ₽',
  );
  await button(/^Раскрыть операцию/)
    .first()
    .click();
  const detail = page.locator('[data-testid^=op-detail-]');
  await expect(detail).toContainText('Деньги');
  await detail.scrollIntoViewIfNeeded();
  const collapse = button(/^Свернуть операцию/);
  expect(await collapse.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBeTruthy();
  await check('operations');
  await tab('reconciliation');
  await expect(id('recon-banner')).toContainText('Сходится');
  await expect(id('owner-total')).toContainText('60 ₽');
  await check('reconciliation');
  await tab('adaptation');
  await expect(id('journal-table')).toBeVisible();
  await id('adaptation-chart').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await check('adaptation');
  const before = await stateOf(page);
  expect(before.adaptationEvents.some((event) => event.factorBefore !== event.factorAfter)).toBe(
    true,
  );
  await button('Сбросить адаптацию').click();
  await confirm(/^Сбросить/);
  await expect(page.getByText('Журнал сигналов пуст')).toBeVisible();
  const after = await stateOf(page);
  expect(after.operations).toEqual(before.operations);
  expect(after.adaptationEvents).toHaveLength(0);
  expect(Object.values(after.stores[0]!.demandFactor).every((value) => value === 1)).toBe(true);
  await id('adaptation-resets').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await check('reset');
  await tab('store');
  await upgrade(/^Модернизировать/);
  await expect(id('store-scene')).toHaveAttribute('data-format', 'shop');
  await check('shop');
  await tab('automation');
  await expect(id('rules-counter')).toContainText('1 из 3');
  await tab('products');
  await expect(id('product-row-milk')).toContainText('60');
  if (info.project.name.startsWith('mobile'))
    await id('products-count').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await check('products');
  await page.locator('#products-search').fill('вода');
  await button(/^Изменить цену: Вода/).click();
  const price = page.getByLabel(/^Новая цена: Вода/);
  await price.fill('425');
  await price.press('Enter');
  await tab('store');
  await buy('100');
  await confirm(/^Оформить за/);
  await sell('100');
  await confirm(/^Продать за/);
  await upgrade(/^Открыть сеть/);
  await expect(id('stores-chip')).toContainText('2 из 3');
  await id('screen-store').locator('[data-testid^=store-switch-]').first().click();
  await expect(id('store-scene')).toHaveAttribute('data-format', 'network');
  await check('network');
  await tab('automation');
  await expect(id('rules-counter')).toContainText('1 из 6');
  await tab('store');
  const switches = id('screen-store').locator('[data-testid^=store-switch-]');
  await switches.nth(1).click();
  await expect(id('shelf-water')).toContainText('0 шт');
  await buy('300');
  await confirm(/^Оформить за/);
  await button('Симуляция дней').click();
  await page.locator('#bulk-days').fill('30');
  await confirm(/^Прожить/);
  await expect(id('bulk-report')).toBeVisible();
  await escape();
  await upgrade(/^Открыть третью точку/);
  await expect(id('stores-chip')).toContainText('3 из 3');
  await check('third-store');
  await tab('reconciliation');
  await button('7 дней').click();
  await page.locator('#recon-store').selectOption({ index: 2 });
  await expect(id('recon-banner')).toContainText('Сходится');
  await tab('operations');
  await expect(page.locator('#ops-search')).toHaveValue('хлеб');
  await button('Сбросить фильтры').click();
  await expect(id('operations-count')).toContainText('1–25');
  await expect(id('operations-table')).toContainText('Развитие');
  const saved = await stateOf(page);
  await page.reload();
  await expect(id('day-chip')).toContainText('47');
  await expect(id('onboarding')).toHaveCount(0);
  expect(await stateOf(page)).toEqual(saved);
  await button(/Открыть настройки/).click();
  const downloading = page.waitForEvent('download');
  await button('Экспортировать прогресс').click();
  const file = await readFile(await (await downloading).path());
  await button('Начать новую игру').click();
  await button('Да, начать новую игру').click();
  await button('Точно начать новую игру').click();
  await expect(id('header-cash')).toHaveText('8 000 ₽');
  await button(/Открыть настройки/).click();
  const upload = page.locator('input[type=file]');
  await upload.setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{'),
  });
  await expect(id('import-preview')).toContainText('Текущая игра не изменилась');
  await upload.setInputFiles({ name: 'save.json', mimeType: 'application/json', buffer: file });
  await button('Импортировать и заменить').click();
  await expect(id('day-chip')).toContainText('47');
  expect(await stateOf(page)).toEqual(saved);
  expect(errors).toEqual([]);
});
