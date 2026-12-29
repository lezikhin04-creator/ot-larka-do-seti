import { expect, test } from '@playwright/test';
import { APP_VERSION } from '../src/ui/lib/version';
import { SAVE_STORAGE_KEY } from '../src/domain/config';

test('Версия, ресурсы, поставка и сохранение после первого дня', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const response = await page.goto('./');
  expect(response?.ok()).toBe(true);
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const id = (key: string) => page.getByTestId(key);
  await button('Начать новую игру').click();
  await button('Понятно').click();
  await button('Поставка').click();
  await page.locator('#purchase-add-product').selectOption('water');
  await page.getByRole('spinbutton').fill('10');
  await button(/^Оформить за/).click();
  await expect(id('header-cash')).toHaveText('7 800 ₽');
  await expect(id('shelf-water')).toContainText('10 шт');
  await button('Прожить день').click();
  await expect(id('day-report')).toBeVisible();
  const readState = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).state, SAVE_STORAGE_KEY);
  const saved = await readState();
  expect(saved.day).toBe(2);
  await page.reload();
  await expect(id('day-chip')).toContainText('День 2');
  expect(await readState()).toEqual(saved);
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1);
  await button(/Открыть настройки/).click();
  await expect(page.getByRole('dialog')).toContainText('версия ' + APP_VERSION + ' ·');
  expect(errors).toEqual([]);
});
