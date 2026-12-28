import { describe, expect, it } from 'vitest';
import { CORRUPT_SAVE_BACKUP_PREFIX, SAVE_STORAGE_KEY } from '@/domain/config';
import { createRng, rngFromState } from '@/domain/rng';
import { parseSave } from '@/domain/save';
import { createTestState } from '@/domain/__tests__/fixtures';
import {
  clear,
  clearSavedGame,
  exportSave,
  getBrowserStorage,
  importSave,
  load,
  loadGame,
  makeExportFilename,
  save,
  saveGame,
  SAVE_MESSAGES,
} from '../storage';
import { MemoryStorage } from './memoryStorage';

const FIXED_DATE = new Date('2026-03-15T10:30:00.000Z');
const FIXED_TS = FIXED_DATE.getTime();

function quotaError(): Error {
  const error = new Error('quota');
  error.name = 'QuotaExceededError';
  return error;
}

describe('getBrowserStorage', () => {
  it('в браузерном окружении возвращает localStorage', () => {
    expect(getBrowserStorage()).toBe(window.localStorage);
  });
});

describe('saveGame', () => {
  it('пишет сохранение под ключом игры и возвращает savedAt', () => {
    const storage = new MemoryStorage();
    const state = createTestState();

    const result = saveGame(state, storage, () => FIXED_DATE);

    expect(result).toEqual({ ok: true, savedAt: FIXED_DATE.toISOString() });
    const raw = storage.data.get(SAVE_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const parsed = parseSave(raw as string);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state).toEqual(state);
      expect(parsed.savedAt).toBe(FIXED_DATE.toISOString());
    }
  });

  it('без хранилища возвращает UNAVAILABLE', () => {
    const result = saveGame(createTestState(), null);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toEqual({ code: 'UNAVAILABLE', message: SAVE_MESSAGES.unavailable });
    }
  });

  it('переполнение (QuotaExceededError) → QUOTA с понятным сообщением', () => {
    const storage = new MemoryStorage();
    storage.failSet = () => {
      throw quotaError();
    };
    const result = saveGame(createTestState(), storage);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('QUOTA');
      expect(result.error.message).toBe(SAVE_MESSAGES.quota);
    }
  });

  it('распознаёт коды 22 / 1014 и NS_ERROR_DOM_QUOTA_REACHED как переполнение', () => {
    for (const error of [
      Object.assign(new Error('quota'), { code: 22 }),
      Object.assign(new Error('quota'), { code: 1014 }),
      Object.assign(new Error('quota'), { name: 'NS_ERROR_DOM_QUOTA_REACHED' }),
    ]) {
      const storage = new MemoryStorage();
      storage.failSet = () => {
        throw error;
      };
      const result = saveGame(createTestState(), storage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('QUOTA');
      }
    }
  });

  it('SecurityError → UNAVAILABLE, прочие ошибки → UNKNOWN', () => {
    const security = new MemoryStorage();
    security.failSet = () => {
      const error = new Error('denied');
      error.name = 'SecurityError';
      throw error;
    };
    const securityResult = saveGame(createTestState(), security);
    expect(securityResult.ok).toBe(false);
    if (!securityResult.ok) {
      expect(securityResult.error.code).toBe('UNAVAILABLE');
    }

    const unknown = new MemoryStorage();
    unknown.failSet = () => {
      throw 'строка вместо ошибки';
    };
    const unknownResult = saveGame(createTestState(), unknown);
    expect(unknownResult.ok).toBe(false);
    if (!unknownResult.ok) {
      expect(unknownResult.error).toEqual({ code: 'UNKNOWN', message: SAVE_MESSAGES.unknown });
    }
  });
});

