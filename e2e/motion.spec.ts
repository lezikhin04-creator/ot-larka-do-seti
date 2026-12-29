import { test, expect } from '@playwright/test';

declare global {
  interface Window {
    recordMotion: (name: string) => Promise<void>;
  }
}

test('Сцена реагирует на операции и настройку уменьшения движения', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const modal = page.getByRole('dialog');
  const names: string[] = [];
  await page.exposeFunction('recordMotion', (name: string) => {
    names.push(name);
  });
  await page.evaluate(() => {
    document.addEventListener('animationstart', (event) =>
      window.recordMotion(event.animationName),
    );
  });
  await button('Начать новую игру').click();
  await button('Понятно').click();
  await button('Поставка').click();
  await page.locator('#purchase-add-product').selectOption('water');
  await modal.getByRole('spinbutton').fill('400');
  await button(/^Оформить за/).click();
  await expect.poll(() => names).toContain('delivery');
  await button('Продать').click();
  await page.locator('#sale-product').selectOption('water');
  await modal.getByRole('spinbutton').fill('330');
  await button(/^Продать за/).click();
  await expect.poll(() => names).toContain('coin');
  await button('Забрать деньги').click();
  await page.locator('#withdraw-amount').fill('1');
  await button(/^Вывести/).click();
  await expect.poll(() => names.filter((n) => n === 'coin').length).toBe(2);
  await button('Прожить день').click();
  await expect(page.getByTestId('day-report')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => names).toContain('buyer-in');
  await button(/^Модернизировать/).click();
  await modal.getByRole('button', { name: /^Модернизировать/ }).click();
  await expect.poll(() => names).toContain('scatter');
  expect(names).toContain('amount-change');
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('Забрать деньги').click();
  await page.locator('#withdraw-amount').fill('1');
  await button(/^Вывести/).click();
  await expect(page.getByTestId('header-owner')).toHaveText('2 ₽');
  await expect(page.locator('.shop-sign')).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.trade-effect')).toHaveCount(0);
  expect(names.filter((n) => n === 'coin')).toHaveLength(2);
});
