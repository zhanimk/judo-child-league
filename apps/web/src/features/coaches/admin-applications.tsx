'use client';
import { AdminPaymentRequests } from './admin-payment-requests';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CoachIcon } from './coach-icon';
import type { Draw } from '@judo/engine/draw';
import { CompetitionDraw } from '../draws/competition-draw';
import type { Tournament } from '../tournaments/types';
import { request } from '../tournaments/api';
import { useLanguage } from '../../shared/i18n/provider';
import { ApplicationEditor } from './application-editor';
import { ApplicationCard } from './application-card';
import { RegistrationSettingsFields } from './settings-fields';
import { useCoachCommand } from './use-coach-command';
import {
  coachMessage,
  emptySettings,
  type RegistrationSettings,
  type Application,
  type ApplicationRow,
} from './model';
import './coaches.css';
type Preview = {
  canSave: boolean;
  errors: string[];
  warnings: string[];
  expectedRevision: number;
  impactToken: string;
  applicationRevision: number;
  changes: {
    categoryId: string;
    categoryName: string;
    snapshot: Draw;
    contests: [];
    mode: string;
  }[];
};
type Send = (path: string, payload: { id: string; [key: string]: unknown }) => Promise<void>;
function RowReview({
  application: a,
  row,
  t,
  disabled,
  send,
}: {
  application: Application;
  row: ApplicationRow;
  t: Tournament;
  disabled: boolean;
  send: Send;
}) {
  const { text, locale } = useLanguage();
  const [rowNote, setRowNote] = useState('');
  const [clubId, setClub] = useState(''),
    [preview, setPreview] = useState<{ data: Preview; clubId: string } | null>(null),
    [accepted, setAccepted] = useState(false),
    [error, setError] = useState(''),
    [checking, setChecking] = useState(false);
  const current =
    preview?.clubId === clubId && preview.data.applicationRevision === a.revision
      ? preview.data
      : null;
  const admitted = a.currentEntries?.find((e) => e.id === row.entryId);
  return (
    <section className="admin-admission-row">
      <h4>
        {admitted?.lastName ?? row.lastName} {admitted?.firstName ?? row.firstName} ·{' '}
        {admitted?.categoryName ?? t.categories.find((c) => c.id === row.categoryId)?.name}
      </h4>
      {!row.entryId && a.status === 'SUBMITTED' && (
        <div className="coach-row-review">
          {a.rowReviews?.[row.id]?.note && (
            <p className="coach-notice">{a.rowReviews[row.id].note}</p>
          )}
          <label>
            {text('Сообщение тренеру по спортсмену', 'Спортшы туралы жаттықтырушыға хабарлама')}
            <textarea
              disabled={disabled}
              maxLength={1000}
              value={rowNote}
              onChange={(e) => setRowNote(e.target.value)}
            />
          </label>
          <div className="coach-actions">
            {[
              ['CHANGES_REQUESTED', text('Требует исправления', 'Түзету қажет')],
              ['REJECTED', text('Не допускать', 'Қабылдамау')],
              ['PENDING', text('Снять замечание', 'Ескертуді алу')],
            ].map(([status, label]) => (
              <button
                key={status}
                type="button"
                disabled={disabled}
                onClick={() =>
                  void send(`/coach/applications/${a.id}/rows/${row.id}/review`, {
                    id: crypto.randomUUID(),
                    expectedRevision: a.revision,
                    status,
                    note: rowNote,
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {row.entryId ? (
        <div>
          <p>
            {admitted?.archivedAt
              ? text('Исключён из состава', 'Құрамнан шығарылған')
              : text('Включён в состав', 'Құрамға қосылған')}
          </p>
          <Link
            href={`/tournaments/${t.id}?section=applications&entry=${row.entryId}#entry-${row.entryId}`}
          >
            {text(
              'Исправить данные или отменить участие',
              'Деректерді түзету немесе қатысуды тоқтату',
            )}
          </Link>
        </div>
      ) : a.paymentStatus !== 'PAID' ? (
        <p>
          {text(
            'Допуск доступен после проверки оплаты.',
            'Қабылдау төлем тексерілгеннен кейін қолжетімді.',
          )}
        </p>
      ) : (
        <>
          <label>
            {text('Клуб турнира — выбрать явно', 'Турнир клубы — нақты таңдаңыз')}
            <select
              disabled={disabled}
              value={clubId}
              onChange={(e) => {
                setClub(e.target.value);
                setAccepted(false);
              }}
            >
              <option value="">—</option>
              {t.clubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Link href={`/tournaments/${t.id}?section=applications#admitted-roster`}>
            {text('Создать недостающий клуб в участниках', 'Жетіспейтін клубты қатысушыларда құру')}
          </Link>
          <button
            disabled={disabled || checking || !clubId}
            onClick={() => {
              setChecking(true);
              setPreview(null);
              setAccepted(false);
              void request<Preview>(`/coach/applications/${a.id}/rows/${row.id}/preview`, {
                clubId,
              })
                .then((data) => setPreview({ data, clubId }))
                .catch((e) => setError(coachMessage(e, locale === 'kk')))
                .finally(() => setChecking(false));
            }}
          >
            {text('Предпросмотр включения в сетку', 'Торға қосуды алдын ала көру')}
          </button>
          {current && (
            <>
              <p>{current.errors.map((e) => coachMessage(e, locale === 'kk')).join(' · ')}</p>
              {current.warnings.map((w) => (
                <p className="coach-notice" key={w}>
                  {coachMessage(w, locale === 'kk')}
                </p>
              ))}
              {current.changes.map((c) => (
                <details key={c.categoryId}>
                  <summary>
                    {c.categoryName} · {text('Пары после изменения', 'Өзгерістен кейінгі жұптар')}
                  </summary>
                  <CompetitionDraw
                    readOnly
                    draw={c.snapshot}
                    entries={[
                      ...(t.categories.find((x) => x.id === c.categoryId)?.entries ?? []),
                      {
                        id: row.id,
                        firstName: row.firstName,
                        lastName: row.lastName,
                        club: a.clubName,
                      },
                    ]}
                    contests={c.contests}
                    tatamis={[]}
                    busy={false}
                    canAssign={false}
                    onAssign={() => {}}
                  />
                </details>
              ))}
              {current.canSave && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={accepted}
                      onChange={(e) => setAccepted(e.target.checked)}
                    />
                    {text(
                      'Проверил данные, предупреждения и пары',
                      'Деректерді, ескертулер мен жұптарды тексердім',
                    )}
                  </label>
                  <button
                    disabled={disabled || !accepted}
                    onClick={() =>
                      void send(`/coach/applications/${a.id}/rows/${row.id}/accept`, {
                        id: crypto.randomUUID(),
                        expectedRevision: a.revision,
                        clubId,
                        rosterRevision: current.expectedRevision,
                        impactToken: current.impactToken,
                      })
                    }
                  >
                    {text('Принять участника', 'Қатысушыны қабылдау')}
                  </button>
                </>
              )}
            </>
          )}
          {error && (
            <p className="error-box" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
function AdminReview({
  a,
  t,
  disabled,
  send,
  onAmend,
}: {
  a: Application;
  t: Tournament;
  disabled: boolean;
  send: Send;
  onAmend: () => void;
}) {
  const { text } = useLanguage();
  const [reference, setReference] = useState(''),
    [amount, setAmount] = useState((a.conditions?.amountTenge ?? 0) - (a.paidAmount ?? 0)),
    [note, setNote] = useState('');
  useEffect(
    () => setAmount(Math.max(0, (a.conditions?.amountTenge ?? 0) - (a.paidAmount ?? 0))),
    [a.conditions?.amountTenge, a.paidAmount],
  );
  const base = { expectedRevision: a.revision };
  return (
    <div className="admin-application-review">
      {['SUBMITTED', 'ACCEPTED'].includes(a.status) && (
        <button disabled={disabled} onClick={onAmend}>
          {text('Исправить или дополнить заявку', 'Өтінімді түзету немесе толықтыру')}
        </button>
      )}
      {a.coachId && (
        <p>
          <a href={`/api/v1/coach/profiles/${a.coachId}/document`}>
            {text('Удостоверение тренера', 'Жаттықтырушы куәлігі')}
          </a>
        </p>
      )}
      {a.paymentNote && (
        <p>
          {text('Сведения о платеже', 'Төлем мәліметі')}: {a.paymentNote}
        </p>
      )}
      {a.hasPaymentReceipt && (
        <p>
          <a href={`/api/v1/coach/applications/${a.id}/payment-receipt`}>
            {text('Открыть чек Kaspi', 'Kaspi түбіртегін ашу')}
          </a>
        </p>
      )}
      {a.status === 'SUBMITTED' &&
        a.paymentStatus !== 'PAID' &&
        (a.source === 'ADMIN' || !(a.paidAmount ?? 0)) &&
        !(a.paymentRequests ?? []).some(
          (r) => r.status === 'REQUESTED' || r.status === 'CHECKING',
        ) && (
          <form
            className="admin-payment-review"
            onSubmit={(e) => {
              e.preventDefault();
              void send(`/coach/applications/${a.id}/payment-approve`, {
                id: crypto.randomUUID(),
                ...base,
                transactionReference: reference,
                amountTenge: amount,
              });
            }}
          >
            <fieldset disabled={disabled} className="coach-fields">
              <label>
                {text('Номер фактической банковской операции', 'Нақты банк операциясының нөмірі')}
                <input
                  required
                  minLength={3}
                  maxLength={160}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              <label>
                {text('Поступившая сумма, ₸', 'Түскен сома, ₸')}
                <input
                  required
                  type="number"
                  min={1}
                  value={amount || ''}
                  onChange={(e) => setAmount(Number(e.target.value))}
                />
              </label>
            </fieldset>
            <label>
              <input required disabled={disabled} type="checkbox" />
              {text(
                'Проверено фактическое поступление средств',
                'Қаражаттың нақты түсуі тексерілді',
              )}
            </label>
            <button disabled={disabled}>{text('Подтвердить оплату', 'Төлемді растау')}</button>
          </form>
        )}
      <AdminPaymentRequests application={a} disabled={disabled} send={send} />
      {['SUBMITTED', 'ACCEPTED'].includes(a.status) &&
        a.rows.map((row) => (
          <RowReview key={row.id} application={a} row={row} t={t} disabled={disabled} send={send} />
        ))}
      {a.status === 'SUBMITTED' && !a.rows.some((r) => r.entryId) && (
        <div>
          <label>
            {text('Что нужно исправить / причина отмены', 'Нені түзету керек / бас тарту себебі')}
            <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="coach-actions">
            <button
              disabled={disabled || note.trim().length < 3}
              onClick={() =>
                void send(`/coach/applications/${a.id}/review`, {
                  id: crypto.randomUUID(),
                  ...base,
                  action: 'RETURN',
                  note,
                })
              }
            >
              {text('Вернуть на исправление', 'Түзетуге қайтару')}
            </button>
            <button
              disabled={disabled || note.trim().length < 3}
              onClick={() =>
                void send(`/coach/applications/${a.id}/review`, {
                  id: crypto.randomUUID(),
                  ...base,
                  action: 'CANCEL',
                  note,
                })
              }
            >
              {text('Отменить заявку', 'Өтінімнен бас тарту')}
            </button>
          </div>
        </div>
      )}
      {a.requests
        .filter((r) => r.status === 'PENDING')
        .map((r) => (
          <div key={r.id}>
            <p>{r.description}</p>
            <label>
              {text('Решение по запросу', 'Сұрау бойынша шешім')}
              <textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <button
              disabled={disabled || note.trim().length < 3}
              onClick={() =>
                void send(`/coach/applications/${a.id}/requests/${r.id}`, {
                  id: crypto.randomUUID(),
                  ...base,
                  status: 'RESOLVED',
                  resolution: note,
                })
              }
            >
              {text(
                'Отметить выполненным после исправления',
                'Түзеткеннен кейін орындалды деп белгілеу',
              )}
            </button>
            <button
              disabled={disabled || note.trim().length < 3}
              onClick={() =>
                void send(`/coach/applications/${a.id}/requests/${r.id}`, {
                  id: crypto.randomUUID(),
                  ...base,
                  status: 'REJECTED',
                  resolution: note,
                })
              }
            >
              {text('Отклонить запрос', 'Сұрауды қабылдамау')}
            </button>
            <Link href={`/tournaments/${t.id}?section=applications#admitted-roster`}>
              {text('Исправления участников', 'Қатысушыларды түзету')}
            </Link>
          </div>
        ))}
    </div>
  );
}
export function AdminApplications({
  tournament: t,
  onUpdate,
  disabled = false,
  onPendingChange,
}: {
  tournament: Tournament;
  onUpdate: () => Promise<void>;
  disabled?: boolean;
  onPendingChange: (pending: boolean) => void;
}) {
  const { text, locale } = useLanguage();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<RegistrationSettings>(emptySettings),
    [settingsRevision, setRevision] = useState(0),
    [applications, setApplications] = useState<Application[]>([]),
    [editing, setEditing] = useState<Application | 'NEW' | null>(null),
    [error, setError] = useState(''),
    [actor, setActor] = useState('');
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [s, a] = await Promise.all([
        request<{ settings: RegistrationSettings | null; revision: number }>(
          `/coach/tournaments/${t.id}/settings`,
        ),
        request<Application[]>(`/coach/tournaments/${t.id}/applications`),
      ]);
      setSettings(s.settings ?? emptySettings());
      setRevision(s.revision);
      setApplications(a);
      setEditing(null);
      await onUpdate();
    } finally {
      setLoading(false);
    }
  }, [t.id, onUpdate]);
  const command = useCoachCommand(`${actor}:admin:${t.id}`, refresh);
  useEffect(() => {
    const controller = new AbortController();
    request<Application[]>(`/coach/tournaments/${t.id}/applications`, undefined, controller.signal)
      .then(setApplications)
      .catch((e) => {
        if (!controller.signal.aborted) setError(coachMessage(e, locale === 'kk'));
      });
    return () => controller.abort();
  }, [t.id, t.rosterRevision, locale]);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    onPendingChange(command.busy || !!command.pending || submitting);
  }, [command.busy, command.pending, submitting, onPendingChange]);
  useEffect(() => {
    request<{ id: string }>('/auth/me')
      .then((u) => setActor(u.id))
      .catch((e) => setError(String(e)));
    void refresh().catch((e) => setError(coachMessage(e, locale === 'kk')));
  }, [refresh, locale]);
  const blocked = disabled || submitting || command.blocked || !actor || !!t.archivedAt;
  const waitingPayment = applications.filter(
    (a) => a.status === 'SUBMITTED' && a.paymentStatus !== 'PAID',
  ).length;
  const waitingAdmission = applications.filter(
    (a) => a.status === 'SUBMITTED' && a.paymentStatus === 'PAID' && a.rows.some((r) => !r.entryId),
  ).length;
  const needle = query.normalize('NFKC').trim().toLocaleLowerCase();
  const shown = applications.filter((a) => {
    const matchesStatus =
      filter === 'ALL' ||
      (filter === 'PAYMENT'
        ? a.status === 'SUBMITTED' && a.paymentStatus !== 'PAID'
        : filter === 'ADMISSION'
          ? a.status === 'SUBMITTED' && a.paymentStatus === 'PAID' && a.rows.some((r) => !r.entryId)
          : a.status === filter);
    return (
      matchesStatus &&
      `${a.clubName} ${a.coachName} ${a.id} ${a.rows.map((r) => r.firstName + ' ' + r.lastName).join(' ')} ${(a.currentEntries ?? []).map((r) => r.firstName + ' ' + r.lastName).join(' ')}`
        .normalize('NFKC')
        .toLocaleLowerCase()
        .includes(needle)
    );
  });
  return (
    <div className="admin-applications">
      <div className="admin-applications-heading">
        <div>
          <p>{text('РЕГИСТРАЦИЯ КОМАНД', 'КОМАНДАЛАРДЫ ТІРКЕУ')}</p>
          <h2>{text('Заявки клубов', 'Клуб өтінімдері')}</h2>
        </div>
        <div className="admin-applications-heading-actions">
          <Link href="/admin/coaches">
            <CoachIcon name="profile" />
            {text('Тренеры', 'Жаттықтырушылар')}
          </Link>
          <button
            className="solid-button"
            disabled={blocked || t.status === 'FINISHED'}
            onClick={() => setEditing('NEW')}
          >
            <CoachIcon name="plus" />
            {text('Добавить заявку', 'Өтінім қосу')}
          </button>
        </div>
      </div>
      <div className="admin-applications-metrics">
        {[
          {
            id: 'ALL',
            label: text('Всего заявок', 'Барлық өтінімдер'),
            count: applications.length,
            icon: 'file' as const,
          },
          {
            id: 'PAYMENT',
            label: text('Проверить оплату', 'Төлемді тексеру'),
            count: waitingPayment,
            icon: 'lock' as const,
          },
          {
            id: 'ADMISSION',
            label: text('Ожидают допуска', 'Қабылдауды күтеді'),
            count: waitingAdmission,
            icon: 'profile' as const,
          },
          {
            id: 'ACCEPTED',
            label: text('Принятые заявки', 'Қабылданған өтінімдер'),
            count: applications.filter((a) => a.status === 'ACCEPTED').length,
            icon: 'check' as const,
          },
        ].map((metric) => (
          <button
            type="button"
            key={metric.id}
            className={filter === metric.id ? 'is-selected' : ''}
            aria-pressed={filter === metric.id}
            onClick={() => setFilter(metric.id)}
          >
            <span className="admin-metric-icon">
              <CoachIcon name={metric.icon} />
            </span>
            <span>
              {metric.label}
              <strong>{loading ? '—' : metric.count}</strong>
            </span>
          </button>
        ))}
      </div>
      <div className="admin-applications-toolbar">
        <label className="admin-applications-search">
          <span>{text('Поиск заявки', 'Өтінімді іздеу')}</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={text('Клуб, тренер или спортсмен', 'Клуб, жаттықтырушы не спортшы')}
          />
        </label>
        <label>
          <span>{text('Статус', 'Мәртебе')}</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            {[
              ['ALL', text('Все заявки', 'Барлық өтінімдер')],
              ['PAYMENT', text('Проверить оплату', 'Төлемді тексеру')],
              ['ADMISSION', text('Ожидают допуска', 'Қабылдауды күтеді')],
              ['ACCEPTED', text('Приняты', 'Қабылданған')],
              ['DRAFT', text('Черновики', 'Жобалар')],
              ['NEEDS_CHANGES', text('На исправлении', 'Түзетілуде')],
              ['CANCELLED', text('Отменены', 'Күші жойылған')],
            ].map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          className="admin-applications-refresh"
          aria-label={text('Обновить заявки', 'Өтінімдерді жаңарту')}
          disabled={command.busy || loading}
          onClick={() => void refresh().catch((e) => setError(coachMessage(e, locale === 'kk')))}
        >
          <CoachIcon name="refresh" />
          {text('Обновить', 'Жаңарту')}
        </button>
      </div>
      {!!(error || command.error) && (
        <p className="error-box" role="alert">
          {error || coachMessage(command.error, locale === 'kk')}
        </p>
      )}
      {command.pending && (
        <button disabled={command.busy} onClick={() => void command.retry()}>
          {text(
            'Проверить и повторить сохранённую команду',
            'Сақталған команданы тексеріп қайталау',
          )}
        </button>
      )}
      <details className="panel coach-card admin-registration-settings">
        <summary>
          {text('Настройки заявок этого турнира', 'Осы турнир өтінімдерінің баптауы')}
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void command.send(`/coach/tournaments/${t.id}/settings`, {
              id: crypto.randomUUID(),
              expectedRevision: settingsRevision,
              settings,
            });
          }}
        >
          <RegistrationSettingsFields value={settings} onChange={setSettings} disabled={blocked} />
          <button className="solid-button" disabled={blocked || !settings.qrData}>
            {text('Сохранить условия турнира', 'Турнир шарттарын сақтау')}
          </button>
        </form>
      </details>
      {editing && (
        <ApplicationEditor
          key={editing === 'NEW' ? 'new' : editing.id}
          manual
          amendment={editing !== 'NEW' && ['SUBMITTED', 'ACCEPTED'].includes(editing.status)}
          application={editing === 'NEW' ? undefined : editing}
          tournaments={[
            {
              id: t.id,
              name: t.name,
              status: t.status,
              registrationSettings: settings,
              categories: t.categories,
            },
          ]}
          disabled={blocked}
          onCancel={() => setEditing(null)}
          onSave={(id, payload) =>
            command.send(
              `/coach/applications/${id}${editing !== 'NEW' && ['SUBMITTED', 'ACCEPTED'].includes(editing.status) ? '/amend' : ''}`,
              payload as { id: string; [key: string]: unknown },
            )
          }
        />
      )}
      <div className="admin-applications-list-heading">
        <h3>{text('Заявки', 'Өтінімдер')}</h3>
        <span>
          {shown.length} / {applications.length}
        </span>
      </div>
      {loading && (
        <div className="admin-applications-empty" role="status">
          {text('Загружаем заявки…', 'Өтінімдер жүктелуде…')}
        </div>
      )}
      {!loading && !error && !command.error && !shown.length && (
        <div className="admin-applications-empty">
          <CoachIcon name="file" />
          <h3>
            {applications.length
              ? text('Заявки не найдены', 'Өтінімдер табылмады')
              : text('Заявок пока нет', 'Әзірге өтінім жоқ')}
          </h3>
          <p>
            {applications.length
              ? text(
                  'Измените поиск или выберите другой статус.',
                  'Іздеуді өзгертіңіз не басқа мәртебені таңдаңыз.',
                )
              : text(
                  'Здесь появятся заявки тренеров. Заявку без аккаунта тренера можно внести вручную.',
                  'Жаттықтырушылардың өтінімдері осында пайда болады. Аккаунтсыз өтінімді қолмен енгізуге болады.',
                )}
          </p>
        </div>
      )}
      {applications.map((a) => (
        <div key={a.id} hidden={!shown.some((item) => item.id === a.id)}>
          <ApplicationCard
            key={a.id}
            application={a}
            admin
            disabled={blocked}
            onEdit={() => setEditing(a)}
            onCommand={command.send}
            onSubmitted={refresh}
            onSubmittingChange={setSubmitting}
          >
            <AdminReview
              a={a}
              t={t}
              disabled={blocked}
              send={command.send}
              onAmend={() => setEditing(a)}
            />
          </ApplicationCard>
        </div>
      ))}
    </div>
  );
}
