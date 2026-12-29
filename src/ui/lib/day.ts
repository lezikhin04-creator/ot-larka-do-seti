/** Возвращает undefined для пустого поля или некорректного номера дня. */
export function parseDay(value: string): number | undefined {
  const day = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(day) && day > 0 ? day : undefined;
}

/** Пустая граница в фильтрах журнала означает «без ограничения». */
export function parseDayFilter(start: string, end: string) {
  const from = parseDay(start);
  const to = parseDay(end);
  const dayError =
    (start !== '' && from === undefined) || (end !== '' && to === undefined)
      ? 'Введите номер дня целым числом от 1 или очистите поле.'
      : from !== undefined && to !== undefined && from > to
        ? `День начала (${from}) больше дня окончания (${to}). Поменяйте дни местами.`
        : null;
  return { from, to, dayError };
}
