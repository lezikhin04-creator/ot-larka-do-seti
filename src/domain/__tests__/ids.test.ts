import { describe, expect, it } from 'vitest';
import { ID_PREFIXES } from '../config';
import { generateId, parseIdCounter } from '../ids';

describe('generateId', () => {
  it('собирает id с ведущими нулями', () => {
    expect(generateId('op', 1)).toBe('op-000001');
    expect(generateId('rule', 42)).toBe('rule-000042');
    expect(generateId('auto', 123456)).toBe('auto-123456');
  });

  it('не обрезает номера длиннее шести цифр', () => {
    expect(generateId('op', 1_234_567)).toBe('op-1234567');
  });

  it('поддерживает все префиксы из конфига', () => {
    expect(generateId(ID_PREFIXES.operation, 1)).toBe('op-000001');
    expect(generateId(ID_PREFIXES.rule, 2)).toBe('rule-000002');
    expect(generateId(ID_PREFIXES.automationEvent, 3)).toBe('auto-000003');
    expect(generateId(ID_PREFIXES.store, 4)).toBe('store-000004');
  });

  it('детерминирован: одинаковые аргументы дают одинаковый id', () => {
    expect(generateId('op', 7)).toBe(generateId('op', 7));
    expect(generateId('op', 7)).not.toBe(generateId('op', 8));
  });

  it('отклоняет пустой префикс и неположительный/дробный счётчик', () => {
    expect(() => generateId('', 1)).toThrow(RangeError);
    expect(() => generateId('   ', 1)).toThrow(RangeError);
    expect(() => generateId('op', 0)).toThrow(RangeError);
    expect(() => generateId('op', -1)).toThrow(RangeError);
    expect(() => generateId('op', 1.5)).toThrow(RangeError);
    expect(() => generateId('op', Number.NaN)).toThrow(RangeError);
  });
});

describe('parseIdCounter', () => {
  it('восстанавливает номер из id', () => {
    expect(parseIdCounter('op-000007', 'op')).toBe(7);
    expect(parseIdCounter('store-000001', 'store')).toBe(1);
    expect(parseIdCounter('rule-1234567', 'rule')).toBe(1_234_567);
  });

  it('возвращает null для чужих id и мусора', () => {
    expect(parseIdCounter('rule-000001', 'op')).toBeNull();
    expect(parseIdCounter('op-', 'op')).toBeNull();
    expect(parseIdCounter('op-abc', 'op')).toBeNull();
    expect(parseIdCounter('op-000000', 'op')).toBeNull();
    expect(parseIdCounter('', 'op')).toBeNull();
  });

  it('roundtrip: parseIdCounter(generateId(prefix, n), prefix) === n', () => {
    for (const prefix of Object.values(ID_PREFIXES)) {
      for (const n of [1, 9, 10, 999, 1000, 999_999]) {
        expect(parseIdCounter(generateId(prefix, n), prefix)).toBe(n);
      }
    }
  });
});
