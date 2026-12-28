/**
 * Форматирование денег для текстов домена (сообщения об ошибках и подсказки).
 *
 * Домен хранит только целые рубли, поэтому форматтер не делает округлений,
 * а лишь отделяет разряды и ставит неразрывный пробел перед знаком рубля.
 * UI использует этот же форматтер (через `src/ui/lib/format.ts`), чтобы
 * суммы в сообщениях и на экране выглядели одинаково.
 */

const rubFormatter = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 0,
});

/** 12345 → «12 345 ₽» (неразрывный пробел перед знаком рубля). */
export function formatRub(value: number): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  const sign = value < 0 ? '−' : '';
  return `${sign}${rubFormatter.format(Math.abs(Math.trunc(value)))} ₽`;
}
