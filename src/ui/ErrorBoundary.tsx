import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/ui/components';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Ловит ошибки рендера, чтобы вместо белого экрана показать понятное сообщение.
 * Прогресс к этому моменту уже сохранён в localStorage после последнего действия —
 * поэтому предлагаем попробовать снова или перезагрузить страницу, не стирая игру.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Подробности остаются в консоли браузера для отладки, без отправки куда-либо.
    console.error('Ошибка интерфейса:', error, info.componentStack);
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    return (
      <div className="crash" role="alert" data-testid="error-boundary">
        <div className="crash__card">
          <span className="crash__icon" aria-hidden="true">
            🛠️
          </span>
          <h1 className="crash__title">Что-то пошло не так</h1>
          <p className="crash__text">
            Интерфейс столкнулся с непредвиденной ошибкой. Прогресс игры сохранён в браузере — он не
            потерян. Попробуйте вернуться к игре или перезагрузите страницу.
          </p>
          <p className="crash__detail">
            <code>{error.message}</code>
          </p>
          <div className="crash__actions">
            <Button onClick={this.handleRetry}>Вернуться к игре</Button>
            <Button variant="secondary" onClick={() => window.location.reload()}>
              Перезагрузить страницу
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
