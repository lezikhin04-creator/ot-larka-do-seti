import type { StorageLike } from '../storage';

/** Управляемое in-memory хранилище для тестов адаптера и стора. */
export class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  getCalls = 0;
  setCalls = 0;
  removeCalls = 0;
  failGet: ((key: string) => void) | null = null;
  failSet: ((key: string, value: string) => void) | null = null;
  failRemove: ((key: string) => void) | null = null;

  getItem(key: string): string | null {
    this.getCalls += 1;
    this.failGet?.(key);
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.setCalls += 1;
    this.failSet?.(key, value);
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.removeCalls += 1;
    this.failRemove?.(key);
    this.data.delete(key);
  }
}
