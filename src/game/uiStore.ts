import { create } from 'zustand';
import type { BulkReport, ExpansionKind, ProductId } from '@/domain/types';
import type { DayReport } from '@/ui/lib/reports';

/**
 * Чисто интерфейсное состояние: активная вкладка, открытая модалка, тосты
 * и переходы между вкладками с фильтрами. Доменное состояние игры живёт
 * в `gameStore` и сохраняется в localStorage; здесь — только эфемерный UI.
 */

export type TabId =
  'store' | 'products' | 'operations' | 'automation' | 'adaptation' | 'reconciliation';

export const TAB_IDS: readonly TabId[] = [
  'store',
  'products',
  'operations',
  'automation',
  'adaptation',
  'reconciliation',
];

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

export type ModalState =
  | { type: 'purchase'; storeId: string; productId?: ProductId }
  | { type: 'sale'; storeId: string; productId?: ProductId }
  | { type: 'withdraw' }
  | { type: 'bulk' }
  | { type: 'bulkReport'; report: BulkReport }
  | { type: 'dayReport'; report: DayReport }
  | { type: 'upgrade'; kind: ExpansionKind }
  | { type: 'celebration'; kind: ExpansionKind }
  | { type: 'ruleForm'; ruleId?: string }
  | { type: 'deleteRule'; ruleId: string }
  | { type: 'resetAdaptation' }
  | { type: 'settings' }
  | { type: 'help' };

/** Переход на вкладку «Операции» с предустановленными фильтрами. */
export interface OperationsPreset {
  nonce: number;
  search?: string;
  fromDay?: number;
  toDay?: number;
  onlyAuto?: boolean;
  expandOperationId?: string;
  ruleId?: string;
}

export type OperationsPresetInput = Omit<OperationsPreset, 'nonce'>;

export interface UiStore {
  session: number;
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;

  modal: ModalState | null;
  openModal: (modal: ModalState) => void;
  closeModal: () => void;

  toasts: ToastItem[];
  pushToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: number) => void;

  operationsPreset: OperationsPreset | null;
  applyOperationsPreset: (preset: OperationsPresetInput) => void;
  clearOperationsPreset: () => void;

  /** Правило, к которому нужно привлечь внимание на вкладке «Автоматизация». */
  highlightedRuleId: string | null;
  setHighlightedRuleId: (ruleId: string | null) => void;

  reset: () => void;
}

let nextToastId = 1;
let presetNonce = 0;

export const gameUiStore = create<UiStore>()((set) => ({
  session: 0,
  activeTab: 'store',
  setActiveTab: (tab) => set({ activeTab: tab }),

  modal: null,
  openModal: (modal) => set({ modal }),
  closeModal: () => set({ modal: null }),

  toasts: [],
  pushToast: (message, tone = 'info') => {
    const toast: ToastItem = { id: nextToastId, message, tone };
    nextToastId += 1;
    set((state) => ({ toasts: [...state.toasts, toast].slice(-4) }));
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  operationsPreset: null,
  applyOperationsPreset: (preset) => {
    presetNonce += 1;
    set({
      activeTab: 'operations',
      operationsPreset: { ...preset, nonce: presetNonce },
      modal: null,
    });
  },
  clearOperationsPreset: () => set({ operationsPreset: null }),

  highlightedRuleId: null,
  setHighlightedRuleId: (ruleId) => set({ highlightedRuleId: ruleId }),

  reset: () =>
    set((state) => ({
      session: state.session + 1,
      activeTab: 'store',
      modal: null,
      toasts: [],
      operationsPreset: null,
      highlightedRuleId: null,
    })),
}));

/** Удобный алиас для компонентов и тестов. */
export const useUiStore = gameUiStore;

/** Сбрасывает UI-состояние и счётчики (используется при старте новой игры и в тестах). */
export function resetUiState(): void {
  nextToastId = 1;
  presetNonce = 0;
  useUiStore.getState().reset();
}
