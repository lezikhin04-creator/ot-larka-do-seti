import { defineConfig } from '@playwright/test';
import config from '../playwright.config';

// Этот запуск проверяет именно публикацию. Локальный сервер для него не поднимается.
export default defineConfig({
  testDir: '.',
  testMatch: 'release.spec.ts',
  projects: config.projects,
  use: { baseURL: 'https://lezikhin04-creator.github.io/ot-larka-do-seti/' },
  reporter: 'list',
  workers: 2,
});
