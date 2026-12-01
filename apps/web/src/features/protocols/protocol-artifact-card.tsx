'use client';
import type { ReactNode } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import type { ProtocolArtifact } from './protocol-model';
import { protocolLabels } from './protocol-labels';
import { ProtocolPreview } from './protocol-preview';
export function ProtocolArtifactCard({
  artifact,
  guest = false,
  children,
}: {
  artifact: ProtocolArtifact;
  guest?: boolean;
  children?: ReactNode;
}) {
  const { text, locale } = useLanguage();
  return (
    <article className="protocol-artifact">
      <div className="protocol-artifact-title">
        <div>
          <h3>{text(...protocolLabels[artifact.kind])}</h3>
          <span>
            {artifact.lang === 'kk' ? 'Қазақша' : 'Русский'} · {text('Версия', 'Нұсқа')}{' '}
            {artifact.version}
          </span>
        </div>
        <span className={`protocol-badge ${artifact.publishedAt ? 'is-published' : ''}`}>
          {artifact.publishedAt ? text('Опубликован', 'Жарияланған') : text('Черновик', 'Жоба')}
        </span>
      </div>
      <p className="protocol-artifact-date">
        {new Date(artifact.createdAt).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU')} ·{' '}
        {Math.ceil(artifact.byteSize / 1024)} KB · {artifact.source.categories.length}{' '}
        {text('категорий', 'санат')}
      </p>
      {!artifact.sourceCurrent && (
        <p className="protocol-archive" role="status">
          {text(
            'Данные изменились. Это архивная версия.',
            'Деректер өзгерген. Бұл — мұрағаттық нұсқа.',
          )}
        </p>
      )}
      <div className="protocol-artifact-actions">
        <ProtocolPreview artifact={artifact} guest={guest} />
        <a
          className="solid-link"
          href={`/api/v1${guest ? '/public' : ''}/tournaments/${artifact.tournamentId}/protocols/${artifact.id}.pdf`}
        >
          {text('Скачать PDF', 'PDF жүктеу')}
        </a>
        {children}
      </div>
      <details className="protocol-file-details">
        <summary>{text('Состав и сведения о файле', 'Құрам және файл туралы мәліметтер')}</summary>
        <p>
          {artifact.scope === 'ALL'
            ? text('Все категории на момент создания', 'Жасалған кездегі барлық санаттар')
            : text('Выбранные категории', 'Таңдалған санаттар')}
        </p>
        <ul>
          {artifact.source.categories.map((category) => (
            <li key={category.id}>{category.name}</li>
          ))}
        </ul>
        <p>
          {text(
            'Файл сохраняет данные на момент создания.',
            'Файл жасалған кездегі деректерді сақтайды.',
          )}
        </p>
        <small>SHA-256</small>
        <code>{artifact.sha256}</code>
      </details>
    </article>
  );
}