describe('loadGame', () => {
  it('без хранилища → unavailable', () => {
    expect(loadGame(null)).toEqual({ status: 'unavailable', notice: SAVE_MESSAGES.unavailable });
  });

  it('ошибка чтения хранилища → unavailable', () => {
    const storage = new MemoryStorage();
    storage.failGet = () => {
      throw new Error('read failed');
    };
    const result = loadGame(storage);
    expect(result.status).toBe('unavailable');
    if (result.status === 'unavailable') {
      expect(result.notice).toBe(SAVE_MESSAGES.unavailable);
    }
  });

  it('пустое хранилище → empty', () => {
    expect(loadGame(new MemoryStorage())).toEqual({ status: 'empty' });
  });

  it('roundtrip: load(save(state)) возвращает исходное состояние и savedAt', () => {
    const storage = new MemoryStorage();
    const state = createTestState({ cash: 4321, day: 7, rngState: 777 });

    const saved = saveGame(state, storage, () => FIXED_DATE);
    expect(saved.ok).toBe(true);

    const loaded = loadGame(storage);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state).toEqual(state);
      expect(loaded.savedAt).toBe(FIXED_DATE.toISOString());
      expect(loaded.migratedFrom).toBeNull();
    }
  });

  it('повреждённый JSON → corrupt: копия с префиксом, основная запись удалена', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, '{сломанный json');

    const result = loadGame(storage, () => FIXED_TS);

    expect(result.status).toBe('corrupt');
    if (result.status === 'corrupt') {
      expect(result.notice).toBe(SAVE_MESSAGES.corrupt);
      expect(result.backupKey).toBeTruthy();
      expect(result.backupKey?.startsWith(CORRUPT_SAVE_BACKUP_PREFIX)).toBe(true);
      expect(storage.data.get(result.backupKey as string)).toBe('{сломанный json');
    }
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(false);
  });

  it('валидный JSON, но не проходящий схему (чужая версия), тоже уходит в резервную копию', () => {
    const storage = new MemoryStorage();
    const foreign = JSON.stringify({
      app: 'ot-larka-do-seti',
      version: 999,
      savedAt: FIXED_DATE.toISOString(),
      state: createTestState(),
    });
    storage.setItem(SAVE_STORAGE_KEY, foreign);

    const result = loadGame(storage, () => FIXED_TS);

    expect(result.status).toBe('corrupt');
    if (result.status === 'corrupt') {
      expect(storage.data.get(result.backupKey as string)).toBe(foreign);
    }
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(false);
  });

  it('повторное повреждение в ту же миллисекунду получает отдельный ключ резервной копии', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, 'first broken');
    const first = loadGame(storage, () => FIXED_TS);

    storage.setItem(SAVE_STORAGE_KEY, 'second broken');
    const second = loadGame(storage, () => FIXED_TS);

    expect(first.status).toBe('corrupt');
    expect(second.status).toBe('corrupt');
    if (first.status === 'corrupt' && second.status === 'corrupt') {
      expect(first.backupKey).not.toBe(second.backupKey);
      expect(storage.data.get(first.backupKey as string)).toBe('first broken');
      expect(storage.data.get(second.backupKey as string)).toBe('second broken');
      expect(second.backupKey).toBe(`${first.backupKey}-1`);
    }
  });

  it('если резервную копию не удалось записать, основная запись всё равно удаляется', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, 'broken');
    storage.failSet = () => {
      throw quotaError();
    };

    const result = loadGame(storage, () => FIXED_TS);

    expect(result.status).toBe('corrupt');
    if (result.status === 'corrupt') {
      expect(result.backupKey).toBeNull();
      expect(result.notice).toBe(SAVE_MESSAGES.corrupt);
    }
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(false);
  });

  it('если повреждённую запись не удалось удалить, сообщение это отражает', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, 'broken');
    storage.failRemove = () => {
      throw new Error('remove failed');
    };

    const result = loadGame(storage, () => FIXED_TS);

    expect(result.status).toBe('corrupt');
    if (result.status === 'corrupt') {
      expect(result.notice).toBe(SAVE_MESSAGES.corruptRemoveFailed);
      expect(result.backupKey).toBeTruthy();
    }
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(true);
  });

  it('ошибка чтения при поиске свободного ключа резервной копии не зацикливает загрузку', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, 'broken');
    storage.failGet = (key) => {
      if (key.startsWith(CORRUPT_SAVE_BACKUP_PREFIX)) {
        throw new Error('cannot read backup key');
      }
    };

    const result = loadGame(storage, () => FIXED_TS);

    expect(result.status).toBe('corrupt');
    if (result.status === 'corrupt') {
      expect(result.backupKey).toBe(`${CORRUPT_SAVE_BACKUP_PREFIX}2026-03-15T10-30-00-000Z`);
    }
  });
});

