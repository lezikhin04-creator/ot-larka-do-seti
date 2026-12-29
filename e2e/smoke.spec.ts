import { expect, test } from '@playwright/test';

test.describe('M2: каркас приложения и бизнес-логика', () => {
  test('главная страница рендерится без ошибок и горизонтального скролла', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });

    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1, name: 'От ларька до сети' })).toBeVisible();
    await expect(page.getByTestId('save-status')).toHaveText('Сохранений пока нет');
    await expect(page.getByText('M2 · Бизнес-логика готова')).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test('повреждённое сохранение показывает уведомление и не роняет игру', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ot-larka-do-seti.save.v1', '{битый json');
    });

    await page.goto('/');

    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Сохранение повреждено');
    await page.getByRole('button', { name: 'Понятно' }).click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'От ларька до сети' })).toBeVisible();
  });
});
