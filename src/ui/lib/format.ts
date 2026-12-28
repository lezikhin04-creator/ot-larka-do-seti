/**
 * Форматирование денег и дат для интерфейса.
 * Домен хранит только целые рубли, поэтому форматтер не делает округлений.
 * `formatRub` живёт в домене (`@/domain/money`), чтобы сообщения об ошибках
 * и суммы на экране форматировались одинаково; здесь он реэкспортируется.
 */

import { formatRub } from '@/domain/money';

export { formatRub };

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
