'use client';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { coachMessage } from './model';
export function CoachDocumentPreview({ userId }: { userId: string }) {
  const { text, locale } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null),
    controller = useRef<AbortController | null>(null),
    currentUrl = useRef<string | null>(null);
  const [document, setDocument] = useState<{ url: string; mime: string } | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const path = `/api/v1/coach/profiles/${userId}/document`;
  function release() {
    controller.current?.abort();
    if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    currentUrl.current = null;
    setDocument(null);
    setLoading(false);
  }
  useEffect(
    () => () => {
      controller.current?.abort();
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
    },
    [],
  );
  async function open() {
    release();
    const request = new AbortController();
    controller.current = request;
    setError('');
    setLoading(true);
    dialog.current?.showModal();
    try {
      const response = await fetch(path, { cache: 'no-store', signal: request.signal });
      if (!response.ok) {
        let message = 'DOCUMENT_NOT_FOUND';
        try {
          message = (await response.json()).message ?? message;
        } catch {}
        throw new Error(message);
      }
      const blob = await response.blob();
      if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(blob.type))
        throw new Error('DOCUMENT_INVALID');
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      currentUrl.current = url;
      setDocument({ url, mime: blob.type });
    } catch (e) {
      if (!request.signal.aborted) setError(coachMessage(e, locale === 'kk'));
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  return (
    <>
      <div className="coach-actions">
        <button className="solid-button" onClick={() => void open()}>
          {text('Посмотреть удостоверение', 'Куәлікті көру')}
        </button>
        <a href={path}>{text('Скачать', 'Жүктеу')}</a>
      </div>
      <dialog
        ref={dialog}
        className="coach-document-dialog"
        onClose={release}
        aria-label={text('Удостоверение тренера', 'Жаттықтырушы куәлігі')}
      >
        <header>
          <h2>{text('Удостоверение тренера', 'Жаттықтырушы куәлігі')}</h2>
          <button onClick={() => dialog.current?.close()}>{text('Закрыть', 'Жабу')}</button>
        </header>
        {loading && <p role="status">{text('Загружаем документ…', 'Құжат жүктелуде…')}</p>}
        {error && (
          <p className="error-box" role="alert">
            {error}
          </p>
        )}
        {document &&
          (document.mime.startsWith('image/') ? (
            <img src={document.url} alt={text('Удостоверение тренера', 'Жаттықтырушы куәлігі')} />
          ) : (
            <>
              <iframe
                sandbox=""
                src={document.url}
                title={text('Удостоверение PDF', 'PDF куәлік')}
              />
              <p>
                <a href={path}>
                  {text(
                    'Если PDF не отображается, скачайте файл',
                    'PDF көрінбесе, файлды жүктеңіз',
                  )}
                </a>
              </p>
            </>
          ))}
      </dialog>
    </>
  );
}
