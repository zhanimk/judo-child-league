'use client';
import { SubmissionHistory } from './submission-history';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { request } from '../tournaments/api';
import { applicationStatus, coachMessage, fileData, type Application, type Quote } from './model';
import { isDefinitiveCommandRejection } from '../tournaments/api';
import { CoachIcon } from './coach-icon';
export function ApplicationCard({
  application: a,
  admin = false,
  disabled: parentDisabled,
  onEdit,
  onCommand,
  children,
  onSubmitted,
  onSubmittingChange,
}: {
  application: Application;
  admin?: boolean;
  disabled: boolean;
  onEdit: () => void;
  onCommand: (path: string, payload: { id: string; [key: string]: unknown }) => Promise<void>;
  children?: React.ReactNode;
  onSubmitted: () => Promise<void>;
  onSubmittingChange?: (value: boolean) => void;
}) {
  const { text, locale } = useLanguage();
  const [expanded, setExpanded] = useState(!admin || a.status === 'DRAFT');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [retrySubmission, setRetrySubmission] = useState(false);
  const submission = useRef<Record<string, unknown> | null>(null);
  const sending = useRef(false);
  const disabled = parentDisabled || submitting;
  useEffect(() => {
    if (!submitting && !retrySubmission) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [submitting, retrySubmission]);
  const [terms, setTerms] = useState<{
      conditions: Quote;
      termsHash: string;
      revision: number;
    } | null>(null),
    [accepted, setAccepted] = useState(false),
    [basis, setBasis] = useState(''),
    [description, setDescription] = useState(''),
    [kind, setKind] = useState('CORRECTION'),
    [error, setError] = useState('');
  const tournamentReadOnly = !!a.tournament?.archivedAt || a.tournament?.status === 'FINISHED';
  const path = `/coach/applications/${a.id}`;
  const send = (suffix: string, data: Record<string, unknown>) =>
    onCommand(path + suffix, { id: crypto.randomUUID(), expectedRevision: a.revision, ...data });
  return (
    <article className={`panel coach-card ${admin ? 'admin-application-card' : ''}`}>
      <header className="coach-application-header">
        <div>
          <p>
            {admin ? text('ЗАЯВКА КЛУБА', 'КЛУБ ӨТІНІМІ') : (a.tournament?.name ?? a.coachName)}
          </p>
          <h2>{a.clubName}</h2>
          <p>
            {a.coachName} · {a.rows.length} {text('участников', 'қатысушы')}
          </p>
        </div>
        <div className="coach-application-statuses">
          <span
            className={`coach-badge ${a.status === 'ACCEPTED' ? 'coach-badge--accepted' : a.status === 'CANCELLED' ? 'coach-badge--closed' : 'coach-badge--waiting'}`}
          >
            {applicationStatus(a.status, locale === 'kk')}
          </span>
          {admin && (
            <button
              type="button"
              className="admin-application-toggle"
              aria-expanded={expanded}
              aria-controls={`application-body-${a.id}`}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? text('Свернуть', 'Жию') : text('Открыть заявку', 'Өтінімді ашу')}
              <span aria-hidden="true">{expanded ? '−' : '+'}</span>
            </button>
          )}
          <span
            className={`coach-badge ${a.paymentStatus === 'PAID' ? 'coach-badge--accepted' : 'coach-badge--waiting'}`}
          >
            {applicationStatus(a.paymentStatus, locale === 'kk')}
          </span>
        </div>
      </header>
      {admin && (
        <div className="admin-application-summary">
          <span>
            <CoachIcon name="profile" />
            {a.coachName}
          </span>
          <span>
            <CoachIcon name="check" />
            {a.rows.filter((r) => r.entryId).length} / {a.rows.length}{' '}
            {text('принято', 'қабылданды')}
          </span>
          <span>
            <CoachIcon name="file" />
            {a.source === 'ADMIN'
              ? text('Внесено администратором', 'Әкімші енгізген')
              : text('От тренера', 'Жаттықтырушыдан')}
          </span>
          {a.requests.some((r) => r.status === 'PENDING') && (
            <span className="admin-application-request">
              {a.requests.filter((r) => r.status === 'PENDING').length} {text('обращений', 'сұрау')}
            </span>
          )}
        </div>
      )}
      <div
        id={`application-body-${a.id}`}
        className="coach-application-body"
        hidden={admin && !expanded}
      >
        <small className="coach-application-number">
          {text('Номер заявки', 'Өтінім нөмірі')}: {a.id}
        </small>
        {a.reviewNote && <p className="coach-notice">{a.reviewNote}</p>}
        <details>
          <summary>{text('Состав', 'Құрам')}</summary>
          <ol>
            {a.rows.map((r) => {
              const current = a.currentEntries?.find((e) => e.id === r.entryId);
              return (
                <li key={r.id}>
                  {current?.lastName ?? r.lastName} {current?.firstName ?? r.firstName},{' '}
                  {current?.birthYear ?? r.birthYear}{' '}
                  {current ? ` · ${current.categoryName} · ${current.club}` : ''}{' '}
                  {current?.archivedAt
                    ? text(' · Исключён из состава', ' · Құрамнан шығарылған')
                    : r.entryId
                      ? ' ✓'
                      : ''}
                </li>
              );
            })}
          </ol>
        </details>
        {['DRAFT', 'NEEDS_CHANGES'].includes(a.status) && (admin || !tournamentReadOnly) && (
          <button type="button" disabled={disabled || retrySubmission} onClick={onEdit}>
            {text('Редактировать черновик', 'Жобаны өңдеу')}
          </button>
        )}
        {a.status === 'DRAFT' && (admin || !tournamentReadOnly) && (
          <div>
            <button
              type="button"
              disabled={disabled || retrySubmission}
              onClick={() => {
                setAccepted(false);
                void request<{ conditions: Quote; termsHash: string; revision: number }>(
                  path + '/terms',
                )
                  .then(setTerms)
                  .catch((e) => setError(coachMessage(e, locale === 'kk')));
              }}
            >
              {text('Проверить условия и отправить', 'Шарттарды тексеріп жіберу')}
            </button>
            {terms && terms.revision === a.revision && (
              <>
                {retrySubmission && (
                  <p className="coach-notice" role="status">
                    {text(
                      'Ответ сервера не получен. Повторите отправку тем же пакетом; не закрывайте страницу до проверки.',
                      'Сервер жауабы алынбады. Осы деректермен қайта жіберіңіз; тексерілгенше бетті жаппаңыз.',
                    )}
                  </p>
                )}
                <p>
                  <strong>{terms.conditions.amountTenge} ₸</strong> · {terms.conditions.recipient}
                </p>
                <img
                  className="coach-qr"
                  src={terms.conditions.qrData}
                  alt={text('QR Kaspi для оплаты заявки', 'Өтінімді төлеуге арналған Kaspi QR')}
                />
                <label>
                  {text(
                    'Чек Kaspi · PDF или изображение до 5 МБ',
                    'Kaspi түбіртегі · PDF не сурет, 5 МБ дейін',
                  )}
                  <input
                    type="file"
                    disabled={disabled || retrySubmission}
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
                  />
                </label>
                <p className="field-note">
                  {text(
                    'Оплатите всю сумму по QR и приложите чек. Администратор проверит поступление денег перед допуском.',
                    'QR арқылы толық соманы төлеп, түбіртекті тіркеңіз. Қабылдау алдында әкімші қаражаттың түскенін тексереді.',
                  )}
                </p>
                <div className="coach-agreement">{terms.conditions.agreement}</div>
                {a.source === 'ADMIN' && (
                  <label>
                    {text(
                      'Основание подтверждения ответственности представителя',
                      'Өкіл жауапкершілігін растау негізі',
                    )}
                    <textarea
                      disabled={disabled || retrySubmission}
                      required
                      minLength={3}
                      maxLength={1000}
                      value={basis}
                      onChange={(e) => setBasis(e.target.value)}
                    />
                  </label>
                )}
                <label>
                  <input
                    type="checkbox"
                    disabled={disabled || retrySubmission}
                    checked={accepted}
                    onChange={(e) => setAccepted(e.target.checked)}
                  />
                  {text(
                    'Состав проверен. С условиями и ответственностью согласен. После отправки самостоятельно изменять заявку нельзя.',
                    'Құрам тексерілді. Шарттар мен жауапкершілікке келісемін. Жіберген соң өтінімді өзім өзгерте алмаймын.',
                  )}
                </label>
                <button
                  type="button"
                  className="solid-button"
                  disabled={
                    disabled ||
                    !accepted ||
                    (!receipt && a.paymentStatus !== 'PAID') ||
                    (a.source === 'ADMIN' && basis.trim().length < 3)
                  }
                  onClick={async () => {
                    if (sending.current) return;
                    sending.current = true;
                    setSubmitting(true);
                    onSubmittingChange?.(true);
                    setError('');
                    try {
                      if (!submission.current)
                        submission.current = {
                          id: crypto.randomUUID(),
                          expectedRevision: a.revision,
                          accepted: true,
                          termsHash: terms.termsHash,
                          ...(receipt ? { receiptData: await fileData(receipt) } : {}),
                          ...(a.source === 'ADMIN' ? { responsibilityBasis: basis } : {}),
                        };
                      await request(path + '/submit', submission.current);
                      submission.current = null;
                      setRetrySubmission(false);
                      setReceipt(null);
                      setTerms(null);
                      await onSubmitted();
                    } catch (e) {
                      setError(coachMessage(e, locale === 'kk'));
                      if (isDefinitiveCommandRejection(e)) {
                        submission.current = null;
                        setRetrySubmission(false);
                      } else setRetrySubmission(!!submission.current);
                    } finally {
                      sending.current = false;
                      setSubmitting(false);
                      onSubmittingChange?.(false);
                    }
                  }}
                >
                  {submitting
                    ? text('Отправляем…', 'Жіберілуде…')
                    : retrySubmission
                      ? text('Повторить отправку', 'Жіберуді қайталау')
                      : text('Отправить оплаченную заявку', 'Төленген өтінімді жіберу')}
                </button>
              </>
            )}
          </div>
        )}
        {a.conditions && (
          <p>
            {text('Подтверждено администратором', 'Әкімші растаған')}: {a.paidAmount ?? 0} ₸ ·{' '}
            {text('Ещё не подтверждено', 'Әлі расталмаған')}:{' '}
            {Math.max(0, a.conditions.amountTenge - (a.paidAmount ?? 0))} ₸
          </p>
        )}
        {a.hasPaymentReceipt && (
          <p>
            <a href={`${path}/payment-receipt`}>
              {text('Скачать приложенный чек Kaspi', 'Тіркелген Kaspi түбіртегін жүктеу')}
            </a>
          </p>
        )}
        {a.conditions && (
          <details open={a.status === 'SUBMITTED' && a.paymentStatus !== 'PAID'}>
            <summary>
              {text('Условия и подтверждение оплаты', 'Шарттар және төлемді растау')}
            </summary>
            <p>
              <strong>{a.conditions.amountTenge} ₸</strong> · {a.conditions.recipient}
            </p>
            <img
              className="coach-qr"
              src={a.conditions.qrData}
              alt={text('QR Kaspi', 'Kaspi QR')}
            />
            <div className="coach-agreement">{a.conditions.agreement}</div>
            {a.responsibility && (
              <p>
                {a.responsibility.signerName} ·{' '}
                {new Date(a.responsibility.acceptedAt).toLocaleString(
                  locale === 'kk' ? 'kk-KZ' : 'ru-RU',
                )}
                {a.responsibility.method === 'ADMIN_RECORD' ? ' · ' + a.responsibility.basis : ''}
              </p>
            )}
          </details>
        )}
        {!admin && ['SUBMITTED', 'ACCEPTED'].includes(a.status) && (
          <details>
            <summary>
              {text('Запросить исправление или дополнение', 'Түзету немесе толықтыру сұрау')}
            </summary>
            <label>
              {text('Тип запроса', 'Сұрау түрі')}
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="CORRECTION">
                  {text('Исправление данных', 'Деректерді түзету')}
                </option>
                <option value="ADDITION">
                  {text('Забыли участника', 'Қатысушыны ұмытып кеттік')}
                </option>
                <option value="TRANSFER">{text('Перенос категории', 'Санатты ауыстыру')}</option>
              </select>
            </label>
            <label>
              {text('Что нужно изменить', 'Нені өзгерту керек')}
              <textarea
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={disabled || description.trim().length < 3}
              onClick={() => void send('/requests', { kind, description })}
            >
              {text('Отправить запрос', 'Сұрау жіберу')}
            </button>
          </details>
        )}
        {a.requests.map((r) => (
          <p key={r.id}>
            {r.description} ·{' '}
            {r.status === 'PENDING' ? text('Ожидает решения', 'Шешім күтілуде') : r.resolution}
          </p>
        ))}
        <SubmissionHistory applicationId={a.id} />
        {children}
        {error && (
          <p role="alert" className="error-box">
            {error}
          </p>
        )}
      </div>
    </article>
  );
}
