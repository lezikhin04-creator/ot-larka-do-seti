import { beforeEach, describe, expect, it } from 'vitest';
import { SAVE_STORAGE_KEY } from '@/domain/config';
import { parseSave, type SaveError } from '@/domain/save';
import { createTestState } from '@/domain/__tests__/fixtures';
import { gameStore } from '../store';
import { loadGame, SAVE_MESSAGES, saveGame } from '../storage';
import { MemoryStorage } from './memoryStorage';

let storage: MemoryStorage;

function quotaError(): Error {
  const error = new Error('quota');
  error.name = 'QuotaExceededError';
  return error;
}

beforeEach(() => {
  storage = new MemoryStorage();
  // Каждый тест начинается с «чистого браузера» и собственного хранилища.
  gameStore.getState().hydrate(storage);
  gameStore.setState({
    bootNotice: null,
    saveStatus: { state: 'idle', savedAt: null, message: null },
  });
});

describe('hydrate', () => {
  it('пустое хранилище: hydrated = true, игры нет, статус idle', () => {
    const state = gameStore.getState();
    expect(state.hydrated).toBe(true);
    expect(state.game).toBeNull();
    expect(state.saveStatus).toEqual({ state: 'idle', savedAt: null, message: null });
    expect(state.bootNotice).toBeNull();
  });

  it('находит сохранение и восстанавливает игру', () => {
    const saved = createTestState({ day: 4, cash: 12345 });
    const fixedDate = new Date('2026-03-15T10:30:00.000Z');
    expect(saveGame(saved, storage, () => fixedDate).ok).toBe(true);

    gameStore.getState().hydrate(storage);
    const state = gameStore.getState();

    expect(state.hydrated).toBe(true);
    expect(state.game).toEqual(saved);
    expect(state.saveStatus).toEqual({
      state: 'saved',
      savedAt: fixedDate.toISOString(),
      message: null,
    });
    expect(state.bootNotice).toBeNull();
  });

  it('повреждённое сохранение: новая игра, уведомление и резервная копия', () => {
    storage.setItem(SAVE_STORAGE_KEY, '{битый json');

    gameStore.getState().hydrate(storage);
    const state = gameStore.getState();

    expect(state.game).toBeNull();
    expect(state.bootNotice).toBe(SAVE_MESSAGES.corrupt);
    expect(state.saveStatus.state).toBe('idle');
    expect([...storage.data.keys()].some((key) => key.includes('save.corrupt.'))).toBe(true);

    state.dismissBootNotice();
    expect(gameStore.getState().bootNotice).toBeNull();
  });

  it('недоступное хранилище: игра работает без сохранения, показывается уведомление', () => {
    gameStore.getState().hydrate(null);
    const state = gameStore.getState();

    expect(state.game).toBeNull();
    expect(state.saveStatus).toEqual({
      state: 'unavailable',
      savedAt: null,
      message: SAVE_MESSAGES.unavailable,
    });
    expect(state.bootNotice).toBe(SAVE_MESSAGES.unavailable);
  });
});

