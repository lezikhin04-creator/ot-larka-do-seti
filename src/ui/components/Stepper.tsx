import { useState } from 'react';
import { cx } from '@/ui/lib/cx';

export interface StepperProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  onInvalidChange: (invalid: boolean) => void;
  /** Доступное имя поля (например, «Количество»). */
  label: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  suffix?: string;
  id?: string;
}

/**
 * Числовое поле со степпером: кнопки −/+ и ручной ввод.
 * Пока ввод некорректен, родитель блокирует подтверждение формы.
 */
export function Stepper({
  value,
  min = 0,
  max = 999,
  step = 1,
  onChange,
  onInvalidChange,
  label,
  disabled = false,
  size = 'md',
  suffix = 'шт',
  id,
}: StepperProps) {
  const [text, setText] = useState(String(value));
  const [prevValue, setPrevValue] = useState(value);

  // Если значение изменили снаружи (кнопки −/+, сброс формы), подтягиваем текст поля.
  if (prevValue !== value) {
    setPrevValue(value);
    setText(String(value));
  }

  const clamp = (candidate: number) => Math.min(max, Math.max(min, candidate));

  const apply = (candidate: number) => {
    const clamped = clamp(candidate);
    setText(String(clamped));
    onInvalidChange(false);
    if (clamped !== value) {
      onChange(clamped);
    }
  };

  const isValid = (raw: string) => /^\d+$/.test(raw) && Number(raw) >= min && Number(raw) <= max;
  const invalid = !isValid(text);
  const handleText = (raw: string) => {
    setText(raw);
    const valid = isValid(raw);
    onInvalidChange(!valid);
    if (valid && Number(raw) !== value) onChange(Number(raw));
  };

  return (
    <>
      <div className={cx('stepper', `stepper--${size}`, disabled && 'stepper--disabled')}>
        <button
          type="button"
          className="stepper__btn"
          aria-label={`${label}: уменьшить`}
          onClick={() => apply(value - step)}
          disabled={disabled || value <= min}
        >
          −
        </button>
        <input
          id={id}
          className="stepper__input"
          type="text"
          inputMode="numeric"
          role="spinbutton"
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          value={text}
          onChange={(event) => handleText(event.target.value)}
          aria-invalid={invalid}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              apply(value + (event.key === 'ArrowUp' ? step : -step));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (!invalid) apply(Number(text));
            }
          }}
          disabled={disabled}
        />
        {suffix ? (
          <span className="stepper__suffix" aria-hidden="true">
            {suffix}
          </span>
        ) : null}
        <button
          type="button"
          className="stepper__btn"
          aria-label={`${label}: увеличить`}
          onClick={() => apply(value + step)}
          disabled={disabled || value >= max}
        >
          +
        </button>
      </div>
      {invalid && (
        <span className="field-error" role="alert">
          Введите целое число от {min} до {max}.
        </span>
      )}
    </>
  );
}
