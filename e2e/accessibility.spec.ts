import { AxeBuilder } from '@axe-core/playwright';
import { test, expect } from '@playwright/test';

test('Разделы доступны с клавиатуры и помещаются на экране', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Начать новую игру' }).click();
  await page.getByRole('button', { name: 'Понятно' }).click();
  const purchase = page.getByRole('button', { name: 'Поставка', exact: true });
  await purchase.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#purchase-add-product')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(purchase).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('order-row-water')).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: /Оформить за/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('header-cash')).toHaveText('7 980 ₽');
  for (const tab of [
    'store',
    'products',
    'operations',
    'automation',
    'adaptation',
    'reconciliation',
  ]) {
    const nav = page.getByTestId('nav-' + tab);
    await nav.focus();
    await nav.press('Enter');
    await expect(page.getByTestId('screen-' + tab)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect
      .soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), tab)
      .toBeLessThanOrEqual(1);
    const { violations } = await new AxeBuilder({ page }).analyze();
    const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect
      .soft(
        blocking.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => n.target)]),
        tab,
      )
      .toEqual([]);
  }
});
