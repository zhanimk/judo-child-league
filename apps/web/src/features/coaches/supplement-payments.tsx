'use client';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { request, isDefinitiveCommandRejection } from '../tournaments/api';
import { coachMessage, fileData, type Application } from './model';
import { paymentRequestLabel } from './notification-model';
export function SupplementPayments({
  application: a,
  disabled,
  onChanged,
  onBusyChange,
}: {
  application: Application;
  disabled: boolean;
  onChanged: () => Promise<void>;
  onBusyChange: (value: boolean) => void;
}) {
  const { text, locale } = useLanguage();
  const [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(false),
    [error, setError] = useState('');
  const pending = useRef<{
    path: string;
    body: { id: string; expectedRevision: number; receiptData: string };
  } | null>(null);
  const running = useRef(false);
  useEffect(() => {
    onBusyChange(busy || retry);
    return () => onBusyChange(false);
  }, [busy, retry, onBusyChange]);
  useEffect(() => {
    if (!busy && !retry) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, retry]);
  async function upload(requestId: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      if (!pending.current) {
        if (!file) throw new Error('PAYMENT_RECEIPT_REQUIRED');
        pending.current = {
          path: `/coach/applications/${a.id}/payment-requests/${requestId}/receipt`,
          body: {
            id: crypto.randomUUID(),
            expectedRevision: a.revision,
            receiptData: await fileData(file),
          },
        };
      }
      await request(pending.current.path, pending.current.body);
      pending.current = null;
      setRetry(false);
      setFile(null);
      await onChanged();
    } catch (e) {
      setError(coachMessage(e, locale === 'kk'));
      if (isDefinitiveCommandRejection(e)) pending.current = null;
      setRetry(!!pending.current);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const open = (a.paymentRequests ?? []).find(
    (r) => r.status === 'REQUESTED' || r.status === 'CHECKING',
  );
  return (
    <section className="coach-payment-history">
      <h3>{text('Оплата и чеки', 'Төлем және түбіртектер')}</h3>
      <p>
        {text('Подтверждено', 'Расталды')}: <strong>{a.paidAmount ?? 0} ₸</strong> ·{' '}
        {text('Остаток', 'Қалдық')}:{' '}
        <strong>{Math.max(0, (a.conditions?.amountTenge ?? 0) - (a.paidAmount ?? 0))} ₸</strong>
      </p>
      {(a.paidAmount ?? 0) > (a.conditions?.amountTenge ?? 0) && (
        <p className="coach-notice">
          {text(
            'Есть переплата. Возврат обсуждается с администратором отдельно; автоматического возврата нет.',
            'Артық төлем бар. Қайтару әкімшімен бөлек келісіледі; автоматты қайтару жоқ.',
          )}
        </p>
      )}
      {!!a.paidAmount && !open && a.paymentStatus !== 'PAID' && (
        <p className="coach-notice">
          {text(
            'Доплата возможна только после запроса администратора. Сейчас повторно не оплачивайте.',
            'Қосымша төлем тек әкімші сұрауынан кейін мүмкін. Қазір қайта төлемеңіз.',
          )}
        </p>
      )}
      {(a.payments ?? []).map((p) => (
        <p key={p.id}>
          {new Date(p.createdAt).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU')} · +
          {p.amountTenge} ₸ · {text('Проверено администратором', 'Әкімші тексерген')}
        </p>
      ))}
      {(a.paymentRequests ?? []).map((r) => (
        <article key={r.id} className="coach-payment-request">
          <h4>
            {text('Запрос администратора', 'Әкімші сұрауы')} · {r.amountTenge} ₸
          </h4>
          <p>
            {paymentRequestLabel(r.status, locale === 'kk')} ·{' '}
            {new Date(r.createdAt).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU')}
          </p>
          {r.note && <p className="coach-notice">{r.note}</p>}
          {r.status === 'REQUESTED' &&
            !a.tournament?.archivedAt &&
            a.tournament?.status !== 'FINISHED' && (
              <>
                <p>
                  <strong>
                    {text('К доплате', 'Қосымша төлеу')}: {r.amountTenge} ₸
                  </strong>{' '}
                  · {r.conditions.recipient}
                </p>
                <img
                  className="coach-qr"
                  src={r.conditions.qrData}
                  alt={text(
                    'QR Kaspi для запрошенной доплаты',
                    'Сұралған қосымша төлемге арналған Kaspi QR',
                  )}
                />
                <p>
                  {text(
                    'Оплатите только указанную разницу и прикрепите новый чек. Первоначальный чек сохранится.',
                    'Тек көрсетілген айырманы төлеп, жаңа түбіртекті тіркеңіз. Бастапқы түбіртек сақталады.',
                  )}
                </p>
                <label>
                  {text('Новый чек доплаты · до 5 МБ', 'Жаңа қосымша төлем түбіртегі · 5 МБ дейін')}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    disabled={disabled || busy || retry}
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                {!retry && (
                  <button
                    type="button"
                    disabled={disabled || busy || !file}
                    onClick={() => void upload(r.id)}
                  >
                    {busy
                      ? text('Отправляем…', 'Жіберілуде…')
                      : text('Отправить чек доплаты', 'Қосымша төлем түбіртегін жіберу')}
                  </button>
                )}
              </>
            )}
          {r.receipts.map((receipt, i) => (
            <p key={receipt.id}>
              <a
                href={`/api/v1/coach/applications/${a.id}/payment-requests/${r.id}/receipts/${receipt.id}`}
              >
                {text('Чек доплаты', 'Қосымша төлем түбіртегі')} ·{' '}
                {new Date(receipt.createdAt).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU')} ·{' '}
                {r.receipts.length - i}
              </a>
            </p>
          ))}
        </article>
      ))}
      {retry && (
        <div className="coach-notice" role="status">
          <p>
            {text(
              'Ответ не получен. Не оплачивайте повторно. Проверьте отправку тем же пакетом.',
              'Жауап алынбады. Қайта төлемеңіз. Жіберуді сол деректермен тексеріңіз.',
            )}
          </p>
          <button type="button" disabled={busy} onClick={() => void upload('')}>
            {text('Проверить отправку чека', 'Түбіртектің жіберілуін тексеру')}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
