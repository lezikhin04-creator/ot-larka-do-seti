/**
 * Форматирование денег, дат и чисел для интерфейса.
 * Домен хранит только целые рубли, поэтому форматтер не делает округлений.
 * `formatRub` живёт в домене (`@/domain/money`), чтобы сообщения об ошибках
 * и суммы на экране форматировались одинаково; здесь он реэкспортируется.
 */

import { DOW_LABELS, getDowIndex } from '@/domain/config';
import { formatRub } from '@/domain/money';

export { formatRub };

const numberFormatter = new Intl.NumberFormat('ru-RU');

/** Знаковая разница для подсказок: +1 200 ₽ / −300 ₽ / 0 ₽. */
export function formatSignedRub(value: number): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  const truncated = Math.trunc(value);
  if (truncated > 0) {
    return `+${formatRub(truncated)}`;
  }
  return formatRub(truncated);
}

/** Целое число с разделителями разрядов: 1234 → «1 234». */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  return numberFormatter.format(Math.trunc(value));
}

/** Коэффициент спроса с двумя знаками: 1 → «1.00». */
export function formatFactor(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : '—';
}

/** Знаковое изменение коэффициента: +0.08 / −0.05 / 0.00. */
export function formatSignedFactor(value: number): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(rounded) < 0.005) {
    return '0.00';
  }
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(2)}`;
}

/** Дробное ожидание с одним знаком: 9.2. */
export function formatDecimal(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

/** Метка дня недели для игрового дня (день 1 — понедельник). */
export function dayOfWeekLabel(day: number): string {
  return DOW_LABELS[getDowIndex(day)] ?? '';
}

/** «День 3 · Ср». */
export function formatGameDay(day: number): string {
  return `День ${day} · ${dayOfWeekLabel(day)}`;
}

/** Русское склонение: pluralize(2, 'день', 'дня', 'дней') → «дня». */
export function pluralize(count: number, one: string, few: string, many: string): string {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** «3 дня», «1 день», «5 дней». */
export function formatDays(count: number): string {
  return `${count} ${pluralize(count, 'день', 'дня', 'дней')}`;
}

/** «14 шт». */
export function formatUnits(count: number): string {
  return `${formatNumber(count)} шт`;
}

/** Дата и время сохранения в локальном формате; при ошибке возвращает исходную строку. */
export function formatDateTime(iso: string | null): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