describe('setGame и автосохранение', () => {
  it('сохраняет после каждого изменения ссылки на состояние', () => {
    const gameStoreState = gameStore.getState();
    const first = createTestState({ cash: 8000 });

    gameStoreState.setGame(first);

    expect(gameStore.getState().game).toBe(first);
    expect(gameStore.getState().saveStatus.state).toBe('saved');
    expect(gameStore.getState().saveStatus.savedAt).toBeTruthy();

    const storedFirst = loadGame(storage);
    expect(storedFirst.status).toBe('loaded');
    if (storedFirst.status === 'loaded') {
      expect(storedFirst.state).toEqual(first);
    }

    const second = { ...first, cash: 9100, day: 2 };
    gameStore.getState().setGame(second);

    const storedSecond = loadGame(storage);
    expect(storedSecond.status).toBe('loaded');
    if (storedSecond.status === 'loaded') {
      expect(storedSecond.state).toEqual(second);
      expect(storedSecond.state.cash).toBe(9100);
    }
  });

  it('принимает функцию-обновление и применяет её к текущему состоянию', () => {
    const first = createTestState({ cash: 8000 });
    gameStore.getState().setGame(first);

    gameStore.getState().setGame((current) => ({ ...current, cash: current.cash + 500 }));

    const state = gameStore.getState();
    expect(state.game?.cash).toBe(8500);
    const stored = loadGame(storage);
    expect(stored.status).toBe('loaded');
    if (stored.status === 'loaded') {
      expect(stored.state.cash).toBe(8500);
    }
  });

  it('не пишет в хранилище, если ссылка на состояние не изменилась или игры нет', () => {
    const setCallsBefore = storage.setCalls;

    // Игры ещё нет — обновление-функция и «пустое» обновление игнорируются.
    gameStore.getState().setGame((current) => current);
    expect(storage.setCalls).toBe(setCallsBefore);
    expect(gameStore.getState().game).toBeNull();

    gameStore.getState().setGame(createTestState());
    const afterFirstSave = storage.setCalls;
    const current = gameStore.getState().game;
    expect(current).not.toBeNull();
    if (current === null) {
      return;
    }

    // Та же ссылка — автосохранение не срабатывает повторно (не на каждый рендер).
    gameStore.getState().setGame(current);
    gameStore.getState().setGame((value) => value);
    expect(storage.setCalls).toBe(afterFirstSave);
  });

  it('ошибка записи (переполнение) не теряет игру в памяти и показывает статус ошибки', () => {
    storage.failSet = () => {
      throw quotaError();
    };
    const state = createTestState();
    gameStore.getState().setGame(state);

    expect(gameStore.getState().game).toBe(state);
    expect(gameStore.getState().saveStatus).toEqual({
      state: 'error',
      savedAt: null,
      message: SAVE_MESSAGES.quota,
    });
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(false);

    // Хранилище снова доступно — следующее действие успешно сохраняется.
    storage.failSet = null;
    gameStore.getState().setGame({ ...state, cash: 9000 });

    expect(gameStore.getState().saveStatus.state).toBe('saved');
    const loaded = loadGame(storage);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state.cash).toBe(9000);
    }
  });

  it('при недоступном хранилище игра обновляется, а статус становится error/unavailable', () => {
    gameStore.getState().hydrate(null);
    const state = createTestState();

    gameStore.getState().setGame(state);

    expect(gameStore.getState().game).toBe(state);
    expect(gameStore.getState().saveStatus.state).toBe('error');
    expect(gameStore.getState().saveStatus.message).toBe(SAVE_MESSAGES.unavailable);
  });
});

describe('startNewGame', () => {
  it('устанавливает новую игру, сохраняет её и убирает стартовое уведомление', () => {
    storage.setItem(SAVE_STORAGE_KEY, 'broken');
    gameStore.getState().hydrate(storage);
    expect(gameStore.getState().bootNotice).toBe(SAVE_MESSAGES.corrupt);

    const fresh = createTestState({ day: 1, cash: 8000 });
    gameStore.getState().startNewGame(fresh);

    expect(gameStore.getState().game).toBe(fresh);
    expect(gameStore.getState().bootNotice).toBeNull();
    expect(gameStore.getState().saveStatus.state).toBe('saved');

    const loaded = loadGame(storage);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state).toEqual(fresh);
    }
  });
});

