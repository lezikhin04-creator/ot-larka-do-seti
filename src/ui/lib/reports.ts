import type {
  AdaptationChange,
  AutomationEvent,
  DaySummary,
  GameState,
  Store,
} from '@/domain/types';

/**
 * Отчёт об одном прожитом дне для модалки итогов.
 * Собирается сравнением состояния до и после `playDay` — без бизнес-логики:
 * только выборка уже посчитанных доменом итогов, событий и изменений.
 */
export interface DayReportStore {
  storeId: string;
  storeName: string;
  format: Store['format'];
  summary: DaySummary;
  automationEvents: AutomationEvent[];
  adaptationChanges: AdaptationChange[];
}

export interface DayReport {
  day: number;
  cashBefore: number;
  cashAfter: number;
  stores: DayReportStore[];
}

/** Собирает отчёт по дню `before.day` из состояний до и после `playDay`. */
export function buildDayReport(before: GameState, after: GameState): DayReport {
  const day = before.day;
  const summaries = after.dailyStats.slice(before.dailyStats.length);
  const stores: DayReportStore[] = [];

  for (const store of before.stores) {
    const summary = summaries.find(
      (candidate) => candidate.storeId === store.id && candidate.day === day,
    );
    if (!summary) continue;
    const storeAfter = after.stores.find((candidate) => candidate.id === store.id);
    stores.push({
      storeId: store.id,
      storeName: storeAfter?.name ?? store.name,
      format: storeAfter?.format ?? store.format,
      summary,
      automationEvents: after.automationEvents.filter(
        (event) => event.day === day && event.storeId === store.id,
      ),
      adaptationChanges: summary.adaptationChanges ?? [],
    });
  }

  return {
    day,
    cashBefore: before.cash,
    cashAfter: after.cash,
    stores,
  };
}
