import { useState } from 'react';
import { playDay } from '@/domain/day';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button, type ButtonProps } from '@/ui/components';
import { buildDayReport } from '@/ui/lib/reports';

export interface PlayDayButtonProps {
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  block?: boolean;
  className?: string;
  label?: string;
}

/**
 * Кнопка «Прожить день»: запускает доменный playDay, сохраняет новое состояние
 * и открывает отчёт дня. Повторный клик во время запуска игнорируется.
 */
export function PlayDayButton({
  variant = 'accent',
  size = 'md',
  block = false,
  className,
  label = 'Прожить день',
}: PlayDayButtonProps) {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const openModal = useUiStore((state) => state.openModal);
  const pushToast = useUiStore((state) => state.pushToast);
  const [busy, setBusy] = useState(false);

  const handleClick = () => {
    if (!game || busy) return;
    setBusy(true);
    try {
      const after = playDay(game);
      setGame(after);
      openModal({ type: 'dayReport', report: buildDayReport(game, after) });
    } catch (error) {
      pushToast(
        error instanceof Error ? error.message : 'Не удалось прожить день. Попробуйте ещё раз.',
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      variant={variant}
      size={size}
      block={block}
      className={className}
      loading={busy}
      onClick={handleClick}
      icon={
        <span aria-hidden="true" className="btn__emoji">
          ☀️
        </span>
      }
    >
      {label}
    </Button>
  );
}
