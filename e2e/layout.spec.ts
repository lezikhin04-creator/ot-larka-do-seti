import { test, expect } from '@playwright/test';
import { stockedNetwork } from './network';
import { stringifySave } from '../src/domain/save';
import { SAVE_STORAGE_KEY } from '../src/domain/config';

test('Все вкладки сети при изменении ширины и масштаба', async ({ page }) => {
  test.setTimeout(60000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(({ key, json }) => localStorage.setItem(key, json), {
    key: SAVE_STORAGE_KEY,
    json: stringifySave(stockedNetwork()),
  });
  await page.reload();
  await page.getByRole('button', { name: 'Прожить день' }).click();
  await expect(page.getByTestId('day-report')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.fonts.ready);
  const check = async (label: string) => {
    await expect
      .soft(page.locator('.main-nav [aria-current=page]'), label)
      .toBeInViewport({ ratio: 0.99 });
    expect
      .soft(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        label,
      )
      .toBeLessThanOrEqual(1);
  };
  // 720 × 450 — рабочая область 1440 × 900 при масштабе 200%.
  for (const width of [1280, 1024, 768, 720, 360, 320]) {
    await page.setViewportSize({ width, height: width === 720 ? 450 : 844 });
    await check('resize ' + width);
    for (const tab of [
      'store',
      'products',
      'operations',
      'automation',
      'adaptation',
      'reconciliation',
    ]) {
      await page.getByTestId('nav-' + tab).click();
      await expect(page.getByTestId('screen-' + tab)).toBeVisible();
      await check(width + ' ' + tab);
    }
  }
});
