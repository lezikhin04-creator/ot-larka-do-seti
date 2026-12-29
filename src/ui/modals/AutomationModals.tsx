import { useMemo, useRef, useState } from 'react';
import { addRule, removeRule, updateRule } from '@/domain/automation';
import { getRuleSlots, STAGE_LABELS } from '@/domain/capabilities';
import { AUTOMATION_LIMITS, PRODUCT_CATALOG, validateAutomationRange } from '@/domain/config';
import { getBusinessStage } from '@/domain/capabilities';
import { getActiveStore } from '@/domain/expansion';
import { getStore } from '@/domain/operations';
import { getAvailableProducts } from '@/domain/products';
import type { ProductId } from '@/domain/types';
import { gameStore } from '@/game/store';
import { useUiStore } from '@/game/uiStore';
import { Button, Modal, Stepper } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { formatRub } from '@/ui/lib/format';

export interface RuleFormModalProps {
  /** Если передан — редактирование существующего правила. */
  ruleId?: string;
}

const DEFAULT_THRESHOLD = 5;
const DEFAULT_TARGET = 20;

/** Форма правила автоматизации с живым предпросмотром и валидацией диапазонов. */
export function RuleFormModal({ ruleId }: RuleFormModalProps) {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const pushToast = useUiStore((state) => state.pushToast);

  const isEdit = ruleId !== undefined;
  const existing =
    ruleId !== undefined ? game?.rules.find((rule) => rule.id === ruleId) : undefined;

  const [storeId, setStoreId] = useState<string>(() => {
    if (!game) return '';
    return existing?.storeId ?? getActiveStore(game).id;
  });
  const firstProductFor = (initialStoreId: string, preferred?: ProductId): ProductId => {
    if (!game) return 'water';
    const store = getStore(game, initialStoreId);
    const products = store ? getAvailableProducts(store.format) : [];
    const preferredProduct = products.find((product) => product.id === preferred);
    return (preferredProduct ?? products[0])?.id ?? 'water';
  };
  const [productId, setProductId] = useState<ProductId>(() =>
    firstProductFor(
      existing?.storeId ?? (game ? getActiveStore(game).id : ''),
      existing?.productId,
    ),
  );
  const [badThreshold, setBadThreshold] = useState(false);
  const [badTarget, setBadTarget] = useState(false);
  const [threshold, setThreshold] = useState(existing?.threshold ?? DEFAULT_THRESHOLD);
  const [targetStock, setTargetStock] = useState(existing?.targetStock ?? DEFAULT_TARGET);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  const store = game ? getStore(game, storeId) : undefined;
  const products = useMemo(() => (store ? getAvailableProducts(store.format) : []), [store]);
  const product = PRODUCT_CATALOG[productId];

  if (!game) return null;

  if (isEdit && !existing) {
    return (
      <Modal title="Правило не найдено" onClose={closeModal} size="md">
        <p className="form-error" role="alert">
          Правило автоматизации не найдено — возможно, оно уже удалено.
        </p>
        <Button onClick={closeModal}>Закрыть</Button>
      </Modal>
    );
  }

  const slots = getRuleSlots(game);
  const stageLabel = STAGE_LABELS[getBusinessStage(game)];
  const slotsFull = !isEdit && game.rules.length >= slots;
  const range = validateAutomationRange(threshold, targetStock);
  const shownError = error ?? (range.ok ? null : range.message);

  const stockNow = store && product ? (store.stock[product.id] ?? 0) : 0;
  const qty = product ? Math.max(0, targetStock - stockNow) : 0;
  const cost = product ? qty * product.cost : 0;
  const cash = game.cash;
  const enoughCash = cash >= cost;
  const willTrigger = stockNow <= threshold;

  const handleSubmit = () => {
    if (pendingRef.current || badThreshold || badTarget || !range.ok || slotsFull) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = isEdit
        ? updateRule(game, ruleId, { storeId, productId, threshold, targetStock })
        : addRule(game, { storeId, productId, threshold, targetStock });
      if (!result.ok) {
        setError(result.error.message);
        pushToast(result.error.message, 'error');
        return;
      }
      setGame(result.value.state);
      pushToast(
        isEdit
          ? `Правило для «${product?.name ?? 'товара'}» сохранено.`
          : `Правило создано: «${product?.name ?? 'товар'}» — если остаток ≤ ${threshold}, заказать до ${targetStock}.`,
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
      <Button
        onClick={handleSubmit}
        disabled={badThreshold || badTarget || !range.ok || slotsFull || pending}
        loading={pending}
      >
        {isEdit ? 'Сохранить изменения' : 'Добавить правило'}
      </Button>
    </>
  );

  return (
    <Modal
      title={isEdit ? 'Изменить правило' : 'Новое правило автоматизации'}
      subtitle="Правила проверяются утром каждого нового дня, до продаж"
      onClose={closeModal}
      locked={pending}
      size="md"
      footer={footer}
      testId="rule-form"
    >
      <div className="form-grid">
        {slotsFull ? (
          <p className="form-error" role="alert">
            На этапе «{stageLabel}» занято {game.rules.length} из {slots} мест. Удалите одно из
            правил, чтобы освободить место.
          </p>
        ) : null}

        <div className="form-row">
          <div className="field">
            <label className="field__label" htmlFor="rule-store">
              Магазин
            </label>
            <select
              id="rule-store"
              className="input"
              data-autofocus
              value={storeId}
              disabled={pending}
              onChange={(event) => {
                const nextStoreId = event.target.value;
                setStoreId(nextStoreId);
                setError(null);
                setProductId((current) => firstProductFor(nextStoreId, current));
              }}
            >
              {game.stores.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="rule-product">
              Товар
            </label>
            <select
              id="rule-product"
              className="input"
              value={productId}
              disabled={pending || products.length === 0}
              onChange={(event) => {
                setProductId(event.target.value as ProductId);
                setError(null);
              }}
            >
              {products.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.icon} {candidate.name} · закупка {formatRub(candidate.cost)} · на полке{' '}
                  {store?.stock[candidate.id] ?? 0} шт
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-row">
          <div className="field">
            <span className="field__label">Порог: остаток ≤</span>
            <Stepper
              onInvalidChange={setBadThreshold}
              label="Порог срабатывания"
              value={threshold}
              min={AUTOMATION_LIMITS.minThreshold}
              max={AUTOMATION_LIMITS.maxTargetStock - 1}
              onChange={(value) => {
                setThreshold(value);
                setError(null);
              }}
              disabled={pending}
            />
            <span className="field-hint">Когда остаток опустится до этого числа или ниже.</span>
          </div>

          <div className="field">
            <span className="field__label">Заказать до остатка</span>
            <Stepper
              onInvalidChange={setBadTarget}
              label="Целевой остаток"
              value={targetStock}
              min={AUTOMATION_LIMITS.minTargetStock}
              max={AUTOMATION_LIMITS.maxTargetStock}
              onChange={(value) => {
                setTargetStock(value);
                setError(null);
              }}
              disabled={pending}
            />
            <span className="field-hint">
              Докупить столько, чтобы на полке стало {targetStock} шт. Порог должен быть меньше
              цели.
            </span>
          </div>
        </div>

        <div className="rule-preview" data-testid="rule-preview" aria-live="polite">
          <h3 className="subtitle">Что будет при следующем дне</h3>
          {product ? (
            <>
              <p className="rule-preview__condition">
                Если остаток «{product.name}» ≤ <strong>{threshold}</strong> → заказать до{' '}
                <strong>{targetStock}</strong> шт.
              </p>
              <p className="rule-preview__text">
                Сейчас на складе {stockNow} шт.{' '}
                {qty === 0 ? (
                  <>Заказ не потребуется: остаток уже не меньше целевого.</>
                ) : willTrigger ? (
                  <>
                    Условие выполнено — правило сработает при следующем дне: заказ{' '}
                    <strong>
                      {qty} шт на {formatRub(cost)}
                    </strong>
                    .{' '}
                  </>
                ) : (
                  <>
                    Условие пока не выполнено. Когда остаток опустится до {threshold} шт или ниже,
                    правило закажет{' '}
                    <strong>
                      {qty} шт на {formatRub(cost)}
                    </strong>
                    .{' '}
                  </>
                )}
                {qty > 0 ? (
                  <span
                    className={cx(
                      'rule-preview__cash',
                      enoughCash ? 'rule-preview__cash--ok' : 'rule-preview__cash--short',
                    )}
                  >
                    В кассе {formatRub(cash)} —{' '}
                    {enoughCash ? 'хватит' : `не хватит ${formatRub(cost - cash)}`}.
                  </span>
                ) : null}
              </p>
              {qty > 0 && !enoughCash ? (
                <p className="rule-preview__note">
                  Если денег не хватит, заказ не создастся: правило запишет пропуск с нехваткой, а
                  касса и остатки не изменятся.
                </p>
              ) : null}
            </>
          ) : (
            <p className="muted">Выберите товар, чтобы увидеть расчёт.</p>
          )}
        </div>

        {shownError ? (
          <p className="form-error" role="alert">
            {shownError}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export interface DeleteRuleModalProps {
  ruleId: string;
}

/** Подтверждение удаления правила: прошлые операции и события остаются. */
export function DeleteRuleModal({ ruleId }: DeleteRuleModalProps) {
  const game = gameStore((state) => state.game);
  const setGame = gameStore((state) => state.setGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const pushToast = useUiStore((state) => state.pushToast);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);

  if (!game) return null;
  const rule = game.rules.find((candidate) => candidate.id === ruleId);
  if (!rule) {
    return (
      <Modal title="Правило не найдено" onClose={closeModal} size="sm">
        <p className="form-error" role="alert">
          Возможно, правило уже удалено.
        </p>
        <Button onClick={closeModal}>Закрыть</Button>
      </Modal>
    );
  }

  const product = PRODUCT_CATALOG[rule.productId];
  const store = getStore(game, rule.storeId);

  const handleDelete = () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    try {
      const result = removeRule(game, ruleId);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setGame(result.value.state);
      pushToast(
        `Правило для «${product.name}» удалено. Прошлые операции и события сохранены.`,
        'success',
      );
      closeModal();
    } finally {
      pendingRef.current = false;
    }
  };

  return (
    <Modal
      title="Удалить правило?"
      onClose={closeModal}
      size="sm"
      testId="delete-rule"
      footer={
        <>
          <Button variant="secondary" onClick={closeModal}>
            Отмена
          </Button>
          <Button variant="danger" onClick={handleDelete}>
            Удалить правило
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <p>
          Правило «{product.icon} {product.name}» в магазине «{store?.name ?? rule.storeId}»:{' '}
          <strong>
            если остаток ≤ {rule.threshold} → заказать до {rule.targetStock}
          </strong>
          .
        </p>
        <p className="field-hint">
          Магазин перестанет заказывать товар по этому правилу. Созданные им операции и события
          автоматизации останутся в журналах.
        </p>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
