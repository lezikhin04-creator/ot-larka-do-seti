import { describe, expect, it } from 'vitest';
import { formatDateTime, formatRub, formatSignedRub } from '../format';

/** Приводит любые пробелы (включая неразрывные) к обычному, чтобы тест не зависел от ICU. */
function normalizeSpaces(value: string): string {
  return value.replace(/\s/g, ' ');
}

describe('formatRub', () => {
  it('форматирует целые рубли с разделителями разрядов и знаком ₽', () => {
    expect(normalizeSpaces(formatRub(0))).toBe('0 ₽');
    expect(normalizeSpaces(formatRub(35))).toBe('35 ₽');
    expect(normalizeSpaces(formatRub(8000))).toBe('8 000 ₽');
    expect(normalizeSpaces(formatRub(1234567))).toBe('1 234 567 ₽');
  });

  it('отрицательные суммы получают типографский минус', () => {
    expect(normalizeSpaces(formatRub(-1500))).toBe('−1 500 ₽');
  });

  it('отбрасывает дробную часть, не округляя вверх', () => {
    expect(normalizeSpaces(formatRub(1999.99))).toBe('1 999 ₽');
  });

  it('нечисловые значения заменяет прочерком', () => {
    expect(formatRub(Number.NaN)).toBe('—');
    expect(formatRub(Number.POSITIVE_INFINITY)).toBe('—');
    expect(formatRub(Number.NEGATIVE_INFINITY)).toBe('—');
  });
});

describe('formatSignedRub', () => {
  it('показывает знак для положительных и отрицательных значений', () => {
    expect(normalizeSpaces(formatSignedRub(1200))).toBe('+1 200 ₽');
    expect(normalizeSpaces(formatSignedRub(-300))).toBe('−300 ₽');
    expect(normalizeSpaces(formatSignedRub(0))).toBe('0 ₽');
    expect(formatSignedRub(Number.NaN)).toBe('—');
  });
});

describe('formatDateTime', () => {
  it('пустую строку возвращает как есть', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('')).toBe('');
  });

  it('форматирует корректную ISO-дату и содержит год', () => {
    const formatted = formatDateTime('2026-03-15T10:30:00.000Z');
    expect(formatted).toContain('2026');
    expect(formatted.length).toBeGreaterThan(8);
  });

  it('некорректную дату возвращает без изменений', () => {
    expect(formatDateTime('вчера')).toBe('вчера');
  });
});
