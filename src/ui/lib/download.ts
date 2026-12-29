/**
 * Скачивание текстового файла средствами браузера (без сервера).
 * В тестовом окружении (jsdom) URL.createObjectURL может отсутствовать —
 * функция тогда возвращает false, а вызывающий код показывает понятное сообщение.
 */
export function downloadTextFile(
  filename: string,
  content: string,
  mime = 'application/json',
): boolean {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
