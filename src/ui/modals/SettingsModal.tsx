import { useRef, useState, type ChangeEvent } from 'react';
import { GAME_STATE_VERSION, INITIAL_CASH, SAVE_VERSION } from '@/domain/config';
import { createNewGame } from '@/domain/newGame';
import { parseSave, type SaveError } from '@/domain/save';
import { gameStore } from '@/game/store';
import { resetUiState, useUiStore } from '@/game/uiStore';
import { Button, Modal } from '@/ui/components';
import { cx } from '@/ui/lib/cx';
import { downloadTextFile } from '@/ui/lib/download';
import { formatDateTime, formatRub } from '@/ui/lib/format';
import { APP_VERSION } from '@/ui/lib/version';
import { makeExportFilename } from '@/game/storage';

type ImportState =
  | { filename: string; status: 'invalid'; error: SaveError }
  | {
      filename: string;
      status: 'valid';
      raw: string;
      day: number;
      cash: number;
      operations: number;
      savedAt: string;
    };

/** Настройки: статус сохранения, экспорт/импорт JSON, новая игра, версия. */
export function SettingsModal() {
  const game = gameStore((state) => state.game);
  const saveStatus = gameStore((state) => state.saveStatus);
  const exportGame = gameStore((state) => state.exportGame);
  const importGame = gameStore((state) => state.importGame);
  const startNewGame = gameStore((state) => state.startNewGame);
  const closeModal = useUiStore((state) => state.closeModal);
  const pushToast = useUiStore((state) => state.pushToast);

  const [importState, setImportState] = useState<ImportState | null>(null);
  const [newGameStage, setNewGameStage] = useState<0 | 1 | 2>(0);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const saveLabel =
    saveStatus.state === 'saved'
      ? `Сохранено${saveStatus.savedAt ? ` · ${formatDateTime(saveStatus.savedAt)}` : ''}`
      : saveStatus.state === 'unavailable'
        ? 'Хранилище недоступно — прогресс не сохраняется'
        : saveStatus.state === 'error'
          ? 'Ошибка сохранения'
          : 'Сохранений пока нет';

  const handleExport = () => {
    setNotice(null);
    const raw = exportGame();
    if (!raw) return;
    const filename = makeExportFilename();
    const downloaded = downloadTextFile(filename, raw);
    if (downloaded) {
      pushToast(`Сохранение скачано: ${filename}`, 'success');
    } else {
      setNotice(
        'Браузер не дал скачать файл. Попробуйте ещё раз или откройте игру в другом браузере.',
      );
    }
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      setImportState({
        filename: file.name,
        status: 'invalid',
        error: {
          code: 'INVALID_JSON',
          message: 'Не удалось прочитать файл. Убедитесь, что это JSON-файл сохранения.',
        },
      });
      return;
    }
    const parsed = parseSave(raw);
    if (!parsed.ok) {
      setImportState({ filename: file.name, status: 'invalid', error: parsed.error });
      return;
    }
    setImportState({
      filename: file.name,
      status: 'valid',
      raw,
      day: parsed.state.day,
      cash: parsed.state.cash,
      operations: parsed.state.operations.length,
      savedAt: parsed.savedAt,
    });
  };

  const handleImportConfirm = () => {
    if (!importState || importState.status !== 'valid') return;
    const result = importGame(importState.raw);
    if (!result.ok) {
      setImportState({
        filename: importState.filename,
        status: 'invalid',
        error: result.error,
      });
      return;
    }
    resetUiState();
    useUiStore
      .getState()
      .pushToast(`Прогресс импортирован из файла «${importState.filename}».`, 'success');
  };

  const handleNewGameFinal = () => {
    const fresh = createNewGame();
    startNewGame(fresh);
    resetUiState();
    useUiStore
      .getState()
      .pushToast('Новая игра начата: день 1, ларёк, касса 8 000 ₽. Удачной торговли!', 'success');
  };

  return (
    <Modal
      title="Настройки"
      subtitle="Сохранение прогресса и управление игрой"
      onClose={closeModal}
      size="md"
      testId="settings-modal"
      footer={
        <Button variant="secondary" onClick={closeModal}>
          Готово
        </Button>
      }
    >
      <div className="settings">
        <section className="settings__section" aria-labelledby="settings-save">
          <h3 id="settings-save" className="subtitle">
            Сохранение
          </h3>
          <p
            className={cx('save-pill', `save-pill--${saveStatus.state}`)}
            data-testid="settings-save-status"
            aria-live="polite"
          >
            <span aria-hidden="true">
              {saveStatus.state === 'saved' ? '✓' : saveStatus.state === 'idle' ? '○' : '!'}
            </span>{' '}
            {saveLabel}
          </p>
          {saveStatus.state === 'error' && saveStatus.message ? (
            <p className="form-error" role="alert">
              {saveStatus.message}
            </p>
          ) : null}
          <p className="field-hint">
            {game ? (
              <>
                День {game.day}, касса {formatRub(game.cash)}, операций {game.operations.length}
                .{' '}
              </>
            ) : null}
            Можно загрузить прогресс из файла JSON. Данные останутся в браузере.
          </p>
          <div className="settings__actions">
            <Button
              disabled={!game}
              variant="secondary"
              onClick={handleExport}
              icon={<span aria-hidden="true">⬇️</span>}
            >
              Экспортировать прогресс
            </Button>
            <Button
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
              icon={<span aria-hidden="true">⬆️</span>}
            >
              Импортировать прогресс
            </Button>
            <input
              ref={fileInputRef}
              className="visually-hidden"
              type="file"
              accept="application/json,.json"
              aria-label="Файл сохранения для импорта"
              tabIndex={-1}
              onChange={handleFile}
            />
          </div>
          {notice ? (
            <p className="form-error" role="alert">
              {notice}
            </p>
          ) : null}

          {importState ? (
            <div
              className={cx(
                'import-preview',
                importState.status === 'invalid' && 'import-preview--error',
              )}
              data-testid="import-preview"
              role={importState.status === 'invalid' ? 'alert' : 'status'}
            >
              {importState.status === 'invalid' ? (
                <>
                  <strong>Не удалось импортировать «{importState.filename}»</strong>
                  <p>{importState.error.message}</p>
                  {importState.error.details && importState.error.details.length > 0 ? (
                    <ul className="import-preview__details">
                      {importState.error.details.slice(0, 4).map((detail) => (
                        <li key={detail}>{detail}</li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="field-hint">Текущая игра не изменилась.</p>
                </>
              ) : (
                <>
                  <strong>Файл «{importState.filename}» прошёл проверку</strong>
                  <p>
                    В сохранении: день {importState.day}, касса {formatRub(importState.cash)},
                    операций {importState.operations}
                    {importState.savedAt
                      ? `, сохранено ${formatDateTime(importState.savedAt)}`
                      : ''}
                    .{game ? 'Текущая игра будет заменена.' : 'Можно продолжить игру из файла.'}
                  </p>
                  <div className="settings__actions">
                    <Button onClick={handleImportConfirm}>
                      {game ? 'Импортировать и заменить' : 'Продолжить игру'}
                    </Button>
                    <Button variant="secondary" onClick={() => setImportState(null)}>
                      Отмена
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </section>

        {game && (
          <section className="settings__section" aria-labelledby="settings-new">
            <h3 id="settings-new" className="subtitle">
              Новая игра
            </h3>
            {newGameStage === 0 ? (
              <>
                <p className="field-hint">
                  Начнёт игру заново: день 1, ларёк, касса {formatRub(INITIAL_CASH)}. Текущий
                  прогресс будет удалён.
                </p>
                <div className="settings__actions">
                  <Button variant="danger-outline" onClick={() => setNewGameStage(1)}>
                    Начать новую игру
                  </Button>
                </div>
              </>
            ) : newGameStage === 1 ? (
              <div className="import-preview import-preview--warning" role="alert">
                <strong>Начать новую игру?</strong>
                <p>
                  Текущий прогресс (день {game.day}, операций {game.operations.length}) будет
                  удалён. Если он нужен — сначала экспортируйте сохранение.
                </p>
                <div className="settings__actions">
                  <Button variant="danger" onClick={() => setNewGameStage(2)}>
                    Да, начать новую игру
                  </Button>
                  <Button variant="secondary" onClick={() => setNewGameStage(0)}>
                    Отмена
                  </Button>
                </div>
              </div>
            ) : (
              <div className="import-preview import-preview--error" role="alert">
                <strong>Точно начать новую игру?</strong>
                <p>Это действие нельзя отменить: сохранение будет перезаписано новой игрой.</p>
                <div className="settings__actions">
                  <Button variant="danger" onClick={handleNewGameFinal}>
                    Точно начать новую игру
                  </Button>
                  <Button variant="secondary" onClick={() => setNewGameStage(0)}>
                    Отмена
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        <section
          className="settings__section settings__section--about"
          aria-labelledby="settings-about"
        >
          <h3 id="settings-about" className="subtitle">
            Об игре
          </h3>
          <p className="field-hint">
            «От ларька до сети» · версия {APP_VERSION} · формат сохранения v{SAVE_VERSION} · формат
            состояния v{GAME_STATE_VERSION}. Ключ хранения — <code>ot-larka-do-seti.save.v1</code>.
            Работает офлайн, без сервера и внешних сервисов.
          </p>
        </section>
      </div>
    </Modal>
  );
}
