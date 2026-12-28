import { CORRUPT_SAVE_BACKUP_PREFIX, SAVE_STORAGE_KEY } from '@/domain/config';
import {
  parseSave,
  stringifySave,
  type ParseSaveOptions,
  type ParseSaveResult,
} from '@/domain/save';
import type { GameState } from '@/domain/types';

/**
 * Адаптер сохранения поверх localStorage.
 *
 * Все функции принимают StorageLike (по умолчанию — localStorage браузера),
 * поэтому их легко тестировать с имитацией ошибок и переполнения.
 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type SaveFailureCode = 'QUOTA' | 'UNAVAILABLE' | 'UNKNOWN';

export interface SaveFailure {
  code: SaveFailureCode;
  message: string;
}

export type SaveResult = { ok: true; savedAt: string } | { ok: false; error: SaveFailure };

export type LoadResult =
  | { status: 'loaded'; state: GameState; savedAt: string; migratedFrom: number | null }
  | { status: 'empty' }
  | { status: 'corrupt'; notice: string; backupKey: string | null }
  | { status: 'unavailable'; notice: string };

export const SAVE_MESSAGES = {
  unavailable:
    'Браузер запретил доступ к локальному хранилищу. Игра будет работать, но прогресс не сохранится после перезапуска.',
  quota:
    'Не удалось сохранить прогресс: хранилище браузера переполнено. Скачайте резервную копию (экспорт) и начните новую игру.',
  unknown: 'Не удалось сохранить прогресс: неизвестная ошибка хранилища.',
  corrupt:
    'Сохранение повреждено, поэтому игра начнётся заново. Повреждённая запись по возможности сохранена в резервной копии.',
  corruptRemoveFailed:
    'Сохранение повреждено, поэтому игра начнётся заново. Повреждённую запись не удалось удалить из хранилища.',
} as const;

/** Безопасно получает localStorage браузера; null — если доступа нет. */
export function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    const storage = window.localStorage;
    if (!storage) {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

function describeStorageError(error: unknown): SaveFailure {
  const candidate = error as { name?: string; code?: number } | null;
  const name = candidate?.name ?? '';
  const code = candidate?.code;

  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  ) {
    return { code: 'QUOTA', message: SAVE_MESSAGES.quota };
  }
  if (name === 'SecurityError' || name === 'InvalidAccessError') {
    return { code: 'UNAVAILABLE', message: SAVE_MESSAGES.unavailable };
  }
  return { code: 'UNKNOWN', message: SAVE_MESSAGES.unknown };
}

/**
 * Сохраняет состояние в localStorage.
 * Никогда не бросает исключение: ошибка возвращается как SaveFailure.
 */
export function saveGame(
  state: GameState,
  storage: StorageLike | null = getBrowserStorage(),
  now: () => Date = () => new Date(),
): SaveResult {
  if (!storage) {
    return { ok: false, error: { code: 'UNAVAILABLE', message: SAVE_MESSAGES.unavailable } };
  }

  const savedAt = now();
  try {
    const raw = stringifySave(state, { now: savedAt });
    storage.setItem(SAVE_STORAGE_KEY, raw);
    return { ok: true, savedAt: savedAt.toISOString() };
  } catch (error) {
    return { ok: false, error: describeStorageError(error) };
  }
}

function makeBackupKey(timestamp: number, storage: StorageLike): string {
  const iso = new Date(timestamp).toISOString().replace(/[:.]/g, '-');
  const base = `${CORRUPT_SAVE_BACKUP_PREFIX}${iso}`;
  // Ключи резервных копий не должны перезаписывать друг друга даже в пределах одной миллисекунды.
  for (let suffix = 0; ; suffix += 1) {
    const candidate = suffix === 0 ? base : `${base}-${suffix}`;
    let existing: string | null;
    try {
      existing = storage.getItem(candidate);
    } catch {
      // Если чтение ключа недоступно, не зацикливаемся: запись в этот ключ
      // всё равно завершится ошибкой, и вызывающий код обработает её.
      return candidate;
    }
    if (existing === null) {
      return candidate;
    }
  }
}

/**
 * Загружает состояние из localStorage.
 * Повреждённая запись резервируется под отдельным ключом и удаляется,
 * чтобы игра могла стартовать заново и не показывать ошибку при каждом запуске.
 */
export function loadGame(
  storage: StorageLike | null = getBrowserStorage(),
  now: () => number = () => Date.now(),
): LoadResult {
  if (!storage) {
    return { status: 'unavailable', notice: SAVE_MESSAGES.unavailable };
  }

  let raw: string | null;
  try {
    raw = storage.getItem(SAVE_STORAGE_KEY);
  } catch {
    return { status: 'unavailable', notice: SAVE_MESSAGES.unavailable };
  }

  if (raw === null) {
    return { status: 'empty' };
  }

  const parsed = parseSave(raw);
  if (parsed.ok) {
    return {
      status: 'loaded',
      state: parsed.state,
      savedAt: parsed.savedAt,
      migratedFrom: parsed.migratedFrom,
    };
  }

  let backupKey: string | null;
  try {
    backupKey = makeBackupKey(now(), storage);
    storage.setItem(backupKey, raw);
  } catch {
    backupKey = null;
  }

  let removed = true;
  try {
    storage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    removed = false;
  }

  return {
    status: 'corrupt',
    notice: removed ? SAVE_MESSAGES.corrupt : SAVE_MESSAGES.corruptRemoveFailed,
    backupKey,
  };
}

/** Удаляет основное сохранение (резервные копии повреждённых записей не трогаем). */
export function clearSavedGame(storage: StorageLike | null = getBrowserStorage()): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.removeItem(SAVE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Готовит JSON для скачивания игроком (читаемый, с отступами). */
export function exportSave(state: GameState, now: Date = new Date()): string {
  return stringifySave(state, { now, pretty: true });
}

/** Разбирает JSON, вставленный или загруженный игроком. */
export function importSave(raw: string, options?: ParseSaveOptions): ParseSaveResult {
  return parseSave(raw, options);
}

/** Имя файла экспорта: larek-save-YYYY-MM-DD.json (локальная дата игрока). */
export function makeExportFilename(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `larek-save-${year}-${month}-${day}.json`;
}

// Короткие имена для адаптера из тикета T-03 (load/save/clear).
export { clearSavedGame as clear, loadGame as load, saveGame as save };