describe('resetGame', () => {
  it('сбрасывает игру и удаляет сохранение из хранилища', () => {
    const state = createTestState();
    gameStore.getState().setGame(state);
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(true);

    gameStore.getState().resetGame();

    expect(gameStore.getState().game).toBeNull();
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(false);
    expect(gameStore.getState().saveStatus).toEqual({
      state: 'idle',
      savedAt: null,
      message: null,
    });

    const loaded = loadGame(storage);
    expect(loaded.status).toBe('empty');
  });

  it('без активной игры очищает слот и не падает', () => {
    // Слот мог остаться, даже если игра в памяти уже сброшена.
    storage.setItem(SAVE_STORAGE_KEY, 'stale');
    expect(gameStore.getState().game).toBeNull();

    gameStore.getState().resetGame();

    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(false);
    expect(gameStore.getState().saveStatus.state).toBe('idle');
  });

  it('если удалить сохранение не удалось, показывает ошибку', () => {
    gameStore.getState().resetGame();
    storage.failRemove = () => {
      throw new Error('remove failed');
    };

    gameStore.getState().resetGame();

    expect(gameStore.getState().saveStatus.state).toBe('error');
    expect(gameStore.getState().saveStatus.message).toContain('Не удалось удалить сохранение');
  });
});

describe('exportGame', () => {
  it('без игры возвращает null', () => {
    expect(gameStore.getState().exportGame()).toBeNull();
  });

  it('возвращает pretty-JSON, который проходит импорт и совпадает с игрой', () => {
    const state = createTestState({ day: 5, cash: 7777 });
    gameStore.getState().setGame(state);

    const raw = gameStore.getState().exportGame();
    expect(raw).toBeTruthy();
    expect(raw).toContain('\n  "app": "ot-larka-do-seti"');

    const parsed = parseSave(raw as string);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state).toEqual(state);
    }
  });
});

describe('importGame', () => {
  it('импортирует валидное сохранение, заменяет игру и сохраняет её', () => {
    const oldState = createTestState({ cash: 8000, day: 1 });
    gameStore.getState().setGame(oldState);

    const importedState = createTestState({ cash: 54321, day: 12, rngState: 99 });
    const raw = JSON.stringify({
      app: 'ot-larka-do-seti',
      version: 1,
      savedAt: '2026-03-15T10:30:00.000Z',
      state: importedState,
    });

    const result = gameStore.getState().importGame(raw);

    expect(result).toEqual({ ok: true });
    expect(gameStore.getState().game).toEqual(importedState);
    expect(gameStore.getState().saveStatus.state).toBe('saved');
    const loaded = loadGame(storage);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state).toEqual(importedState);
    }
  });

  it('мусор и невалидный JSON не меняют текущую игру и сохранение', () => {
    const current = createTestState({ cash: 8000 });
    gameStore.getState().setGame(current);
    const storedBefore = storage.data.get(SAVE_STORAGE_KEY);
    const setCallsBefore = storage.setCalls;

    for (const raw of ['', 'не json', '{}', '[]', JSON.stringify({ app: 'other', version: 1 })]) {
      const result = gameStore.getState().importGame(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBeTruthy();
        expect(result.error.message.length).toBeGreaterThan(0);
      }
    }

    expect(gameStore.getState().game).toBe(current);
    expect(storage.data.get(SAVE_STORAGE_KEY)).toBe(storedBefore);
    expect(storage.setCalls).toBe(setCallsBefore);
  });

  it('сохранение из будущего отклоняется с понятной ошибкой UNSUPPORTED_VERSION', () => {
    const current = createTestState();
    gameStore.getState().setGame(current);

    const raw = JSON.stringify({
      app: 'ot-larka-do-seti',
      version: 99,
      savedAt: '2026-03-15T10:30:00.000Z',
      state: current,
    });
    const result = gameStore.getState().importGame(raw);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      const error = result.error as SaveError;
      expect(error.code).toBe('UNSUPPORTED_VERSION');
      expect(error.message).toContain('99');
    }
    expect(gameStore.getState().game).toBe(current);
  });

  it('импорт с повреждёнными полями состояния не меняет игру', () => {
    const current = createTestState();
    gameStore.getState().setGame(current);
    const brokenState = { ...createTestState(), cash: -100 };
    const raw = JSON.stringify({
      app: 'ot-larka-do-seti',
      version: 1,
      savedAt: '2026-03-15T10:30:00.000Z',
      state: brokenState,
    });

    const result = gameStore.getState().importGame(raw);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_FAILED');
    }
    expect(gameStore.getState().game).toBe(current);
  });
});
