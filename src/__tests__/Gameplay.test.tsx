import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { createTestState, createTestStore, productMap } from '@/domain/__tests__/fixtures';
import { createNewGame } from '@/domain/newGame';
import { MemoryStorage } from '@/game/__tests__/memoryStorage';
import { gameStore } from '@/game/store';
import { resetUiState, useUiStore } from '@/game/uiStore';
import { ToastHost, TOAST_TTL_MS } from '@/ui/components/Toast';

const id = screen.getByTestId;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const game = () => gameStore.getState().game!;
const tab = (key: string) => fireEvent.click(id('nav-' + key));
const start = (state = createNewGame(7)) => {
  gameStore.getState().startNewGame(state);
  render(<App />);
};
beforeEach(() => {
  resetUiState();
  gameStore.getState().hydrate(new MemoryStorage());
});

describe('Магазин', () => {
  it('показывает пустые полки, проверяет поставку и ограничивает продажу и вывод', () => {
    start();
    expect(id('store-scene')).toHaveAttribute('data-format', 'stall');
    expect(button(/^Модернизировать/)).toBeDisabled();
    click('Оформить поставку');
    change(screen.getByLabelText('Добавить товар в заказ'), 'water');
    const qty = screen.getByRole('spinbutton');
    change(qty, '410');
    expect(id('purchase-indicator')).toHaveTextContent('Не хватает 200 ₽');
    expect(button(/^Оформить за/)).toBeDisabled();
    click('Уменьшить до доступного');
    expect(qty).toHaveValue('400');
    change(qty, '10');
    click(/^Оформить за/);
    expect(id('shelf-water')).toHaveTextContent('10 шт');
    expect(game().cash).toBe(7800);
    click('Продать');
    change(screen.getByRole('spinbutton'), '11');
    expect(id('sale-deficit')).toHaveTextContent('10 шт');
    expect(button(/^Продать за/)).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button('Забрать деньги')).toBeVisible();
    click('Забрать деньги');
    change(within(id('withdraw-modal')).getByRole('textbox'), '7801');
    expect(button('Вывести')).toBeDisabled();
    expect(game().operations).toHaveLength(1);
  });
  it('отклоняет дроби, отрицательные числа и переполнение без подмены суммы', () => {
    start();
    click('Поставка');
    change(screen.getByLabelText('Добавить товар в заказ'), 'water');
    for (const raw of ['1.5', '-2', '', '1000']) {
      change(screen.getByRole('spinbutton'), raw);
      expect(button(/^Оформить за/)).toBeDisabled();
    }
    change(screen.getByRole('spinbutton'), '2');
    expect(button(/^Оформить за/)).toBeEnabled();
    click('Отмена');
    click('Забрать деньги');
    for (const raw of ['1,5', '-7', '1e2']) {
      change(within(id('withdraw-modal')).getByRole('textbox'), raw);
      expect(button('Вывести')).toBeDisabled();
    }
    expect(game().cash).toBe(8000);
    expect(game().operations).toHaveLength(0);
  });

  it('показывает разные полки флагмана и обычного магазина', () => {
    const first = createTestStore({ format: 'network', name: 'Центр' });
    const second = createTestStore({
      id: 'store-2',
      format: 'shop',
      name: 'Юг',
      stock: productMap(4),
    });
    start(createTestState({ stores: [first, second] }));
    expect(id('store-scene')).toHaveAttribute('data-format', 'network');
    expect(id('shelf-icecream')).toHaveTextContent('0 шт');
    fireEvent.click(id('store-switch-store-2'));
    expect(id('store-scene')).toHaveAttribute('data-format', 'shop');
    expect(id('shelf-milk')).toHaveTextContent('4 шт');
    expect(screen.queryByTestId('shelf-icecream')).toBeNull();
    expect(game().activeStoreId).toBe('store-2');
  });
  it('открывает справку с экрана приветствия, возвращает фокус', () => {
    render(<App />);
    const help = button(/Справка/);
    help.focus();
    fireEvent.click(help);
    expect(id('help-drawer')).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(help).toHaveFocus();
  });
  it('сохраняет поиск, проверяет цену и позволяет отменить правку', () => {
    start();
    tab('products');
    expect(id('product-row-coffee')).toHaveTextContent('Скоро откроется');
    click(/^Сортировать: Закупка/);
    expect(id('products-table').querySelector('tbody tr')).toBe(id('product-row-water'));
    change(screen.getByLabelText('Поиск'), 'хлеб');
    expect(screen.queryByTestId('product-row-water')).toBeNull();
    click(/^Изменить цену: Хлеб/);
    const field = screen.getByLabelText('Новая цена: Хлеб');
    change(field, '0');
    click('Сохранить цену: Хлеб');
    expect(screen.getByRole('alert')).toBeVisible();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(game().stores[0]?.prices.bread).toBe(45);
    tab('store');
    tab('products');
    expect(screen.getByLabelText('Поиск')).toHaveValue('хлеб');
    click(/^Изменить цену: Хлеб/);
    change(screen.getByLabelText('Новая цена: Хлеб'), '66');
    click('Сохранить цену: Хлеб');
    expect(game().stores[0]?.prices.bread).toBe(66);
    expect(id('product-row-bread')).toHaveTextContent('41 ₽');
  });
  it('создаёт, отключает и удаляет правило без потери истории', () => {
    start();
    tab('automation');
    click('Новое правило');
    click('Добавить правило');
    expect(game().rules).toHaveLength(1);
    tab('store');
    click('Прожить день');
    expect(id('day-report')).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(id('scene-queue')).toBeVisible();
    tab('automation');
    expect(id('automation-log-table')).toHaveTextContent('Сработало');
    fireEvent.click(screen.getByRole('switch'));
    expect(game().rules[0]?.enabled).toBe(false);
    click('Удалить');
    click('Удалить правило');
    expect(game().rules).toHaveLength(0);
    expect(game().automationEvents).toHaveLength(1);
  });
});

describe('Уведомления', () => {
  afterEach(() => vi.useRealTimers());
  it('убирает каждое уведомление в свой срок', () => {
    vi.useFakeTimers();
    const { pushToast } = useUiStore.getState();
    pushToast('Первое');
    render(<ToastHost />);
    act(() => {
      vi.advanceTimersByTime(1000);
      pushToast('Второе');
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_TTL_MS - 1000);
    });
    expect(screen.queryByText('Первое')).toBeNull();
    expect(screen.getByText('Второе')).toBeVisible();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('Второе')).toBeNull();
  });
});
