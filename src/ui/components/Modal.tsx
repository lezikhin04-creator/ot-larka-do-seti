import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/ui/lib/cx';
import { IconButton } from './IconButton';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      element.getAttribute('aria-hidden') !== 'true' &&
      !element.hasAttribute('hidden'),
  );
}

/**
 * Общее поведение модальных окон: портал, focus trap, закрытие по Esc,
 * блокировка прокрутки фона и возврат фокуса на элемент, открывший окно.
 */
function useDialogFocus(
  panelRef: RefObject<HTMLDivElement | null>,
  onClose: (() => void) | undefined,
  locked: boolean,
): void {
  const onCloseRef = useRef(onClose);
  const lockedRef = useRef(locked);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const body = panel.querySelector<HTMLElement>('.dialog__body');
    const preferred =
      panel.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ??
      body?.querySelector<HTMLElement>(
        'input:not([disabled],[tabindex="-1"]), select:not([disabled]), textarea:not([disabled])',
      ) ??
      getFocusable(panel)[0] ??
      panel;
    preferred.focus({ preventScroll: true });

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!lockedRef.current) {
          event.stopPropagation();
          onCloseRef.current?.();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable(panel);
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !panel.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !panel.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [panelRef]);
}

export interface ModalProps {
  title: string;
  subtitle?: string;
  onClose?: () => void;
  /** Блокирует закрытие (Esc, крестик, клик по фону), пока идёт операция. */
  locked?: boolean;
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
}

export function Modal({
  title,
  subtitle,
  onClose,
  locked = false,
  size = 'md',
  children,
  footer,
  testId = 'modal',
}: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(panelRef, onClose, locked);
  const canClose = !locked && onClose !== undefined;

  return createPortal(
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && canClose) {
          onClose?.();
        }
      }}
    >
      <div
        ref={panelRef}
        className={cx('dialog', `dialog--${size}`)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
      >
        <header className="dialog__head">
          <div className="dialog__heading">
            <h2 id={titleId} className="dialog__title">
              {title}
            </h2>
            {subtitle ? <p className="dialog__subtitle">{subtitle}</p> : null}
          </div>
          <IconButton label="Закрыть окно" onClick={() => onClose?.()} disabled={!canClose}>
            ✕
          </IconButton>
        </header>
        <div className="dialog__body">{children}</div>
        {footer ? <footer className="dialog__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}

export interface SheetProps {
  title: string;
  onClose: () => void;
  side?: 'right' | 'left';
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
}

/** Боковая выдвижная панель (справка, длинные формы); на мобильном — на весь экран. */
export function Sheet({
  title,
  onClose,
  side = 'right',
  children,
  footer,
  testId = 'sheet',
}: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(panelRef, onClose, false);

  return createPortal(
    <div
      className="overlay overlay--sheet"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        className={cx('sheet', `sheet--${side}`)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
      >
        <header className="dialog__head sheet__head">
          <h2 id={titleId} className="dialog__title">
            {title}
          </h2>
          <IconButton label="Закрыть панель" onClick={onClose}>
            ✕
          </IconButton>
        </header>
        <div className="dialog__body sheet__body">{children}</div>
        {footer ? <footer className="dialog__foot sheet__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
