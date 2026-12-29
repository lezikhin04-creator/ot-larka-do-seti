import { useDeferredValue, useMemo, useState, type FormEvent } from 'react';
import { CATEGORY_LABELS, PRODUCT_CATALOG, TIER_LABELS } from '@/domain/config';
import { getActiveStore, setActiveStore } from '@/domain/expansion';
import { setPrice } from '@/domain/prices';
import { getProductRows, type ProductRow } from '@/domain/selectors';
import type { GameState, ProductCategory, ProductId, Store } from '@/domain/types';
import type { StockStatus } from '@/domain/products';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Badge, Button, EmptyState, StatCard, StoreSwitcher } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatDecimal, formatFactor, formatRub } from '@/ui/lib/format';
import { CATEGORY_TONES, STOCK_STATUS_LABELS, STOCK_STATUS_TONES } from '@/ui/lib/labels';
import { getLowStockStoreIds } from '@/ui/lib/stores';

type StatusFilter = 'all' | StockStatus | 'soon';
type SortKey = 'name' | 'stock' | 'cost' | 'price' | 'margin' | 'factor';
type SortDir = 'asc' | 'desc';

const CATEGORIES: readonly ProductCategory[] = [
  'drinks',
  'grocery',
  'snacks',
  'dairy',
  'household',
];

const DEFAULT_SORT: Record<SortKey, SortDir> = {
  name: 'asc',
  stock: 'desc',
  cost: 'asc',
  price: 'asc',
  margin: 'desc',
  factor: 'desc',
};

const SORT_COLUMNS: readonly { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Товар' },
  { key: 'stock', label: 'Остаток' },
  { key: 'cost', label: 'Закупка' },
  { key: 'price', label: 'Ваша цена' },
  { key: 'margin', label: 'Маржа' },
  { key: 'factor', label: 'Спрос' },
];

function factorTone(factor: number): 'forest' | 'tomato' | 'neutral' {
  if (factor > 1.005) return 'forest';
  if (factor < 0.995) return 'tomato';
  return 'neutral';
}

function compareRows(a: ProductRow, b: ProductRow, key: SortKey, dir: SortDir): number {
  let diff: number;
  switch (key) {
    case 'name':
      diff = a.name.localeCompare(b.name, 'ru');
      break;
    case 'stock':
      diff = a.stock - b.stock;
      break;
    case 'cost':
      diff = a.purchasePrice - b.purchasePrice;
      break;
    case 'price':
      diff = a.price - b.price;
      break;
    case 'margin':
      diff = a.margin - b.margin;
      break;
    case 'factor':
      diff = a.demandFactor - b.demandFactor;
      break;
  }
  if (diff === 0) {
    diff = a.name.localeCompare(b.name, 'ru');
  }
  return dir === 'asc' ? diff : -diff;
}

interface PriceEditorProps {
  row: ProductRow;
  draft: string;
  error: string | null;
  onDraftChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** Inline-редактор цены: Enter — сохранить, Esc — отменить, ✓/✗ — кнопки. */
function PriceEditor({ row, draft, error, onDraftChange, onSave, onCancel }: PriceEditorProps) {
  return (
    <form
      className="price-edit"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="price-edit__row">
        <input
          className="input price-edit__input"
          autoFocus
          type="text"
          inputMode="numeric"
          aria-label={`Новая цена: ${row.name}`}
          aria-invalid={error !== null}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
          }}
        />
        <button
          type="submit"
          className="icon-btn icon-btn--sm price-edit__ok"
          aria-label={`Сохранить цену: ${row.name}`}
        >
          <span aria-hidden="true">✓</span>
        </button>
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          aria-label={`Отменить изменение цены: ${row.name}`}
          onClick={onCancel}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
    </form>
  );
}

interface ProductsScreenProps {
  state: GameState;
  store: Store;
}

