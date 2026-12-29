import type { ReactNode } from 'react';

export interface EmptyStateProps {
  icon?: string;
  title: string;
  text?: ReactNode;
  children?: ReactNode;
}

export function EmptyState({ icon = '🫙', title, text, children }: EmptyStateProps) {
  return (
    <div className="empty">
      <span className="empty__icon" aria-hidden="true">
        {icon}
      </span>
      <p className="empty__title">{title}</p>
      {text ? <p className="empty__text">{text}</p> : null}
      {children ? <div className="empty__actions">{children}</div> : null}
    </div>
  );
}
