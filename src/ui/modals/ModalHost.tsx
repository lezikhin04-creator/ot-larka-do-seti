import { useEffect } from 'react';
import { useUiStore } from '@/game/uiStore';
import { AdaptationResetModal } from './AdaptationResetModal';
import { DeleteRuleModal, RuleFormModal } from './AutomationModals';
import { BulkModal, BulkReportModal } from './BulkModal';
import { DayReportModal } from './DayReportModal';
import { HelpDrawer } from './HelpDrawer';
import { PurchaseModal } from './PurchaseModal';
import { SaleModal } from './SaleModal';
import { SettingsModal } from './SettingsModal';
import { UpgradeCelebrationModal, UpgradeConfirmModal } from './UpgradeModals';
import { WithdrawModal } from './WithdrawModal';

// После закрытия окна второе нажатие в той же точке может попасть в действие под ним.
// Фильтруем только такой повтор. Нажатия клавиш и клики внутри открытого окна не задерживаем.
function useDialogClickGuard() {
  useEffect(() => {
    let last: { dialog: WeakRef<Element>; time: number; x: number; y: number } | undefined;
    function capture(event: MouseEvent) {
      const previous = last;
      last = undefined;
      if (!event.detail || !(event.target instanceof Element)) return;
      const { clientX: x, clientY: y, timeStamp: time } = event;
      if (
        previous &&
        (event.detail > 1 || (event instanceof PointerEvent && event.pointerType === 'touch')) &&
        !previous.dialog.deref()?.isConnected &&
        time - previous.time < 350 &&
        Math.hypot(x - previous.x, y - previous.y) < 8
      ) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const dialog = event.target.closest('[role="dialog"]');
      if (dialog) last = { dialog: new WeakRef(dialog), time, x, y };
    }
    document.addEventListener('click', capture, true);
    return () => document.removeEventListener('click', capture, true);
  }, []);
}

/** Единственная точка, где открытая модалка из UI-стора превращается в компонент. */
export function ModalHost() {
  useDialogClickGuard();
  const modal = useUiStore((state) => state.modal);
  if (!modal) return null;

  switch (modal.type) {
    case 'purchase':
      return <PurchaseModal storeId={modal.storeId} initialProductId={modal.productId} />;
    case 'sale':
      return <SaleModal storeId={modal.storeId} initialProductId={modal.productId} />;
    case 'withdraw':
      return <WithdrawModal />;
    case 'bulk':
      return <BulkModal />;
    case 'bulkReport':
      return <BulkReportModal report={modal.report} />;
    case 'dayReport':
      return <DayReportModal report={modal.report} />;
    case 'upgrade':
      return <UpgradeConfirmModal kind={modal.kind} />;
    case 'celebration':
      return <UpgradeCelebrationModal kind={modal.kind} />;
    case 'ruleForm':
      return <RuleFormModal ruleId={modal.ruleId} />;
    case 'deleteRule':
      return <DeleteRuleModal ruleId={modal.ruleId} />;
    case 'resetAdaptation':
      return <AdaptationResetModal />;
    case 'settings':
      return <SettingsModal />;
    case 'help':
      return <HelpDrawer />;
  }
}
