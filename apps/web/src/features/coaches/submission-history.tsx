'use client';
import { useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { request } from '../tournaments/api';
import { coachMessage, type Quote, type ApplicationRow } from './model';
type Submission = {
  id: string;
  revision: number;
  rows: ApplicationRow[];
  conditions: Quote;
  responsibility: {
    signerName: string;
    acceptedAt: string;
    basis: string;
    method: string;
    coachName?: string;
    clubName?: string;
  };
  identityMime: string | null;
  paymentReceiptMime?: string | null;
};
export function SubmissionHistory({ applicationId }: { applicationId: string }) {
  const { text, locale } = useLanguage();
  const [versions, setVersions] = useState<Submission[]>([]),
    [error, setError] = useState('');
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open)
          void request<Submission[]>(`/coach/applications/${applicationId}/submissions`)
            .then(setVersions)
            .catch((err) => setError(coachMessage(err, locale === 'kk')));
      }}
    >
      <summary>{text('История отправок и соглашений', 'Жіберулер мен келісімдер тарихы')}</summary>
      {error && <p role="alert">{error}</p>}
      {versions.map((s) => (
        <section key={s.id}>
          <h4>
            {text('Версия', 'Нұсқа')} {s.revision} · {s.rows.length}{' '}
            {text('участников', 'қатысушы')}
          </h4>
          <p>
            {s.responsibility.coachName} · {s.responsibility.clubName}
          </p>
          <p>
            {s.conditions.amountTenge} ₸ · {s.conditions.recipient}
          </p>
          <div className="coach-agreement">{s.conditions.agreement}</div>
          <p>
            {s.responsibility.signerName} ·{' '}
            {new Date(s.responsibility.acceptedAt).toLocaleString(
              locale === 'kk' ? 'kk-KZ' : 'ru-RU',
            )}{' '}
            · {s.responsibility.basis}
          </p>
          {s.identityMime && (
            <a href={`/api/v1/coach/applications/${applicationId}/submissions/${s.id}/document`}>
              {text('Удостоверение при этой отправке', 'Осы жіберу кезіндегі куәлік')}
            </a>
          )}
          {s.paymentReceiptMime && (
            <p>
              <a
                href={`/api/v1/coach/applications/${applicationId}/submissions/${s.id}/payment-receipt`}
              >
                {text('Чек при этой отправке', 'Осы жіберу кезіндегі түбіртек')}
              </a>
            </p>
          )}
        </section>
      ))}
    </details>
  );
}
