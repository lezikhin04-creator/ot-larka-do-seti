import type { Rng } from './rng';
import type { Customer } from './types';

/**
 * Генератор покупателей для чеков и ручных продаж.
 * Имя и эмодзи-аватар выбираются из фиксированных списков через переданный RNG,
 * поэтому при одинаковом состоянии RNG покупатели всегда одинаковые.
 */

export const CUSTOMER_NAMES: readonly string[] = [
  'Анна',
  'Мария',
  'Иван',
  'Пётр',
  'Ольга',
  'Сергей',
  'Елена',
  'Дмитрий',
  'Наталья',
  'Алексей',
  'Ирина',
  'Михаил',
  'Татьяна',
  'Андрей',
  'Светлана',
  'Николай',
  'Екатерина',
  'Павел',
  'Юлия',
  'Виктор',
];

export const CUSTOMER_AVATARS: readonly string[] = [
  '👩',
  '👨',
  '👵',
  '👴',
  '🧑',
  '👧',
  '👦',
  '👱‍♀️',
  '👱‍♂️',
  '🧔',
  '👩‍🦰',
  '👨‍🦱',
  '🧓',
  '👩‍🦱',
  '👨‍🦰',
  '👩‍🦳',
];

/** Случайный покупатель: сначала имя, затем аватар (два обращения к RNG). */
export function makeCustomer(rng: Rng): Customer {
  const name = rng.pick(CUSTOMER_NAMES);
  const avatar = rng.pick(CUSTOMER_AVATARS);
  return { name, avatar };
}
