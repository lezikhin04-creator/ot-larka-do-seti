import { useId, useState } from 'react';

export interface HintProps {
  text: string;
  label?: string;
}

/** Кнопка «?» с всплывающей подсказкой; открывается кликом и с клавиатуры. */
export function Hint({ text, label = 'Подсказка' }: HintProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="hint">
      <button
        type="button"
        className="hint__btn"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={id}
        onClick={() => setOpen((value) => !value)}
      >
        ?
      </button>
      <span id={id} role="tooltip" className="hint__bubble" hidden={!open}>
        {text}
      </span>
    </span>
  );
}
