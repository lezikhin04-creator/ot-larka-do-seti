import { useRef } from 'react';
import { resetAdaptation } from '@/domain/adaptation';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button, Modal } from '@/ui/components';
import { formatFactor } from '@/ui/lib/format';

/** Подтверждение сброса адаптации: коэффициенты → 1.00, журнал очищается, операции остаются. */
export function AdaptationResetModal() {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const pushToast = useUiStore((state) => state.pushToast);
  const pendingRef = useRef(false);

  if (!game) return null;
  const initial = formatFactor(game.config.adaptation.initial);

  const handleConfirm = () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    try {
      setGame(resetAdaptation(game));
      pushToast(
        `Адаптация сброшена: коэффициенты вернулись к ${initial}, журнал сигналов очищен. Проведённые операции не изменились.`,
        'success',
      );
      closeModal();
    } finally {
      pendingRef.current = false;
    }
  };

  return (
    <Modal
      title="Сбросить адаптацию?"
      onClose={closeModal}
      size="sm"
      testId="reset-adaptation"
      footer={
        <>
          <Button variant="secondary" onClick={closeModal}>
            Отмена
          </Button>
          <Button variant="danger" onClick={handleConfirm}>
            Сбросить адаптацию
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <p>
          Коэффициенты вернутся к <strong>{initial}</strong>, журнал сигналов очистится. Проведённые
          операции, остатки, касса и правила автоматизации не изменятся.
        </p>
        <p className="field-hint">
          После сброса спрос снова считается от базового ожидания, а новые дни будут заново
          подстраивать коэффициенты. Прошлые чеки и отчёты останутся прежними.
        </p>
      </div>
    </Modal>
  );
}
