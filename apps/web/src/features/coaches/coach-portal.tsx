'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Brand } from '../../components/layout/brand';
import { useLanguage, LanguageSwitch } from '../../shared/i18n/provider';
import { ThemeSwitch } from '../../shared/theme/provider';
import { request, ApiError } from '../tournaments/api';
import { logoutSession } from '../auth/logout';
import { ApplicationEditor } from './application-editor';
import { ApplicationCard } from './application-card';
import { useCoachCommand } from './use-coach-command';
import { coachMessage, fileData, type Application, type CoachTournament } from './model';
import '../../components/layout/platform.css';
import './coaches.css';
import { pollSnapshots } from '../../shared/live/snapshot-poller';
import { CoachNotifications } from './coach-notifications';
import { CoachIcon } from './coach-icon';
import { ProfileAgreement } from './profile-agreement';
import { CoachTournamentCard } from './tournament-card';
import { canCreateApplication, tournamentPhaseLabel, tournamentPhase } from './coach-status';
type Profile = {
  name: string;
  phone: string | null;
  phoneVerifiedAt: string | null;
  clubName?: string;
  revision: number;
  hasIdentity: boolean;
  hasAgreement: boolean;
  agreement: { ru: string; kk: string; version: string; termsHash: string };
  agreementConsent?: { acceptedAt: string; signerName: string } | null;
};
export function CoachPortal() {
  const { text, locale } = useLanguage(),
    router = useRouter();
  const [section, updateSection] = useState<
    'overview' | 'tournaments' | 'applications' | 'notifications' | 'profile' | 'security'
  >('overview');
  const [privatePending, setPrivatePending] = useState(false);
  function setSection(next: typeof section) {
    if (!privatePending) updateSection(next);
  }
  const [unread, setUnread] = useState(0);
  const [syncFailed, setSyncFailed] = useState(false);
  const [selectedTournament, setSelectedTournament] = useState('');
  const [applicationFilter, setApplicationFilter] = useState('ALL');
  const applicationAnchor = useRef<HTMLDivElement>(null);
  const [user, setUser] = useState<{ id: string; name: string; role: string } | null>(null),
    [profile, setProfile] = useState<Profile | null>(null),
    [applications, setApplications] = useState<Application[]>([]),
    [catalog, setCatalog] = useState<CoachTournament[]>([]),
    [editing, setEditing] = useState<Application | 'NEW' | null>(null),
    [error, setError] = useState(''),
    [name, setName] = useState(''),
    [clubName, setClub] = useState(''),
    [uploading, setUploading] = useState(false),
    [oldPassword, setOldPassword] = useState(''),
    [password, setPassword] = useState(''),
    [repeat, setRepeat] = useState('');
  const refresh = useCallback(async () => {
    const [p, a, c] = await Promise.all([
      request<Profile>('/coach/profile'),
      request<Application[]>('/coach/applications'),
      request<CoachTournament[]>('/coach/catalog'),
    ]);
    setProfile(p);
    setName(p.name);
    setClub(p.clubName ?? '');
    setApplications(a);
    setCatalog(c);
    setEditing(null);
  }, []);
  const command = useCoachCommand(user?.id ?? 'not-signed-in', refresh);
  useEffect(() => {
    let active = true;
    request<{ id: string; name: string; role: string }>('/auth/me')
      .then((u) => {
        if (!active) return;
        if (!['COACH', 'SUPER_ADMIN', 'ORGANIZER'].includes(u.role)) {
          router.replace('/coach/login');
          return;
        }
        setUser(u);
        return refresh();
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) router.replace('/coach/login');
        else setError(coachMessage(e, locale === 'kk'));
      });
    return () => {
      active = false;
    };
  }, [refresh, router]);
  useEffect(() => {
    if (!user) return;
    const poller = pollSnapshots(
      () =>
        Promise.all([
          request<Application[]>('/coach/applications'),
          request<CoachTournament[]>('/coach/catalog'),
        ]),
      ([a, c]) => {
        setApplications(a);
        setCatalog(c);
        setSyncFailed(false);
      },
      () => setSyncFailed(true),
      15000,
    );
    void poller.refresh();
    return () => poller.stop();
  }, [user?.id]);
  async function upload(file: File) {
    if (!profile) return;
    setUploading(true);
    setError('');
    try {
      const data = await fileData(file);
      await request('/coach/profile/document', {
        id: crypto.randomUUID(),
        expectedRevision: profile.revision,
        data,
      });
      await refresh();
    } catch (e) {
      setError(coachMessage(e, locale === 'kk'));
    } finally {
      setUploading(false);
    }
  }
  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (password !== repeat) {
      setError(text('Пароли не совпадают.', 'Құпиясөздер сәйкес емес.'));
      return;
    }
    setUploading(true);
    try {
      await request('/coach/password', { currentPassword: oldPassword, password });
      router.replace('/coach/login');
    } catch (err) {
      setError(coachMessage(err, locale === 'kk'));
    } finally {
      setUploading(false);
    }
  }
  const blocked = command.blocked || uploading || privatePending || !user;
  if (!user)
    return (
      <main className="coach-shell">
        {error || text('Проверяем доступ…', 'Рұқсат тексерілуде…')}
      </main>
    );

  const available = catalog.filter((t) => canCreateApplication(t, applications));
  const upcoming = catalog.filter((t) => !t.archivedAt && t.status !== 'FINISHED');
  const acceptedEntries = applications.flatMap((a) => a.rows.filter((r) => r.entryId)).length;
  const needsAction = applications.filter(
    (a) =>
      a.status === 'DRAFT' ||
      a.status === 'NEEDS_CHANGES' ||
      (a.status === 'SUBMITTED' && a.paymentStatus !== 'PAID'),
  ).length;
  const shownApplications = applications.filter(
    (a) =>
      privatePending ||
      applicationFilter === 'ALL' ||
      (applicationFilter === 'ACTION'
        ? a.status === 'DRAFT' ||
          a.status === 'NEEDS_CHANGES' ||
          (a.status === 'SUBMITTED' && a.paymentStatus !== 'PAID')
        : a.status === applicationFilter),
  );
  const menu = [
    { id: 'overview', icon: 'home', label: text('Обзор', 'Шолу') },
    { id: 'tournaments', icon: 'trophy', label: text('Турниры', 'Турнирлер') },
    { id: 'applications', icon: 'file', label: text('Мои заявки', 'Менің өтінімдерім') },
    {
      id: 'notifications',
      icon: 'file',
      label: text('Уведомления', 'Хабарламалар') + (unread ? ' · ' + unread : ''),
    },
    { id: 'profile', icon: 'profile', label: text('Профиль и документы', 'Профиль мен құжаттар') },
    { id: 'security', icon: 'lock', label: text('Безопасность', 'Қауіпсіздік') },
  ] as const;
  function applyTo(tournamentId?: string) {
    if (!profile?.clubName) {
      setSection('profile');
      return;
    }
    setSelectedTournament(tournamentId ?? available[0]?.id ?? '');
    setEditing('NEW');
    setSection('applications');
  }
  function showApplication() {
    setSection('applications');
    setApplicationFilter('ALL');
  }
  const applicationsView = (
    <>
      {editing && (
        <ApplicationEditor
          key={editing === 'NEW' ? 'new:' + selectedTournament : editing.id}
          defaultTournamentId={selectedTournament}
          application={editing === 'NEW' ? undefined : editing}
          tournaments={editing === 'NEW' ? available : catalog}
          manual={false}
          defaultName={profile?.name}
          defaultClub={profile?.clubName}
          disabled={blocked}
          onCancel={() => setEditing(null)}
          onSave={(id, payload) =>
            command.send(
              `/coach/applications/${id}`,
              payload as { id: string; [key: string]: unknown },
            )
          }
        />
      )}
      <div className="coach-section-heading">
        <h2>
          {text('Мои заявки', 'Менің өтінімдерім')} <span>{applications.length}</span>
        </h2>
        <label className="coach-filter-label">
          <span className="sr-only">{text('Фильтр заявок', 'Өтінім сүзгісі')}</span>
          <select value={applicationFilter} onChange={(e) => setApplicationFilter(e.target.value)}>
            <option value="ALL">{text('Все заявки', 'Барлық өтінімдер')}</option>
            <option value="ACTION">{text('Требуют действия', 'Әрекет қажет')}</option>
            <option value="SUBMITTED">{text('На рассмотрении', 'Қарастырылуда')}</option>
            <option value="ACCEPTED">{text('Принятые', 'Қабылданған')}</option>
          </select>
        </label>
      </div>
      {!shownApplications.length && (
        <div className="panel coach-empty">
          <span className="coach-empty-icon">
            <CoachIcon name="file" />
          </span>
          <h3>
            {applications.length
              ? text('Заявок с таким статусом нет', 'Бұл күйдегі өтінімдер жоқ')
              : text('Здесь будут ваши заявки', 'Өтінімдеріңіз осында болады')}
          </h3>
          <p>
            {text(
              'Выберите турнир и подготовьте состав команды.',
              'Турнирді таңдап, команда құрамын дайындаңыз.',
            )}
          </p>
          <button className="solid-button" onClick={() => setSection('tournaments')}>
            {text('Посмотреть турниры', 'Турнирлерді көру')}
            <CoachIcon name="arrow" />
          </button>
        </div>
      )}
      {shownApplications.map((a) => (
        <div key={a.id} id={'coach-application-' + a.id} className="coach-application-wrap">
          <div className="coach-application-tournament-status">
            <span
              className={`coach-badge coach-badge--${tournamentPhase(a.tournament ?? {}).toLowerCase()}`}
            >
              {tournamentPhaseLabel(a.tournament ?? {}, locale === 'kk')}
            </span>
          </div>
          <ApplicationCard
            application={a}
            disabled={blocked}
            onEdit={() => {
              setEditing(a);
              setSection('applications');
            }}
            onCommand={command.send}
            onSubmitted={refresh}
            onSubmittingChange={setPrivatePending}
          />
        </div>
      ))}
    </>
  );
  return (
    <div className="platform coach-experience">
      <a className="skip-link" href="#coach-content">
        {text('К содержимому', 'Мазмұнға өту')}
      </a>
      <div className="coach-portal-layout">
        <aside className="coach-sidebar">
          <Link href="/coach" className="coach-brand-link" aria-label="Judo Child League">
            <Brand />
          </Link>
          <span className="coach-sidebar-caption">
            {text('КАБИНЕТ ТРЕНЕРА', 'ЖАТТЫҚТЫРУШЫ КАБИНЕТІ')}
          </span>
          <nav aria-label={text('Разделы кабинета', 'Кабинет бөлімдері')}>
            {menu.map((item) => (
              <button
                key={item.id}
                className={section === item.id ? 'active' : ''}
                aria-current={section === item.id ? 'page' : undefined}
                disabled={privatePending}
                onClick={() => setSection(item.id)}
              >
                <CoachIcon name={item.icon} />
                <span>{item.label}</span>
                {item.id === 'applications' && applications.length > 0 && (
                  <b>{applications.length}</b>
                )}
              </button>
            ))}
          </nav>
          <div className="coach-sidebar-account">
            <span className="coach-avatar">
              {(profile?.name ?? user.name)
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((n) => n[0])
                .join('')}
            </span>
            <div>
              <strong title={profile?.name ?? user.name}>{profile?.name ?? user.name}</strong>
              <small>{profile?.clubName ?? text('Тренер', 'Жаттықтырушы')}</small>
            </div>
          </div>
        </aside>
        <div className="coach-workspace">
          <header className="coach-topbar">
            <span>{menu.find((item) => item.id === section)?.label}</span>
            <div className="coach-topbar-tools">
              <ThemeSwitch />
              <LanguageSwitch />
              {user.role !== 'COACH' && (
                <Link href="/tournaments">{text('Администратор', 'Әкімші')}</Link>
              )}
              <button
                className="coach-icon-button"
                disabled={privatePending || uploading || command.busy}
                aria-label={text('Выйти', 'Шығу')}
                title={text('Выйти', 'Шығу')}
                onClick={() =>
                  void logoutSession()
                    .then(() => router.replace('/coach/login'))
                    .catch((e) => setError(coachMessage(e, locale === 'kk')))
                }
              >
                <CoachIcon name="logout" />
              </button>
            </div>
          </header>
          <main className="coach-content" id="coach-content">
            <div className="coach-page-heading">
              <div>
                <p className="coach-eyebrow">JUDO CHILD LEAGUE</p>
                <h1>
                  {section === 'overview'
                    ? text('Кабинет тренера', 'Жаттықтырушы кабинеті')
                    : menu.find((item) => item.id === section)?.label}
                </h1>
                <p>
                  {profile?.clubName ??
                    text(
                      'Состав команды и заявки на турниры',
                      'Команда құрамы және турнир өтінімдері',
                    )}
                </p>
              </div>
              <div className="coach-actions">
                <button
                  className="coach-icon-button"
                  disabled={privatePending || command.busy}
                  aria-label={text('Обновить данные', 'Деректерді жаңарту')}
                  onClick={() =>
                    void refresh().catch((e) => setError(coachMessage(e, locale === 'kk')))
                  }
                >
                  <CoachIcon name="refresh" />
                </button>
                {['overview', 'tournaments', 'applications'].includes(section) && (
                  <button
                    className="solid-button"
                    disabled={blocked}
                    onClick={() => (available.length ? applyTo() : setSection('tournaments'))}
                  >
                    <CoachIcon name="plus" />
                    {text('Новая заявка', 'Жаңа өтінім')}
                  </button>
                )}
              </div>
            </div>
            {syncFailed && (
              <p className="coach-notice" role="status">
                {text(
                  'Не удалось обновить статусы. Показаны последние полученные данные.',
                  'Күйлерді жаңарту мүмкін болмады. Соңғы алынған деректер көрсетілген.',
                )}
              </p>
            )}
            {!!(error || command.error) && (
              <p role="alert" className="error-box">
                {error || coachMessage(command.error, locale === 'kk')}
              </p>
            )}
            {command.pending && (
              <div className="coach-notice">
                <button disabled={command.busy} onClick={() => void command.retry()}>
                  {text(
                    'Проверить сохранённую команду и повторить',
                    'Сақталған команданы тексеріп қайталау',
                  )}
                </button>
              </div>
            )}
            {section === 'overview' && (
              <>
                <div className="coach-stat-grid">
                  <button className="panel coach-stat" onClick={showApplication}>
                    <span>
                      <CoachIcon name="file" />
                      {text('Мои заявки', 'Менің өтінімдерім')}
                    </span>
                    <strong>{applications.length}</strong>
                    <small>{text('Все турниры команды', 'Команданың барлық турнирі')}</small>
                  </button>
                  <button
                    className="panel coach-stat"
                    onClick={() => {
                      setSection('applications');
                      setApplicationFilter('ACCEPTED');
                    }}
                  >
                    <span>
                      <CoachIcon name="check" />
                      {text('Принято участников', 'Қатысушылар қабылданды')}
                    </span>
                    <strong>{acceptedEntries}</strong>
                    <small>{text('Включены в состав турниров', 'Турнир құрамына қосылған')}</small>
                  </button>
                  <button
                    className="panel coach-stat"
                    onClick={() => {
                      setSection('applications');
                      setApplicationFilter('ACTION');
                    }}
                  >
                    <span>
                      <CoachIcon name="arrow" />
                      {text('Требуют действия', 'Әрекет қажет')}
                    </span>
                    <strong>{needsAction}</strong>
                    <small>
                      {text('Черновики, оплата, исправления', 'Жобалар, төлем, түзетулер')}
                    </small>
                  </button>
                </div>
                {(!profile?.hasIdentity || !profile?.hasAgreement) && (
                  <div className="coach-profile-prompt">
                    <span className="coach-prompt-icon">
                      <CoachIcon name="profile" />
                    </span>
                    <div>
                      <strong>
                        {text(
                          'Подготовьте профиль к подаче заявки',
                          'Өтінім беру үшін профильді дайындаңыз',
                        )}
                      </strong>
                      <p>
                        {text(
                          'Загрузите удостоверение и примите договор ответственности в профиле.',
                          'Профильде куәлігіңізді жүктеп, жауапкершілік келісімін қабылдаңыз.',
                        )}
                      </p>
                    </div>
                    <button onClick={() => setSection('profile')}>
                      {text('Открыть профиль', 'Профильді ашу')}
                      <CoachIcon name="arrow" />
                    </button>
                  </div>
                )}
                <div className="coach-section-heading">
                  <h2>{text('Ближайшие турниры', 'Алдағы турнирлер')}</h2>
                  <button className="coach-text-button" onClick={() => setSection('tournaments')}>
                    {text('Все турниры', 'Барлық турнирлер')}
                    <CoachIcon name="arrow" />
                  </button>
                </div>
              </>
            )}
            {['overview', 'tournaments'].includes(section) && (
              <>
                {(section === 'overview' ? upcoming : catalog).length ? (
                  <div className="coach-event-grid">
                    {(section === 'overview' ? upcoming.slice(0, 3) : catalog).map((t) => (
                      <CoachTournamentCard
                        key={t.id}
                        t={t}
                        application={applications.find((a) => a.tournamentId === t.id)}
                        disabled={blocked}
                        onApply={() => applyTo(t.id)}
                        onApplication={showApplication}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="panel coach-empty">
                    <span className="coach-empty-icon">
                      <CoachIcon name="trophy" />
                    </span>
                    <h3>{text('Пока нет доступных турниров', 'Әзірге қолжетімді турнир жоқ')}</h3>
                    <p>
                      {text(
                        'Турнир появится после публикации организатором.',
                        'Ұйымдастырушы жариялаған соң турнир осында пайда болады.',
                      )}
                    </p>
                  </div>
                )}
                {section === 'overview' && applications.length > 0 && (
                  <div className="coach-overview-applications">{applicationsView}</div>
                )}
              </>
            )}
            {user && (
              <CoachNotifications
                key={user.id}
                userId={user.id}
                active={section === 'notifications'}
                onUnread={setUnread}
                onOpen={(id) => {
                  setApplicationFilter('ALL');
                  setSection('applications');
                  setTimeout(
                    () =>
                      document
                        .getElementById('coach-application-' + id)
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                    0,
                  );
                }}
              />
            )}
            {section === 'applications' && <div ref={applicationAnchor}>{applicationsView}</div>}
            {section === 'profile' && (
              <div className="coach-profile-layout">
                <section className="panel coach-card coach-profile-panel">
                  <div className="coach-section-heading">
                    <h2>{text('Личные данные', 'Жеке деректер')}</h2>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void command.send('/coach/profile', {
                        id: crypto.randomUUID(),
                        expectedRevision: profile?.revision ?? 0,
                        name,
                        clubName,
                      });
                    }}
                  >
                    <fieldset disabled={blocked} className="coach-fields">
                      <label>
                        {text('ФИО', 'Аты-жөні')}
                        <input
                          required
                          minLength={2}
                          maxLength={80}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                        />
                      </label>
                      <label>
                        {text('Клуб', 'Клуб')}
                        <input
                          required
                          minLength={2}
                          maxLength={120}
                          value={clubName}
                          onChange={(e) => setClub(e.target.value)}
                        />
                      </label>
                    </fieldset>
                    <button className="coach-profile-primary" disabled={blocked}>
                      {text('Сохранить профиль', 'Профильді сақтау')}
                    </button>
                  </form>
                  <p>
                    {text('Телефон', 'Телефон')}:{' '}
                    {profile?.phone ?? text('Не привязан', 'Тіркелмеген')}{' '}
                    {!profile?.phone && user.role !== 'COACH' && (
                      <Link href="/coach/phone">
                        {text('Привязать телефон по SMS', 'Телефонды SMS арқылы тіркеу')}
                      </Link>
                    )}
                  </p>
                </section>
                <section className="panel coach-card coach-profile-panel coach-profile-identity">
                  <div className="coach-profile-card-heading">
                    <span className="coach-profile-card-icon">
                      <CoachIcon name="profile" />
                    </span>
                    <div>
                      <h2>{text('Удостоверение личности', 'Жеке куәлік')}</h2>
                      <p>
                        {text(
                          'Для подтверждения данных тренера',
                          'Жаттықтырушы деректерін растау үшін',
                        )}
                      </p>
                    </div>
                    <span
                      className={`coach-badge ${profile?.hasIdentity ? 'coach-badge--accepted' : 'coach-badge--waiting'}`}
                    >
                      {profile?.hasIdentity
                        ? text('Загружено', 'Жүктелген')
                        : text('Нужно загрузить', 'Жүктеу қажет')}
                    </span>
                  </div>
                  {profile?.clubName && (
                    <label className="coach-profile-upload">
                      {text(
                        'Удостоверение · JPEG/PNG/WebP/PDF до 5 МБ',
                        'Куәлік · JPEG/PNG/WebP/PDF 5 МБ дейін',
                      )}
                      <input
                        disabled={blocked}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void upload(f);
                        }}
                      />
                    </label>
                  )}
                  <p>
                    {profile?.hasIdentity
                      ? text('Удостоверение загружено.', 'Куәлік жүктелген.')
                      : text(
                          'Для отправки заявки загрузите удостоверение.',
                          'Өтінім жіберу үшін куәлігіңізді жүктеңіз.',
                        )}
                    {profile?.hasIdentity && (
                      <>
                        {' '}
                        <a href={`/api/v1/coach/profiles/${user.id}/document`}>
                          {text('Скачать свой документ', 'Өз құжатын жүктеу')}
                        </a>
                      </>
                    )}
                  </p>
                  <p className="field-note">
                    {text(
                      'Документ не публикуется. Его могут просматривать уполномоченные администраторы турниров, куда вы отправили заявку.',
                      'Құжат жарияланбайды. Оны өтінім жіберген турнирлердің уәкілетті әкімшілері көре алады.',
                    )}
                  </p>
                </section>
                {profile && (
                  <ProfileAgreement
                    key={`${profile.agreement.termsHash}:${locale}`}
                    agreement={profile.agreement}
                    consent={profile.agreementConsent}
                    accepted={profile.hasAgreement}
                    hasIdentity={profile.hasIdentity}
                    disabled={blocked}
                    error={command.error ? coachMessage(command.error, locale === 'kk') : ''}
                    canRetry={!!command.pending && !command.busy}
                    onRetry={command.retry}
                    onAccept={() =>
                      command.send('/coach/profile/agreement', {
                        id: crypto.randomUUID(),
                        expectedRevision: profile.revision,
                        accepted: true,
                        termsHash: profile.agreement.termsHash,
                      })
                    }
                  />
                )}
              </div>
            )}
            {section === 'security' && (
              <section className="panel coach-card coach-profile-panel">
                <form onSubmit={changePassword}>
                  <h3>{text('Изменить пароль', 'Құпиясөзді өзгерту')}</h3>
                  <fieldset disabled={blocked} className="coach-fields">
                    <label>
                      {text('Текущий пароль', 'Қазіргі құпиясөз')}
                      <input
                        type="password"
                        required
                        autoComplete="current-password"
                        value={oldPassword}
                        onChange={(e) => setOldPassword(e.target.value)}
                      />
                    </label>
                    <label>
                      {text(
                        'Новый пароль · минимум 12 символов',
                        'Жаңа құпиясөз · кемінде 12 таңба',
                      )}
                      <input
                        required
                        type="password"
                        minLength={12}
                        maxLength={128}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </label>
                    <label>
                      {text('Повторите пароль', 'Құпиясөзді қайталаңыз')}
                      <input
                        required
                        type="password"
                        minLength={12}
                        maxLength={128}
                        autoComplete="new-password"
                        value={repeat}
                        onChange={(e) => setRepeat(e.target.value)}
                      />
                    </label>
                  </fieldset>
                  <button disabled={blocked}>
                    {text(
                      'Изменить и завершить прежние сеансы',
                      'Өзгертіп, бұрынғы сеанстарды аяқтау',
                    )}
                  </button>
                </form>
              </section>
            )}
          </main>
          <footer className="coach-footer">
            Judo Child League <span>{text('Кабинет тренера', 'Жаттықтырушы кабинеті')}</span>
          </footer>
        </div>
      </div>
    </div>
  );
}
