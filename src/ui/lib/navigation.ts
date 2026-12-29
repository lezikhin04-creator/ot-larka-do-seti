import type { TabId } from '@/game/uiStore';

export interface TabMeta {
  id: TabId;
  /** Короткая подпись для навигации. */
  label: string;
  /** Иконка-эмодзи. */
  icon: string;
  /** Описание раздела для подсказки и заголовка вкладки. */
  hint: string;
}

/** Шесть разделов приложения в порядке навигации. */
export const MAIN_TABS: readonly TabMeta[] = [
  { id: 'store', label: 'Магазин', icon: '🏪', hint: 'Сцена, действия и путь бизнеса' },
  { id: 'products', label: 'Товары', icon: '🧺', hint: 'Ассортимент, остатки, цены и маржа' },
  { id: 'operations', label: 'Операции', icon: '🧾', hint: 'Журнал всех операций за игру' },
  {
    id: 'automation',
    label: 'Автоматизация',
    icon: '🤖',
    hint: 'Правила автозакупок и журнал срабатываний',
  },
  {
    id: 'adaptation',
    label: 'Адаптация',
    icon: '📈',
    hint: 'Коэффициенты спроса, график и сигналы',
  },
  {
    id: 'reconciliation',
    label: 'Сверка',
    icon: '🧮',
    hint: 'Денежный мост, остатки и итоги периода',
  },
];

export function tabMeta(id: TabId): TabMeta {
  return MAIN_TABS.find((tab) => tab.id === id) ?? (MAIN_TABS[0] as TabMeta);
}
