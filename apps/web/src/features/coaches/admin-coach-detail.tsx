'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { request } from '../tournaments/api';
import { useLanguage } from '../../shared/i18n/provider';
import { SubmissionHistory } from './submission-history';
import { coachMessage, applicationStatus, type Application } from './model';
import { tournamentPhaseLabel } from './coach-status';
import './coaches.css';
import { CoachDocumentPreview } from './document-preview';
type CoachDetail = {
  profile: {
    id: string;
    name: string;
    phone: string | null;
    clubName: string;
    registeredAt: string;
    identityMime: string | null;
    identityUploadedAt: string | null;
    hasIdentity: boolean;
    hasAccount: boolean;
    agreementConsent?: {
      ru: string;
      kk: string;
      acceptedAt: string;
      signerName: string;
      version: string;
    } | null;
  };
  applications: (Omit<Application, 'conditions'> & {
    conditions: { agreement: string; amountTenge: number; recipient: string } | null;
    payments: { id: string; amountTenge: number; createdAt: string }[];
  })[];
};
export function AdminCoachDetail({ id, kind }: { id: string; kind: 'profile' | 'manual' }) {
  const { text, locale } = useLanguage();
  const [detail, setDetail] = useState<CoachDetail | null>(null),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setError('');
    request<CoachDetail>(
      `/coach/directory/${kind === 'profile' ? 'profiles' : 'manual'}/${id}`,
      undefined,
      controller.signal,
    )
      .then(setDetail)
      .catch((e) => {
        if (!controller.signal.aborted) setError(coachMessage(e, locale === 'kk'));
      });
    return () => controller.abort();
  }, [id, kind, retry, locale]);
  const date = (value: string) =>
    new Date(value).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  return (
    <div className="coach-admin-detail">
      <Link className="back-link" href="/admin/coaches">
        ← {text('Все тренеры', 'Барлық жаттықтырушылар')}
      </Link>
      {error && (
        <div className="error-box" role="alert">
          <p>{error}</p>
          <button onClick={() => setRetry((v) => v + 1)}>{text('Повторить', 'Қайталау')}</button>
        </div>
      )}
      {!detail && !error && (
        <p role="status">
          {text('Загружаем карточку тренера…', 'Жаттықтырушы карточкасы жүктелуде…')}
        </p>
      )}
      {detail && (
        <>
          <header className="coach-admin-detail-heading">
            <div>
              <p className="coach-admin-kicker">
                {detail.profile.hasAccount
                  ? text('ТРЕНЕР', 'ЖАТТЫҚТЫРУШЫ')
                  : text('ПРЕДСТАВИТЕЛЬ · РУЧНАЯ ЗАЯВКА', 'ӨКІЛ · ҚОЛМЕН ӨТІНІМ')}
              </p>
              <h1>{detail.profile.name}</h1>
              <p>{detail.profile.clubName}</p>
            </div>
            <span
              className={`coach-badge ${detail.profile.hasIdentity ? 'coach-badge--accepted' : 'coach-badge--waiting'}`}
            >
              {detail.profile.hasIdentity
                ? text('Удостоверение загружено', 'Куәлік жүктелген')
                : text('Удостоверение не загружено', 'Куәлік жүктелмеген')}
            </span>
          </header>
          <div className="coach-admin-detail-grid">
            <section className="panel coach-card">
              <h2>{text('Информация о тренере', 'Жаттықтырушы туралы ақпарат')}</h2>
              <dl className="coach-admin-facts">
                <div>
                  <dt>{text('ФИО', 'Аты-жөні')}</dt>
                  <dd>{detail.profile.name}</dd>
                </div>
                <div>
                  <dt>{text('Клуб / команда', 'Клуб / команда')}</dt>
                  <dd>{detail.profile.clubName}</dd>
                </div>
                <div>
                  <dt>{text('Телефон', 'Телефон')}</dt>
                  <dd>
                    {detail.profile.phone ? (
                      <a href={`tel:${detail.profile.phone}`}>{detail.profile.phone}</a>
                    ) : (
                      text('Не указан · ручной ввод', 'Көрсетілмеген · қолмен енгізілген')
                    )}
                  </dd>
                </div>
                <div>
                  <dt>
                    {detail.profile.hasAccount
                      ? text('Аккаунт создан', 'Аккаунт құрылған')
                      : text('Заявка создана', 'Өтінім құрылған')}
                  </dt>
                  <dd>{date(detail.profile.registeredAt)}</dd>
                </div>
                <div>
                  <dt>{text('Поданных заявок', 'Берілген өтінімдер')}</dt>
                  <dd>{detail.applications.length}</dd>
                </div>
              </dl>
            </section>
            <section className="panel coach-card">
              <h2>{text('Документы', 'Құжаттар')}</h2>
              <details>
                <summary>
                  {detail.profile.agreementConsent
                    ? text('Договор тренера принят', 'Жаттықтырушы келісімі қабылданған')
                    : text('Договор тренера не принят', 'Жаттықтырушы келісімі қабылданбаған')}
                </summary>
                {detail.profile.agreementConsent && (
                  <>
                    <p>
                      {detail.profile.agreementConsent.signerName} ·{' '}
                      {date(detail.profile.agreementConsent.acceptedAt)}
                    </p>
                    <p>{detail.profile.agreementConsent.ru}</p>
                    <p>{detail.profile.agreementConsent.kk}</p>
                  </>
                )}
              </details>
              <div className="coach-admin-document">
                <strong>{text('Удостоверение тренера', 'Жаттықтырушы куәлігі')}</strong>
                <p>
                  {detail.profile.identityUploadedAt
                    ? date(detail.profile.identityUploadedAt)
                    : text('Документ не загружен', 'Құжат жүктелмеген')}
                </p>
                {detail.profile.hasIdentity && <CoachDocumentPreview userId={detail.profile.id} />}
              </div>
              {!detail.profile.hasAccount && (
                <p className="field-note">
                  {text(
                    'Для ручной заявки подтверждение представителя сохранено в соглашении заявки ниже.',
                    'Қолмен өтінім үшін өкілдің растауы төмендегі өтінім келісімінде сақталған.',
                  )}
                </p>
              )}
            </section>
          </div>
          <div className="coach-section-heading">
            <h2>{text('Заявки по турнирам', 'Турнирлер бойынша өтінімдер')}</h2>
          </div>
          {!detail.applications.length && (
            <section className="panel coach-card">
              <p>
                {text('Тренер ещё не отправлял заявки.', 'Жаттықтырушы әлі өтінім жібермеген.')}
              </p>
            </section>
          )}
          {detail.applications.map((a) => (
            <section className="panel coach-card" key={a.id}>
              <header className="coach-application-header">
                <div>
                  <h2>{a.tournament?.name}</h2>
                  <p>
                    {a.clubName} · {a.rows.length} {text('участников', 'қатысушы')}
                  </p>
                </div>
                <div>
                  <span className="coach-badge">
                    {tournamentPhaseLabel(a.tournament ?? {}, locale === 'kk')}
                  </span>
                  <span className="coach-badge">
                    {applicationStatus(a.status, locale === 'kk')}
                  </span>
                  <span
                    className={`coach-badge ${a.paymentStatus === 'PAID' ? 'coach-badge--accepted' : 'coach-badge--waiting'}`}
                  >
                    {applicationStatus(a.paymentStatus, locale === 'kk')}
                  </span>
                </div>
              </header>
              <div className="coach-actions">
                <Link
                  className="solid-link"
                  href={`/tournaments/${a.tournamentId}?section=applications`}
                >
                  {text('Управлять заявкой', 'Өтінімді басқару')}
                </Link>
                <Link href={`/tournaments/${a.tournamentId}?section=applications#admitted-roster`}>
                  {text('Участники и исправления', 'Қатысушылар мен түзетулер')}
                </Link>
              </div>
              <details>
                <summary>{text('Состав команды', 'Команда құрамы')}</summary>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>{text('Спортсмен', 'Спортшы')}</th>
                        <th>{text('Год', 'Жылы')}</th>
                        <th>{text('Приём в состав', 'Құрамға қабылдау')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            {a.currentEntries?.find((e) => e.id === r.entryId)?.lastName ??
                              r.lastName}{' '}
                            {a.currentEntries?.find((e) => e.id === r.entryId)?.firstName ??
                              r.firstName}
                          </td>
                          <td>
                            {a.currentEntries?.find((e) => e.id === r.entryId)?.birthYear ??
                              r.birthYear}
                          </td>
                          <td>
                            {r.entryId
                              ? text('Принят', 'Қабылданған')
                              : text('Не принят', 'Қабылданбаған')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              <details>
                <summary>
                  {text('Соглашение и ответственность', 'Келісім және жауапкершілік')}
                </summary>
                {a.responsibility ? (
                  <>
                    <p>
                      {a.responsibility.signerName} · {date(a.responsibility.acceptedAt)}
                    </p>
                    <p>
                      {a.responsibility.method === 'COACH_CONFIRMATION'
                        ? text('Подтверждено тренером', 'Жаттықтырушы растаған')
                        : text('Зафиксировано администратором', 'Әкімші тіркеген')}
                      {a.responsibility.basis ? ' · ' + a.responsibility.basis : ''}
                    </p>
                    <div className="coach-agreement">{a.conditions?.agreement}</div>
                  </>
                ) : (
                  <p>{text('Соглашение пока не подтверждено', 'Келісім әлі расталмаған')}</p>
                )}
              </details>
              <details>
                <summary>{text('Оплата и поступления', 'Төлем және түсімдер')}</summary>
                <p>
                  {text('Стоимость заявки', 'Өтінім құны')}: {a.conditions?.amountTenge ?? '—'} ₸ ·{' '}
                  {text('Подтверждено', 'Расталған')}: {a.paidAmount ?? 0} ₸
                </p>
                {a.payments.map((p) => (
                  <p key={p.id}>
                    {p.amountTenge} ₸ · {date(p.createdAt)}
                  </p>
                ))}
              </details>
              <SubmissionHistory applicationId={a.id} />
              <details>
                <summary>
                  {text('Запросы тренера', 'Жаттықтырушы сұраулары')} ({a.requests.length})
                </summary>
                {a.requests.length ? (
                  a.requests.map((r) => (
                    <div className="coach-admin-request" key={r.id}>
                      <p>{r.description}</p>
                      <span className="coach-badge">
                        {r.status === 'PENDING'
                          ? text('Ожидает решения', 'Шешім күтілуде')
                          : r.status === 'RESOLVED'
                            ? text('Выполнено', 'Орындалған')
                            : text('Отклонено', 'Қабылданбаған')}
                      </span>
                      {r.resolution && <p>{r.resolution}</p>}
                    </div>
                  ))
                ) : (
                  <p>{text('Запросов нет', 'Сұрау жоқ')}</p>
                )}
              </details>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
