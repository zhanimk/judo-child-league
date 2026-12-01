'use client';
import { useId, useRef, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import type { ProtocolArtifact } from './protocol-model';
import { protocolLabels } from './protocol-labels';
export function ProtocolPreview({
  artifact,
  guest = false,
}: {
  artifact: ProtocolArtifact;
  guest?: boolean;
}) {
  const { text } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  const url = `/api/v1${guest ? '/public' : ''}/tournaments/${artifact.tournamentId}/protocols/${artifact.id}.pdf?preview=1`;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        {text('Предпросмотр', 'Алдын ала қарау')}
      </button>
      <dialog
        className="protocol-preview"
        ref={dialog}
        aria-labelledby={title}
        onClose={() => setOpen(false)}
      >
        <header>
          <div>
            <h2 id={title}>
              {text(...protocolLabels[artifact.kind])} · {artifact.lang.toUpperCase()}
            </h2>
            <span>
              {text('Версия', 'Нұсқа')} {artifact.version}
            </span>
          </div>
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>
            {text('Закрыть', 'Жабу')} ×
          </button>
        </header>
        <p>
          <a href={url} target="_blank" rel="noopener noreferrer">
            {text('Открыть в новой вкладке', 'Жаңа қойындыда ашу')} ↗
          </a>
        </p>
        {open && (
          <iframe
            src={url}
            title={`${text('Предпросмотр PDF', 'PDF алдын ала қарау')}: ${text(...protocolLabels[artifact.kind])}`}
          />
        )}
        <small>
          {text(
            'Если браузер не показывает PDF, откройте его в новой вкладке или скачайте файл.',
            'Браузер PDF көрсетпесе, жаңа қойындыда ашыңыз немесе файлды жүктеңіз.',
          )}
        </small>
      </dialog>
    </>
  );
}
