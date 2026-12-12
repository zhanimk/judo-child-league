'use client';
import { useEffect, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import type { Application } from './model';
import { paymentRequestLabel } from './notification-model';
type Send = (path: string, payload: { id: string; [key: string]: unknown }) => Promise<void>;
export function AdminPaymentRequests({
  application: a,
  disabled,
  send,
}: {
  application: Application;
  disabled: boolean;
  send: Send;
}) {
  const { text, locale } = useLanguage();
  const [note, setNote] = useState(''),
    [reference, setReference] = useState(''),
    [verified, setVerified] = useState(false);
  const active = (a.paymentRequests ?? []).find(
    (r) => r.status === 'REQUESTED' || r.status === 'CHECKING',
  );
  const due = Math.max(0, (a.conditions?.amountTenge ?? 0) - (a.paidAmount ?? 0));
  useEffect(() => {
    setVerified(false);
    setReference('');
  }, [a.revision]);
  const base = `/coach/applications/${a.id}`;
  const command = (suffix: string, data: Record<string, unknown>) =>
    send(base + suffix, { id: crypto.randomUUID(), expectedRevision: a.revision, ...data });
  return (
    <section className="coach-payment-history">
      {a.source === 'COACH' && a.status === 'SUBMITTED' && !!a.paidAmount && due > 0 && !active && (
        <div className="coach-payment-request">
          <h3>{text('Доплата только по запросу', 'Қосымша төлем тек сұрау бойынша')}</h3>
          <p>
            {text('Подтверждено', 'Расталды')}: {a.paidAmount} ₸ ·{' '}
            {text('К доплате', 'Қосымша төлеу')}: <strong>{due} ₸</strong>
          </p>
          <label>
            {text('Сообщение тренеру (необязательно)', 'Жаттықтырушыға хабарлама (міндетті емес)')}
            <textarea
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={disabled}
            />
          </label>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void command('/payment-requests', { note })}
          >
            {text('Запросить доплату', 'Қосымша төлем сұрау')}
          </button>
        </div>
      )}
      {(a.paymentRequests ?? []).map((r) => (
        <article className="coach-payment-request" key={r.id}>
          <h4>
            {text('Запрос доплаты', 'Қосымша төлем сұрауы')} · {r.amountTenge} ₸
          </h4>
          <p>{paymentRequestLabel(r.status, locale === 'kk')}</p>
          {r.note && <p>{r.note}</p>}
          {r.receipts.map((receipt) => (
            <p key={receipt.id}>
              <a
                href={`/api/v1/coach/applications/${a.id}/payment-requests/${r.id}/receipts/${receipt.id}`}
              >
                {text('Открыть чек доплаты', 'Қосымша төлем түбіртегін ашу')} ·{' '}
                {new Date(receipt.createdAt).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU')}
              </a>
            </p>
          ))}
          {r.status === 'CHECKING' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (verified)
                  void command('/payment-approve', {
                    paymentRequestId: r.id,
                    amountTenge: r.amountTenge,
                    transactionReference: reference,
                  });
              }}
            >
              <label>
                {text('Номер фактической банковской операции', 'Нақты банк операциясының нөмірі')}
                <input
                  required
                  minLength={3}
                  maxLength={160}
                  disabled={disabled}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  required
                  disabled={disabled}
                  checked={verified}
                  onChange={(e) => setVerified(e.target.checked)}
                />
                {text(
                  'Проверено поступление именно этой доплаты',
                  'Осы қосымша төлемнің түскені тексерілді',
                )}
              </label>
              <button disabled={disabled || !verified}>
                {text('Подтвердить доплату', 'Қосымша төлемді растау')} · {r.amountTenge} ₸
              </button>
            </form>
          )}
          {(r.status === 'REQUESTED' || r.status === 'CHECKING') && (
            <>
              <label>
                {text('Комментарий по запросу или чеку', 'Сұрау не түбіртек туралы түсініктеме')}
                <textarea
                  maxLength={1000}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={disabled}
                />
              </label>
              <div className="coach-actions">
                {r.status === 'CHECKING' && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      void command(`/payment-requests/${r.id}/command`, { action: 'RETURN', note })
                    }
                  >
                    {text('Вернуть чек на уточнение', 'Түбіртекті нақтылауға қайтару')}
                  </button>
                )}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    void command(`/payment-requests/${r.id}/command`, { action: 'CANCEL', note })
                  }
                >
                  {text('Отменить запрос доплаты', 'Қосымша төлем сұрауын тоқтату')}
                </button>
              </div>
            </>
          )}
        </article>
      ))}
    </section>
  );
}
