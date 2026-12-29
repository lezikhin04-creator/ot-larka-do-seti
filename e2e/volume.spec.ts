import { test, expect } from '@playwright/test';
import { stringifySave } from '../src/domain/save';
import { SAVE_STORAGE_KEY } from '../src/domain/config';
import { stockedNetwork } from './network';

test('Три точки и шесть правил — журнал с 10 000 операций', async ({ page }, info) => {
  test.setTimeout(90000);
  const raw = stringifySave(stockedNetwork());
  await page.goto('/');
  await page.evaluate(({ key, json }) => localStorage.setItem(key, json), {
    key: SAVE_STORAGE_KEY,
    json: raw,
  });
  await page.reload();
  const id = (name: string) => page.getByTestId(name);
  await expect(id('stores-chip')).toContainText('3 из 3');
  const button = (name: string | RegExp) => page.getByRole('button', { name });
  const modal = page.getByRole('dialog');
  let count = 0;
  for (let round = 1; round <= 6 && count < 10000; round++) {
    await button('Симуляция дней').click();
    await page.locator('#bulk-days').fill('30');
    await modal.getByRole('button', { name: /^Прожить/ }).click();
    await expect(id('bulk-report')).toBeVisible({ timeout: 15000 });
    await page.keyboard.press('Escape');
    const data = await page.evaluate((key) => {
      const json = localStorage.getItem(key)!;
      const state = JSON.parse(json).state;
      return {
        day: state.day,
        count: state.operations.length,
        chars: json.length,
        rules: state.rules.length,
      };
    }, SAVE_STORAGE_KEY);
    console.log(info.project.name, data);
    expect(data.day).toBe(1 + 30 * round);
    expect(data.rules).toBe(6);
    count = data.count;
  }
  expect(count).toBeGreaterThanOrEqual(10000);
  await page.reload();
  await expect(id('store-scene')).toBeVisible();
  const start = performance.now();
  await id('nav-operations').click();
  await expect(id('operations-table')).toBeVisible();
  const open = performance.now() - start;
  await expect(id('operations-count')).toContainText(count.toLocaleString('ru-RU'));
  const searchStart = performance.now();
  await page.locator('#ops-search').fill('хлеб');
  await expect(id('operations-table').locator('tbody > tr').first()).toContainText('Хлеб');
  await expect(
    id('operations-table').locator('tbody > tr').filter({ hasNotText: 'Хлеб' }),
  ).toHaveCount(0);
  const search = performance.now() - searchStart;
  console.log(info.project.name, { open, search });
  expect(open).toBeLessThan(1000);
  expect(search).toBeLessThan(1000);
  await expect(id('operations-table').locator('tbody > tr')).toHaveCount(25);
  await id('nav-adaptation').click();
  const slider = page.getByRole('slider', { name: 'День на графике' });
  await expect(slider).toHaveAttribute('aria-valuetext', 'День 90');
  await slider.press('Home');
  const firstDay = Number((await slider.getAttribute('aria-valuetext'))?.split(' ')[1]);
  expect(firstDay).toBeGreaterThan(1);
  await expect(page.locator('.chart__svg')).toContainText('д. ' + (firstDay - 1));
  await slider.press('ArrowRight');
  await expect(id('adaptation-chart-status')).toContainText('День ' + (firstDay + 1) + ':');
  await id('nav-reconciliation').click();
  await expect(id('recon-banner')).toContainText('Сходится');
});
