import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { SAVE_STORAGE_KEY } from '../src/domain/config';

for (const failure of ['запрещено', 'переполнено']) {
  test('Хранилище ' + failure + ' — прогресс можно скачать', async ({ page }) => {
    await page.addInitScript((mode) => {
      if (mode === 'запрещено')
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('blocked', 'SecurityError');
          },
        });
      else
        Storage.prototype.setItem = () => {
          throw new DOMException('full', 'QuotaExceededError');
        };
    }, failure);
    await page.goto('/');
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    if (failure === 'запрещено') {
      await expect(page.getByTestId('boot-notice')).toContainText('запретил');
      await button('Понятно').click();
    }
    await button('Начать новую игру').click();
    await button('Понятно').click();
    await expect(page.getByRole('alert')).toContainText(
      failure === 'запрещено' ? 'запретил' : 'переполнено',
    );
    await button('Забрать деньги').click();
    await page.locator('#withdraw-amount').fill('10');
    await button(/^Вывести/).click();
    await button(/Открыть настройки/).click();
    const file = page.waitForEvent('download');
    await button('Экспортировать прогресс').click();
    const raw = await readFile(await (await file).path(), 'utf8');
    expect(JSON.parse(raw).state.cash).toBe(7990);
  });
}

test('Двойной клик, пустые полки, вывод всей кассы и повторный сброс', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const modal = page.getByRole('dialog');
  const id = (s: string) => page.getByTestId(s);
  const state = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).state, SAVE_STORAGE_KEY);
  await button('Начать новую игру').click();
  await button('Понятно').click();
  await button('Поставка').click();
  await page.locator('#purchase-add-product').selectOption('water');
  for (const raw of ['-2', '1.5', '999999999999999999999']) {
    await modal.getByRole('spinbutton').fill(raw);
    await expect(button(/^Оформить за/)).toBeDisabled();
  }
  await modal.getByRole('spinbutton').fill('1');
  await button(/^Оформить за/).dblclick();
  await expect(id('header-cash')).toHaveText('7 980 ₽');
  expect((await state()).operations).toHaveLength(1);
  expect((await state()).day).toBe(1);
  await expect(modal).toHaveCount(0);
  await page.keyboard.press('Escape');
  await button('Продать').click();
  await page.locator('#sale-product').selectOption('water');
  await button(/^Продать за/).click();
  await expect(id('shelf-water')).toContainText('0 шт');
  await button('Забрать деньги').click();
  await button('Максимум').click();
  await button(/^Вывести/).click();
  await expect(id('header-owner')).toHaveText('8 015 ₽');
  await expect(id('header-cash')).toHaveText('0 ₽');
  await expect(button('Перейти в настройки')).toBeVisible();
  await button('Поставка').click();
  await page.locator('#purchase-add-product').selectOption('water');
  await expect(id('purchase-indicator')).toContainText('Не хватает 20 ₽');
  await expect(button(/^Оформить за/)).toBeDisabled();
  await page.keyboard.press('Escape');
  await button('Прожить день').click();
  await expect(id('day-report')).toBeVisible();
  await page.keyboard.press('Escape');
  await id('nav-adaptation').click();
  const before = await state();
  for (const n of [1, 2]) {
    await button('Сбросить адаптацию').click();
    await modal.getByRole('button', { name: 'Сбросить адаптацию' }).click();
    const after = await state();
    expect(after.adaptationResets).toHaveLength(n);
    expect(after.operations).toEqual(before.operations);
    expect(after.cash).toBe(0);
    expect(after.adaptationEvents).toEqual([]);
  }
});
