import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetUiState } from '@/game/uiStore';
import { App } from '../App';
import { SAVE_STORAGE_KEY } from '@/domain/config';
import { createTestState } from '@/domain/__tests__/fixtures';
import { MemoryStorage } from '@/game/__tests__/memoryStorage';
import { gameStore } from '@/game/store';
import { loadGame, SAVE_MESSAGES, saveGame } from '@/game/storage';

let storage: MemoryStorage;

beforeEach(() => {
  resetUiState();
  storage = new MemoryStorage();
  gameStore.getState().hydrate(storage);
});

describe('Интерфейс игры', () => {
  it('показывает заголовок, факты из конфига и статус «сохранений пока нет»', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'От ларька до сети' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Начать новую игру' })).toBeVisible();
    expect(screen.getByTestId('save-status')).toHaveTextContent('Сохранений пока нет');

    const facts = within(screen.getByRole('region', { name: 'Ключевые параметры игры' }));
    expect(facts.getByText('Товаров в каталоге')).toBeVisible();
    expect(facts.getByText('Стартовая касса')).toBeVisible();
    expect(facts.getByText('Магазинов в сети')).toBeVisible();
    expect(facts.getByText('Слоты правил')).toBeVisible();
    expect(facts.getByText('9')).toBeVisible();
    expect(facts.getByText(/до 3/)).toBeVisible();
    expect(facts.getByText('1 → 3 → 6')).toBeVisible();
    // 8 000 ₽ могло отформатироваться с неразрывным пробелом.
    expect(facts.getByText(/8\s000\s₽/)).toBeVisible();
  });

  it('восстанавливает день и кассу после перезагрузки', () => {
    const state = createTestState({ day: 3, cash: 9500 });
    const fixedDate = new Date();
    expect(saveGame(state, storage, () => fixedDate).ok).toBe(true);
    gameStore.getState().hydrate(storage);

    render(<App />);

    expect(screen.getByTestId('save-status')).toHaveTextContent('Сохранено в браузере');
    expect(screen.getByTestId('day-chip')).toHaveTextContent('День 3');
    expect(screen.getByTestId('header-cash')).toHaveTextContent('9 500 ₽');
  });

  it('показывает уведомление о повреждённом сохранении и закрывает его по кнопке', async () => {
    const user = userEvent.setup();
    storage.setItem(SAVE_STORAGE_KEY, '{битый');
    gameStore.getState().hydrate(storage);

    render(<App />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(SAVE_MESSAGES.corrupt);

    await user.click(screen.getByRole('button', { name: 'Понятно' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('save-status')).toHaveTextContent('Сохранений пока нет');
  });

  it('после ошибки сохранения показывает сообщение об ошибке', () => {
    storage.failSet = () => {
      const error = new Error('quota');
      error.name = 'QuotaExceededError';
      throw error;
    };
    gameStore.getState().setGame(createTestState());

    render(<App />);

    const status = screen.getByTestId('save-status');
    expect(status).toHaveTextContent('Ошибка сохранения');
    expect(screen.getByRole('alert')).toHaveTextContent(SAVE_MESSAGES.quota);
  });

  it('при недоступном хранилище честно сообщает об этом', () => {
    gameStore.getState().hydrate(null);

    render(<App />);

    expect(screen.getByTestId('save-status')).toHaveTextContent('Хранилище недоступно');
    expect(screen.getByRole('alert')).toHaveTextContent(SAVE_MESSAGES.unavailable);
  });

  it('обновляется реактивно: установка игры через стор меняет статус без перезагрузки', async () => {
    render(<App />);
    expect(screen.getByTestId('save-status')).toHaveTextContent('Сохранений пока нет');

    act(() => gameStore.getState().setGame(createTestState({ day: 1, cash: 8000 })));

    expect(await screen.findByText(/Сохранено в браузере/)).toBeVisible();
    const loaded = loadGame(storage);
    expect(loaded.status).toBe('loaded');
  });
});