function ProductsView({ state, store }: ProductsScreenProps) {
  const setGame = gameStore((store_) => store_.setGame);
  const openModal = useUiStore((ui) => ui.openModal);
  const pushToast = useUiStore((ui) => ui.pushToast);

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [category, setCategory] = useState<'all' | ProductCategory>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [editing, setEditing] = useState<{
    productId: ProductId;
    draft: string;
    error: string | null;
  } | null>(null);

  const rows = useMemo(() => getProductRows(state, store.id), [state, store.id]);

  const summary = useMemo(() => {
    let ok = 0;
    let low = 0;
    let out = 0;
    let soon = 0;
    let stockValue = 0;
    for (const row of rows) {
      if (!row.available) {
        soon += 1;
        continue;
      }
      if (row.status === 'ok') ok += 1;
      else if (row.status === 'low') low += 1;
      else out += 1;
      stockValue += row.stock * row.purchasePrice;
    }
    return { ok, low, out, soon, stockValue };
  }, [rows]);

  const visibleRows = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    const tokens = needle.split(/\s+/).filter(Boolean);
    const matched = rows.filter((row) => {
      if (tokens.length > 0) {
        const haystack =
          `${row.name} ${CATEGORY_LABELS[row.category]} ${row.category}`.toLowerCase();
        if (!tokens.every((token) => haystack.includes(token))) return false;
      }
      if (category !== 'all' && row.category !== category) return false;
      if (status === 'soon') return !row.available;
      if (!row.available) return status === 'all';
      if (status !== 'all' && row.status !== status) return false;
      return true;
    });
    const available = matched
      .filter((row) => row.available)
      .sort((a, b) => compareRows(a, b, sortKey, sortDir));
    // Недоступные на текущем этапе товары всегда в конце списка.
    const locked = matched
      .filter((row) => !row.available)
      .sort((a, b) => compareRows(a, b, sortKey, sortDir));
    return [...available, ...locked];
  }, [rows, deferredQuery, category, status, sortKey, sortDir]);

  const filtersActive = query.trim() !== '' || category !== 'all' || status !== 'all';

  const resetFilters = () => {
    setQuery('');
    setCategory('all');
    setStatus('all');
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(DEFAULT_SORT[key]);
    }
  };

  const startEdit = (row: ProductRow) => {
    setEditing({ productId: row.productId, draft: String(row.price), error: null });
  };

  const savePrice = () => {
    if (!editing) return;
    const product = PRODUCT_CATALOG[editing.productId];
    const draft = editing.draft.trim();
    if (!/^\d+$/.test(draft)) {
      setEditing({ ...editing, error: 'Укажите цену целым числом от 1 ₽ до 9 999 ₽.' });
      return;
    }
    const value = Number(draft);
    const result = setPrice(state, store.id, editing.productId, value);
    if (!result.ok) {
      setEditing({ ...editing, error: result.error.message });
      return;
    }
    if (result.value !== state) {
      setGame(result.value);
      const oldPrice = store.prices[editing.productId];
      pushToast(
        `Цена «${product.name}»: ${formatRub(oldPrice)} → ${formatRub(value)}. Новые продажи пойдут по новой цене.`,
        'success',
      );
    }
    setEditing(null);
  };

  return (
    <div className="products">
      <div className="stat-grid stat-grid--5" aria-label="Сводка по ассортименту">
        <StatCard
          label="Всего позиций"
          value={String(rows.length)}
          hint={`доступно ${rows.length - summary.soon}`}
          size="sm"
          icon="📋"
        />
        <StatCard label="В наличии" value={String(summary.ok)} tone="forest" size="sm" icon="✅" />
        <StatCard
          label="Заканчивается"
          value={String(summary.low)}
          tone="mustard"
          size="sm"
          icon="⚠️"
        />
        <StatCard
          label="Нет в наличии"
          value={String(summary.out)}
          tone="tomato"
          size="sm"
          icon="⛔"
        />
        <StatCard
          label="Стоимость остатков"
          value={formatRub(summary.stockValue)}
          hint="по закупочным ценам"
          size="sm"
          icon="🏷️"
        />
      </div>

      <div className="filters" role="search" aria-label="Поиск и фильтры товаров">
        <div className="field field--grow">
          <label className="field__label" htmlFor="products-search">
            Поиск
          </label>
          <input
            id="products-search"
            className="input"
            type="search"
            placeholder="Название или категория: вода, снеки…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="products-category">
            Категория
          </label>
          <select
            id="products-category"
            className="input"
            value={category}
            onChange={(event) => setCategory(event.target.value as 'all' | ProductCategory)}
          >
            <option value="all">Все категории</option>
            {CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {CATEGORY_LABELS[item]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="products-status">
            Статус
          </label>
          <select
            id="products-status"
            className="input"
            value={status}
            onChange={(event) => setStatus(event.target.value as StatusFilter)}
          >
            <option value="all">Все статусы</option>
            <option value="ok">В наличии</option>
            <option value="low">Заканчивается</option>
            <option value="out">Нет в наличии</option>
            <option value="soon">Скоро откроется</option>
          </select>
        </div>
        <label className="field only-mobile">
          <span className="field__label">Сортировка</span>
          <select
            className="input"
            value={sortKey + '-' + sortDir}
            onChange={(event) => {
              const value = event.target.value;
              const column = SORT_COLUMNS.find((c) => value.startsWith(c.key + '-'));
              if (column) setSortKey(column.key);
              setSortDir(value.endsWith('asc') ? 'asc' : 'desc');
            }}
          >
            {SORT_COLUMNS.flatMap((c) =>
              ['asc', 'desc'].map((direction) => (
                <option key={c.key + direction} value={c.key + '-' + direction}>
                  {c.label} {direction === 'asc' ? '↑' : '↓'}
                </option>
              )),
            )}
          </select>
        </label>
        {filtersActive ? (
          <Button variant="secondary" size="sm" className="filters__reset" onClick={resetFilters}>
            Сбросить фильтры
          </Button>
        ) : null}
      </div>

      {visibleRows.length === 0 ? (
        <EmptyState
          icon="🔍"
          title="Ничего не найдено"
          text="Попробуйте изменить поисковый запрос или сбросить фильтры."
        >
          <Button onClick={resetFilters}>Сбросить фильтры</Button>
        </EmptyState>
      ) : (
        <>
          <p className="table-count" data-testid="products-count">
            Показано товаров: {visibleRows.length} из {rows.length}
            {summary.soon > 0 ? ` · ${summary.soon} откроется на следующих этапах` : ''}
          </p>
          <div className="table-wrap" tabIndex={0}>
            <table
              className="data-table responsive-table products-table"
              data-testid="products-table"
            >
              <thead>
                <tr>
                  {SORT_COLUMNS.map((column) => {
                    const active = sortKey === column.key;
                    return (
                      <th
                        key={column.key}
                        scope="col"
                        aria-sort={
                          active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                        }
                      >
                        <button
                          type="button"
                          className={cx('th-sort', active && 'th-sort--active')}
                          onClick={() => toggleSort(column.key)}
                          aria-label={`Сортировать: ${column.label}${active ? (sortDir === 'asc' ? ' (по возрастанию)' : ' (по убыванию)') : ''}`}
                        >
                          {column.label}
                          <span className="th-sort__icon" aria-hidden="true">
                            {active ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                  <th scope="col">Действие</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const isEditing = editing?.productId === row.productId;
                  const negativeMargin = row.margin < 0;
                  return (
                    <tr
                      key={row.productId}
                      className={cx('product-row', !row.available && 'product-row--locked')}
                      data-testid={`product-row-${row.productId}`}
                    >
                      <td data-label="Товар">
                        <div className="product-cell">
                          <span className="product-cell__icon" aria-hidden="true">
                            {row.icon}
                          </span>
                          <div>
                            <strong className="product-cell__name">{row.name}</strong>
                            <div className="product-cell__meta">
                              <Badge tone={CATEGORY_TONES[row.category]}>
                                {CATEGORY_LABELS[row.category]}
                              </Badge>
                              {!row.available ? (
                                <Badge tone="neutral">🔒 Скоро откроется</Badge>
                              ) : null}
                            </div>
                            {!row.available ? (
                              <span className="product-cell__hint">
                                Откроется на этапе «{TIER_LABELS[row.tier]}»
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td data-label="Остаток">
                        {row.available ? (
                          <span className="stock-cell">
                            <strong>{row.stock} шт</strong>
                            <Badge tone={STOCK_STATUS_TONES[row.status]}>
                              {STOCK_STATUS_LABELS[row.status]}
                            </Badge>
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td data-label="Закупка">
                        {row.available ? (
                          formatRub(row.purchasePrice)
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td data-label="Ваша цена">
                        {!row.available ? (
                          <span className="muted">—</span>
                        ) : isEditing && editing ? (
                          <PriceEditor
                            row={row}
                            draft={editing.draft}
                            error={editing.error}
                            onDraftChange={(value) =>
                              setEditing({ ...editing, draft: value, error: null })
                            }
                            onSave={savePrice}
                            onCancel={() => setEditing(null)}
                          />
                        ) : (
                          <button
                            type="button"
                            className="price-btn"
                            aria-label={`Изменить цену: ${row.name}, ${formatRub(row.price)}`}
                            onClick={() => startEdit(row)}
                          >
                            <strong>{formatRub(row.price)}</strong>
                            <span aria-hidden="true" className="price-btn__pen">
                              ✎
                            </span>
                          </button>
                        )}
                      </td>
                      <td data-label="Маржа">
                        {row.available ? (
                          <span
                            className={cx('margin-cell', negativeMargin && 'margin-cell--negative')}
                          >
                            <strong>{formatRub(row.margin)}</strong>
                            <span>{formatDecimal(row.marginPercent, 1)}%</span>
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td data-label="Спрос">
                        {row.available ? (
                          <Badge tone={factorTone(row.demandFactor)}>
                            <span title="Коэффициент адаптации спроса (старт 1.00)">
                              {formatFactor(row.demandFactor)}
                            </span>
                          </Badge>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td data-label="Действие">
                        {row.available ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              openModal({
                                type: 'purchase',
                                storeId: store.id,
                                productId: row.productId,
                              })
                            }
                          >
                            Заказать
                          </Button>
                        ) : (
                          <span className="muted">🔒</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/** Экран «Товары»: активный магазин, переключатель сети и таблица ассортимента. */
export function ProductsScreen() {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  if (!game) return null;

  const store = getActiveStore(game);
  const lowStoreIds = getLowStockStoreIds(game);

  const switchTo = (storeId: string) => {
    const result = setActiveStore(game, storeId);
    if (result.ok && result.value !== game) {
      setGame(result.value);
    }
  };

  return (
    <div className="screen screen--products" data-testid="screen-products">
      <header className="screen__head">
        <div>
          <p className="eyebrow">Ассортимент</p>
          <h2 className="screen__title">Товары магазина</h2>
          <p className="screen__lead">
            Остатки, цены и маржа. Цену можно изменить прямо в таблице — она сразу повлияет на маржу
            и будущие продажи.
          </p>
        </div>
      </header>

      <StoreSwitcher
        stores={game.stores}
        activeStoreId={store.id}
        onSelect={switchTo}
        lowStoreIds={lowStoreIds}
      />

      <ProductsView key={store.id} state={game} store={store} />
    </div>
  );
}
