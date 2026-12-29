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

/** Единственная точка, где открытая модалка из UI-стора превращается в компонент. */
export function ModalHost() {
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