describe('clearSavedGame / clear', () => {
  it('удаляет только основное сохранение и не трогает резервные копии', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, 'save');
    storage.setItem(`${CORRUPT_SAVE_BACKUP_PREFIX}old`, 'backup');

    expect(clearSavedGame(storage)).toBe(true);
    expect(clear(storage)).toBe(true);
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(false);
    expect(storage.data.get(`${CORRUPT_SAVE_BACKUP_PREFIX}old`)).toBe('backup');
  });

  it('без хранилища или при ошибке удаления возвращает false', () => {
    expect(clearSavedGame(null)).toBe(false);

    const storage = new MemoryStorage();
    storage.failRemove = () => {
      throw new Error('remove failed');
    };
    expect(clearSavedGame(storage)).toBe(false);
  });
});

describe('экспорт и импорт', () => {
  it('exportSave возвращает читаемый JSON с отступами, который проходит импорт', () => {
    const state = createTestState({ cash: 5555, day: 3 });
    const raw = exportSave(state, FIXED_DATE);

    expect(raw).toContain('\n  "app": "ot-larka-do-seti"');
    expect(JSON.parse(raw)).toMatchObject({
      app: 'ot-larka-do-seti',
      version: 1,
      savedAt: FIXED_DATE.toISOString(),
    });

    const imported = importSave(raw);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.state).toEqual(state);
    }
  });

  it('importSave возвращает типизированную ошибку для мусора', () => {
    const imported = importSave('не json');
    expect(imported.ok).toBe(false);
    if (!imported.ok) {
      expect(imported.error.code).toBe('INVALID_JSON');
    }
  });

  it('makeExportFilename формирует larek-save-YYYY-MM-DD.json с ведущими нулями', () => {
    expect(makeExportFilename(new Date(2026, 0, 5, 12, 0, 0))).toBe('larek-save-2026-01-05.json');
    expect(makeExportFilename(new Date(2026, 11, 31, 23, 59, 0))).toBe(
      'larek-save-2026-12-31.json',
    );
    expect(makeExportFilename(new Date(2026, 8, 9, 0, 0, 0))).toBe('larek-save-2026-09-09.json');
  });

  it('короткие алиасы load/save/clear работают как основные функции', () => {
    const storage = new MemoryStorage();
    const state = createTestState();

    expect(save(state, storage).ok).toBe(true);
    const loaded = load(storage);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.state).toEqual(state);
    }
    expect(clear(storage)).toBe(true);
    expect(load(storage)).toEqual({ status: 'empty' });
  });
});

describe('продолжение симуляции после загрузки', () => {
  it('RNG после load продолжает ту же последовательность, что и без перезапуска', () => {
    const storage = new MemoryStorage();
    const rng = createRng(2026);
    rng.next();
    rng.next();

    const state = createTestState({ rngState: rng.getState() });
    expect(saveGame(state, storage).ok).toBe(true);

    const reloaded = loadGame(storage);
    expect(reloaded.status).toBe('loaded');
    if (reloaded.status !== 'loaded') {
      return;
    }

    // Ожидаемая последовательность «без перезапуска».
    const expected = [rng.next(), rng.next(), rng.nextInt(0, 1_000_000)];
    // Последовательность после загрузки из сохранения.
    const restored = rngFromState(reloaded.state.rngState);
    const actual = [restored.next(), restored.next(), restored.nextInt(0, 1_000_000)];

    expect(actual).toEqual(expected);
    expect(reloaded.state.rngState).toBe(state.rngState);
  });
});
