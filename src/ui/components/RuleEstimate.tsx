import { formatRub } from '@/ui/lib/format';
import type { AutomationRule } from '@/domain/types';

interface RuleEstimateProps extends Pick<AutomationRule, 'threshold' | 'targetStock' | 'enabled'> {
  stock: number;
  unitCost: number;
  cash: number;
}

// Предварительная оценка одной закупки. Утром более ранние правила могут изменить кассу.
export function RuleEstimate({
  stock,
  unitCost,
  cash,
  enabled,
  threshold,
  targetStock,
}: RuleEstimateProps) {
  if (!enabled) return <>Правило выключено. Чтобы возобновить закупки, включите его.</>;
  if (stock > threshold) {
    const qty = targetStock - threshold;
    return (
      <>
        На полке {stock} шт. Пока запас выше порога, заказа не будет. При остатке {threshold} шт
        потребуется{' '}
        <strong>
          {qty} шт на {formatRub(qty * unitCost)}
        </strong>
        . Если останется меньше, заказ будет больше.
      </>
    );
  }
  const qty = targetStock - stock;
  const cost = qty * unitCost;
  return (
    <>
      На полке {stock} шт. Для пополнения нужно{' '}
      <strong>
        {qty} шт на {formatRub(cost)}
      </strong>
      . В кассе {formatRub(cash)}.{' '}
      {cost > cash ? (
        <span className="text-danger">
          Не хватает {formatRub(cost - cash)}. Если денег не хватит утром, магазин пропустит весь
          заказ.
        </span>
      ) : (
        <span className="text-ok">Сейчас денег хватает.</span>
      )}
    </>
  );
}
