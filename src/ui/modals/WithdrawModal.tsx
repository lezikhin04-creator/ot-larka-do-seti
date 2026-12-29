import { useRef, useState } from 'react';
import { withdraw } from '@/domain/withdrawals';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button, Modal } from '@/ui/components';
import { formatRub } from '@/ui/lib/format';

type QuickKey = 'quarter' | 'half' | 'max';

/** Вывод денег владельцу: сумма, быстрые доли 25% / 50% / максимум, проверка. */
export function WithdrawModal() {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const pushToast = useUiStore((state) => state.pushToast);

  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  if (!game) return null;

  const cash = game.cash;
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  const validationError =
    text === ''
      ? null
      : !Number.isFinite(parsed) || parsed < 1
        ? 'Сумма должна быть целым числом рублей больше 0.'
        : parsed > cash
          ? `В кассе только ${formatRub(cash)} — нельзя вывести больше.`
          : null;
  const canSubmit =
    Number.isFinite(parsed) &&
    parsed >= 1 &&
    parsed <= cash &&
    validationError === null &&
    !pending;
  const shownError = error ?? validationError;

  const quick: { key: QuickKey; label: string; value: number }[] = [
    { key: 'quarter', label: '25%', value: Math.floor(cash * 0.25) },
    { key: 'half', label: '50%', value: Math.floor(cash * 0.5) },
    { key: 'max', label: 'Максимум', value: cash },
  ];

  const handleSubmit = () => {
    if (pendingRef.current || !canSubmit) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = withdraw(game, parsed);
      if (!result.ok) {
        setError(result.error.message);
        pushToast(result.error.message, 'error');
        return;
      }
      setGame(result.value.state);
      pushToast(
        `${formatRub(result.value.operation.amount)} переведены владельцу. В кассе осталось ${formatRub(result.value.state.cash)}.`,
        'success',
      );
      closeModal();
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };

  const footer = (
    <>
      <Button variant="secondary" onClick={closeModal} disabled={pending}>
        Отмена
      </Button>
      <Button onClick={handleSubmit} disabled={!canSubmit} loading={pending}>
        {canSubmit ? `Вывести ${formatRub(parsed)}` : 'Вывести'}
      </Button>
    </>
  );

  return (
    <Modal
      title="Забрать деньги владельцу"
      subtitle="Из кассы бизнеса в карман владельца"
      onClose={closeModal}
      locked={pending}
      size="sm"
      footer={footer}
      testId="withdraw-modal"
    >
      <div className="form-grid">
        <div className="field">
          <label className="field__label" htmlFor="withdraw-amount">
            Сумма вывода, ₽
          </label>
          <input
            id="withdraw-amount"
            className="input"
            data-autofocus
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="Например, 2000"
            value={text}
            disabled={pending}
            aria-invalid={shownError !== null}
            aria-describedby={shownError ? 'withdraw-error' : 'withdraw-note'}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                handleSubmit();
              }
            }}
          />
        </div>

        <div className="quick-row" role="group" aria-label="Быстрый выбор суммы">
          {quick.map((item) => (
            <button
              key={item.key}
              type="button"
              className="chip-btn"
              disabled={pending || item.value < 1}
              onClick={() => {
                setText(String(item.value));
                setError(null);
              }}
            >
              {item.label}
              {item.key !== 'max' ? ` · ${formatRub(item.value)}` : ''}
            </button>
          ))}
        </div>

        {shownError ? (
          <p id="withdraw-error" className="form-error" role="alert">
            {shownError}
          </p>
        ) : null}

        <div className="money-check money-check--idle" id="withdraw-note">
          <div className="money-check__head">
            <span>В кассе: {formatRub(cash)}</span>
            <span>У владельца: {formatRub(game.ownerWithdrawn)}</span>
          </div>
          <p className="money-check__text">
            Сумма перейдёт из кассы на счёт «У владельца». Вывод не меняет расходы и операционный
            результат. Оставьте деньги для новых закупок.
          </p>
        </div>
      </div>
    </Modal>
  );
}
