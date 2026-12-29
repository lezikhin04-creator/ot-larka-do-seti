import { useEffect } from 'react';
import { useUiStore, type ToastItem } from '@/game/uiStore';

/** Сколько миллисекунд тост остаётся на экране. */
export const TOAST_TTL_MS = 4500;

/** Очередь тостов с авто-скрытием и вежливым aria-live. */
export function ToastHost() {
  const toasts = useUiStore((state) => state.toasts);
  return (
    <div className="toasts" role="region" aria-label="Уведомления" aria-live="polite">
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

// У каждого сообщения свой таймер. Новое событие не продлевает старые.
function Toast({ toast }: { toast: ToastItem }) {
  const dismissToast = useUiStore((state) => state.dismissToast);
  useEffect(() => {
    const timer = window.setTimeout(() => dismissToast(toast.id), TOAST_TTL_MS);
    return () => window.clearTimeout(timer);
  }, [dismissToast, toast.id]);
  return (
    <div className={`toast toast--${toast.tone}`} role="status">
      <span className="toast__icon" aria-hidden="true">
        {toast.tone === 'success' ? '✓' : toast.tone === 'error' ? '!' : 'ℹ'}
      </span>
      <span className="toast__text">{toast.message}</span>
      <button
        type="button"
        className="toast__close"
        aria-label="Закрыть уведомление"
        onClick={() => dismissToast(toast.id)}
      >
        <span aria-hidden="true">✕</span>
      </button>
    </div>
  );
}
