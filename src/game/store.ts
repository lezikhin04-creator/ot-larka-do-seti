import { create } from 'zustand';
import type { SaveError } from '@/domain/save';
import type { GameState } from '@/domain/types';
import {
  clearSavedGame,
  exportSave,
  getBrowserStorage,
  importSave,
  loadGame,
  saveGame,
  type LoadResult,
  type StorageLike,
} from './storage';

export type SaveState = 'idle' | 'saved' | 'error' | 'unavailable';

export interface SaveStatus {
  state: SaveState;
  savedAt: string | null;
  message: string | null;
}

export type ImportGameResult = { ok: true } | { ok: false; error: SaveError };

export interface GameStore {
  game: GameState | null;
  hydrated: boolean;
  saveStatus: SaveStatus;
  /** Сообщение после загрузки: повреждённое сохранение, миграция, недоступное хранилище. */
  bootNotice: string | null;

  /** Загружает игру из хранилища (или из переданного storage — для тестов). */
  hydrate: (storage?: StorageLike | null) => void;
  /** Устанавливает новое состояние игры; подписчик автоматически сохраняет его. */
  setGame: (next: GameState | ((current: GameState) => GameState)) => void;
  /** Начинает новую игру (используется после создания состояния в newGame). */
  startNewGame: (state: GameState) => void;
  /** Сбрасывает текущую игру и удаляет сохранение. */
  resetGame: () => void;
  /** Возвращает читаемый JSON сохранения для скачивания. */
  exportGame: () => string | null;
  /** Импортирует сохранение из JSON; при ошибке текущая игра не меняется. */
  importGame: (raw: string) => ImportGameResult;
  dismissBootNotice: () => void;
}

const IDLE_STATUS: SaveStatus = { state: 'idle', savedAt: null, message: null };

/**
 * Хранилище, с которым работает стор.
 * undefined — брать localStorage браузера при каждом обращении (подменяется в тестах).
 */
let storageOverride: StorageLike | null | undefined;

function resolveStorage(): StorageLike | null {
  return storageOverride === undefined ? getBrowserStorage() : storageOverride;
}

/** Подавляет автосохранение, пока стор гидратируется или сбрасывается. */
let suppressAutoSave = false;

function statusFromLoad(result: LoadResult): { saveStatus: SaveStatus; bootNotice: string | null } {
  switch (result.status) {
    case 'loaded':
      return {
        saveStatus: { state: 'saved', savedAt: result.savedAt, message: null },
        bootNotice:
          result.migratedFrom !== null
            ? `Сохранение версии ${result.migratedFrom} обновлено до актуального формата.`
            : null,
      };
    case 'empty':
      return { saveStatus: IDLE_STATUS, bootNotice: null };
    case 'corrupt':
      return {
        saveStatus: IDLE_STATUS,
        bootNotice: result.notice,
      };
    case 'unavailable':
      return {
        saveStatus: { state: 'unavailable', savedAt: null, message: result.notice },
        bootNotice: result.notice,
      };
  }
}

export const gameStore = create<GameStore>()((set, get) => ({
  game: null,
  hydrated: false,
  saveStatus: IDLE_STATUS,
  bootNotice: null,

  hydrate: (storage) => {
    storageOverride = storage;
    const result = loadGame(resolveStorage());
    const { saveStatus, bootNotice } = statusFromLoad(result);

    suppressAutoSave = true;
    set({
      game: result.status === 'loaded' ? result.state : null,
      hydrated: true,
      saveStatus,
      bootNotice,
    });
    suppressAutoSave = false;
  },

  setGame: (next) => {
    const current = get().game;
    const resolved = typeof next === 'function' ? (current === null ? null : next(current)) : next;
    if (resolved === null || resolved === current) {
      return;
    }
    set({ game: resolved });
  },

  startNewGame: (state) => {
    set({ game: state, hydrated: true, bootNotice: null });
  },

  resetGame: () => {
    if (get().game === null) {
      const cleared = clearSavedGame(resolveStorage());
      set({
        bootNotice: null,
        saveStatus: cleared
          ? IDLE_STATUS
          : {
              state: 'error',
              savedAt: null,
              message: 'Не удалось удалить сохранение из хранилища браузера.',
            },
      });
      return;
    }
    set({ game: null, bootNotice: null });
  },

  exportGame: () => {
    const game = get().game;
    return game === null ? null : exportSave(game);
  },

  importGame: (raw) => {
    const parsed = importSave(raw);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    set({ game: parsed.state, hydrated: true, bootNotice: null });
    return { ok: true };
  },

  dismissBootNotice: () => {
    set({ bootNotice: null });
  },
}));

/**
 * Автосохранение: реагирует на каждое изменение ссылки на состояние игры.
 * Рендеры и изменения saveStatus подписку не будят, потому что game не меняется.
 */
gameStore.subscribe((state, previous) => {
  if (suppressAutoSave || state.game === previous.game) {
    return;
  }

  if (state.game === null) {
    if (previous.game !== null) {
      const cleared = clearSavedGame(resolveStorage());
      gameStore.setState({
        saveStatus: cleared
          ? IDLE_STATUS
          : {
              state: 'error',
              savedAt: null,
              message: 'Не удалось удалить сохранение из хранилища браузера.',
            },
      });
    }
    return;
  }

  const result = saveGame(state.game, resolveStorage());
  gameStore.setState({
    saveStatus: result.ok
      ? { state: 'saved', savedAt: result.savedAt, message: null }
      : { state: 'error', savedAt: null, message: result.error.message },
  });
});
