'use client';
import { TournamentLogo } from '../../components/layout/tournament-logo';
import { ThemeSwitch } from '../../shared/theme/provider';
import { PublicInformation } from './public-information';
import { Brand } from '../../components/layout/brand';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { PublicParticipants } from './public-participants';
import { PublicProtocols } from './public-protocols';
import { SpectatorQueue } from './spectator-queue';
import { type Draw } from '@judo/engine/draw';
import { PublicResults } from './public-results';
import { type ResultContest } from '../live/results-table';
import { LiveBoard } from '../live/live-board';
import { subscribeTournament } from '../../shared/live/subscribe';
import { pollSnapshots } from '../../shared/live/snapshot-poller';
import { ApiError, request } from '../tournaments/api';
import type { Entry } from '../tournaments/types';
import { LanguageSwitch, useLanguage } from '../../shared/i18n/provider';
import { type QueueItem } from '../tatamis/queue-view';
import { CompetitionDraw } from '../draws/competition-draw';

import '../../components/layout/platform.css';
import './public.css';
import './public-layout.css';
type Summary = {
  logoData?: string;
  id: string;
  name: string;
  city: string;
  venue: string;
  startDate: string;
  endDate: string;
  tatamiCount: number;
};
export type PublicTournament = Summary & {
  tatamis: { id: string; number: number; queue: QueueItem[] }[];
  categories: {
    id: string;
    name: string;
    format: string;
    entries: Entry[];
    draw: null | {
      snapshot: Draw;
      contests: (ResultContest & { tatamiId: string | null })[];
    };
  }[];
};
function Frame({ children }: { children: ReactNode }) {
  const { text } = useLanguage();
  return (
    <div className="platform public-site">
      <a className="skip-link" href="#public-content">
        {text('К содержимому', 'Мазмұнға өту')}
      </a>
      <header className="public-header">
        <Link href="/public" className="public-brand">
          <Brand />
        </Link>
        <nav
          className="public-header-nav"
          aria-label={text('Публичная навигация', 'Көрермен навигациясы')}
        >
          <Link href="/public#public-tournament-catalog">
            {text('Соревнования', 'Жарыстар')} <span aria-hidden="true">↗</span>
          </Link>
          <Link href="/coach/login" className="public-coach-login">
            {text('Вход тренера', 'Жаттықтырушыға кіру')}
          </Link>
        </nav>
        <div className="public-header-tools">
          <span className="public-viewer-label">{text('Для зрителей', 'Көрермендерге')}</span>
          <ThemeSwitch />
          <LanguageSwitch />
        </div>
      </header>
      <main id="public-content" className="public-main">
        {children}
      </main>
      <footer className="public-footer">
        <span>Judo Child League</span>
        <span>
          {text('Соревнования · участники · результаты', 'Жарыстар · қатысушылар · нәтижелер')}
        </span>
      </footer>
    </div>
  );
}
export function PublicCatalog() {
  const { text, locale } = useLanguage();
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<Summary[] | null>(null),
    [error, setError] = useState(false),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    setError(false);
    const poller = pollSnapshots(
      () => request<Summary[]>('/public/tournaments'),
      (r) => {
        setRows(r);
        setError(false);
      },
      () => setError(true),
      5000,
    );
    void poller.refresh();
    return () => poller.stop();
  }, [retry]);
  const shown = rows?.filter((row) =>
    `${row.name} ${row.city} ${row.venue}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${value}T12:00:00Z`));
  return (
    <Frame>
      <div className="public-hero">
        <div className="public-hero-copy">
          <div className="public-country-emblem">
            <span className="public-country-flag">
              <img
                src="/flags/kz.svg"
                width={96}
                height={48}
                alt={text('Флаг Казахстана', 'Қазақстан туы')}
              />
            </span>
          </div>
          <p className="kicker">JUDO CHILD LEAGUE · {text('СОРЕВНОВАНИЯ', 'ЖАРЫСТАР')}</p>
          <h1>
            {text('Каждая схватка —', 'Әр белдесу —')}
            <br />
            <em>{text('новая история.', 'жаңа тарих.')}</em>
          </h1>
          <p className="public-hero-description">
            {text(
              'Поддерживайте своих. Следите за схватками, находите спортсменов и узнавайте результаты — без регистрации.',
              'Өз спортшыларыңызға қолдау көрсетіңіз. Белдесулерді көріңіз, қатысушыларды табыңыз, нәтижелерді біліңіз — тіркелусіз.',
            )}
          </p>
          <a className="public-hero-action" href="#public-tournament-catalog">
            {text('Найти соревнование', 'Жарысты табу')} <span aria-hidden="true">↓</span>
          </a>
        </div>
        <div className="public-hero-art" aria-hidden="true">
          <div className="public-tatami-mark">
            <span>JUDO</span>
            <Image src="/brand/jcl-logo.jpg" alt="" width={192} height={192} />
          </div>
          <span className="public-art-caption">CHILD LEAGUE</span>
        </div>
      </div>
      <div className="public-catalog-search" id="public-tournament-catalog">
        <label>
          {text('Найти соревнование', 'Жарысты табу')}
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={text(
              'Название турнира, город или место проведения',
              'Турнир атауы, қала немесе өтетін орын',
            )}
          />
        </label>
        {shown && (
          <span role="status">
            {text('Найдено', 'Табылды')}: {shown.length}
          </span>
        )}
      </div>
      {error ? (
        <p className="error-box" role="alert">
          {text('Не удалось загрузить турниры.', 'Турнирлерді жүктеу мүмкін болмады.')}{' '}
          <button onClick={() => setRetry((v) => v + 1)}>{text('Повторить', 'Қайталау')}</button>
        </p>
      ) : !rows ? (
        <p role="status">{text('Загрузка…', 'Жүктелуде…')}</p>
      ) : !rows.length ? (
        <section className="panel state-box">
          {text('Опубликованных турниров пока нет.', 'Жарияланған турнирлер әлі жоқ.')}
        </section>
      ) : (
        <div className="public-tournaments">
          {shown?.map((t) => (
            <Link
              className="panel public-tournament-card"
              href={`/public/tournaments/${t.id}`}
              key={t.id}
            >
              <div className="public-card-meta">
                <span>{date(t.startDate)}</span>
                <span>
                  {t.tatamiCount} {text('татами', 'татами')}
                </span>
              </div>
              <div className="tournament-identity">
                <TournamentLogo name={t.name} src={t.logoData} />
                <h2>{t.name}</h2>
              </div>
              <p>
                <strong>{t.city}</strong>
                <br />
                {t.venue}
              </p>
              <span>
                {text('Открыть соревнование', 'Жарысты ашу')} <b aria-hidden="true">→</b>
              </span>
            </Link>
          ))}
          {!shown?.length && (
            <div className="spectator-empty">
              <h2>{text('Соревнование не найдено', 'Жарыс табылмады')}</h2>
              <p>
                {text(
                  'Попробуйте другое название или город.',
                  'Басқа атауды немесе қаланы енгізіңіз.',
                )}
              </p>
              <button onClick={() => setSearch('')}>
                {text('Сбросить поиск', 'Іздеуді тазалау')}
              </button>
            </div>
          )}
        </div>
      )}
    </Frame>
  );
}
export function PublicHub({ id, resultsOnly = false }: { id: string; resultsOnly?: boolean }) {
  const { text } = useLanguage();
  const params = useSearchParams();
  const requestedTab = params.get('view');
  const tab = resultsOnly
    ? 'results'
    : requestedTab === 'information' ||
        requestedTab === 'entries' ||
        requestedTab === 'draw' ||
        requestedTab === 'protocols'
      ? requestedTab
      : 'tatamis';
  const [t, setT] = useState<PublicTournament | null>(null),
    [error, setError] = useState(false),
    [matId, setMatId] = useState(''),
    [categoryId, setCategoryId] = useState(''),
    [updated, setUpdated] = useState<Date | null>(null);
  useEffect(() => {
    setT(null);
    setError(false);
    setUpdated(null);
    const poller = pollSnapshots(
      () => request<PublicTournament>(`/public/tournaments/${id}`),
      (r) => {
        setT(r);
        setError(false);
        setUpdated(new Date());
      },
      (error) => {
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setT(null);
          setUpdated(null);
        }
        setError(true);
      },
      5000,
    );
    const unsubscribe = subscribeTournament(id, (e) => {
      if (e.kind !== 'state') void poller.refresh();
    });
    void poller.refresh();
    return () => {
      unsubscribe();
      poller.stop();
    };
  }, [id]);
  const mat = t?.tatamis.find((m) => m.id === matId) ?? t?.tatamis[0];
  const category =
    t?.categories.find((c) => c.id === (categoryId || params.get('category'))) ?? t?.categories[0];
  useEffect(() => {
    setCategoryId('');
  }, [params]);
  const entries =
    t?.categories.flatMap((c) =>
      c.entries
        .filter((e) => !e.archivedAt)
        .map((e) => ({ ...e, category: c.name, categoryId: c.id })),
    ) ?? [];
  const DrawView = CompetitionDraw;
  return (
    <Frame>
      <Link className="back-link" href="/public">
        ← {text('Все турниры', 'Барлық турнирлер')}
      </Link>
      {error && (
        <p className="error-box" role="alert">
          {t
            ? text(
                'Связь потеряна. Показаны последние полученные данные; повторяем подключение.',
                'Байланыс үзілді. Соңғы алынған деректер көрсетілген; қайта қосылудамыз.',
              )
            : text(
                'Турнир не опубликован или недоступен.',
                'Турнир жарияланбаған немесе қолжетімсіз.',
              )}
        </p>
      )}
      {!t ? (
        !error && <p role="status">{text('Загружаем турнир…', 'Турнир жүктелуде…')}</p>
      ) : (
        <>
          <div className="public-hero compact">
            <div className="public-event-heading">
              <p className="public-event-eyebrow">JUDO CHILD LEAGUE</p>
              <div className="tournament-identity">
                <TournamentLogo name={t.name} src={t.logoData} large />
                <h1>{t.name}</h1>
              </div>
              <p>
                {t.city} · {t.venue}
                <span className="public-date">
                  {t.startDate.split('-').reverse().join('.')}{' '}
                  {t.endDate !== t.startDate && '— ' + t.endDate.split('-').reverse().join('.')}
                </span>
              </p>
            </div>
            <div className="public-facts">
              <span>
                <b>{entries.length}</b> {text('участников', 'қатысушы')}
              </span>
              <span>
                <b>{t.categories.length}</b> {text('категорий', 'санат')}
              </span>
              <span>
                <b>{t.tatamis.length}</b> {text('татами', 'татами')}
              </span>
            </div>
          </div>
          <nav className="spectator-nav" aria-label={text('Разделы турнира', 'Турнир бөлімдері')}>
            {[
              ['information', text('О турнире', 'Турнир туралы')],
              ['tatamis', text('Смотреть схватки', 'Белдесулерді көру')],
              ['entries', text('Участники', 'Қатысушылар')],
              ['draw', text('Сетки', 'Торлар')],
              ['results', text('Результаты', 'Нәтижелер')],
              ['protocols', text('Документы PDF', 'PDF құжаттары')],
            ].map(([key, label]) => (
              <Link
                key={key}
                aria-current={tab === key ? 'page' : undefined}
                href={
                  key === 'results'
                    ? `/public/tournaments/${id}/results`
                    : `/public/tournaments/${id}?view=${key}`
                }
                scroll={false}
              >
                {label}
              </Link>
            ))}
          </nav>
          {resultsOnly ? (
            <PublicResults tournament={t} />
          ) : (
            <>
              {tab === 'information' && <PublicInformation id={id} />}
              {tab === 'tatamis' && (
                <>
                  <div className="spectator-section-heading">
                    <h2>{text('Выберите татами', 'Татамиді таңдаңыз')}</h2>
                    <span>
                      {text('Оценки обновляются автоматически', 'Бағалар автоматты жаңарады')}
                    </span>
                  </div>
                  <div
                    className="public-mats"
                    role="group"
                    aria-label={text('Выбор татами', 'Татами таңдау')}
                  >
                    {t.tatamis.map((m) => (
                      <button
                        className={mat?.id === m.id ? 'selected' : ''}
                        key={m.id}
                        aria-pressed={mat?.id === m.id}
                        onClick={() => setMatId(m.id)}
                      >
                        <span>ТАТАМИ {m.number}</span>
                        <small>
                          {mat?.id === m.id
                            ? text('✓ Вы смотрите', '✓ Көріп отырсыз')
                            : text('Смотреть →', 'Көру →')}
                        </small>
                      </button>
                    ))}
                  </div>
                  {!mat && (
                    <p className="spectator-empty">
                      {text(
                        'Татами появятся после настройки турнира.',
                        'Татами турнир бапталғаннан кейін пайда болады.',
                      )}
                    </p>
                  )}
                  {mat && (
                    <>
                      <section
                        className="spectator-live"
                        aria-label={`${text('Табло татами', 'Татами таблосы')} ${mat.number}`}
                      >
                        <LiveBoard key={mat.id} tatamiId={mat.id} />
                      </section>
                      <SpectatorQueue key={mat.id} items={mat.queue} />
                    </>
                  )}
                </>
              )}
              {tab === 'entries' && <PublicParticipants tournament={t} />}
              {tab === 'protocols' && <PublicProtocols key={id} tournamentId={id} />}
              {tab === 'draw' && (
                <section className="spectator-section public-draw-panel">
                  <h2>{text('Сетка категории', 'Санат торы')}</h2>
                  <label>
                    {text('Категория', 'Санат')}
                    <select
                      value={category?.id ?? ''}
                      onChange={(e) => setCategoryId(e.target.value)}
                    >
                      {t.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.entries.length}
                        </option>
                      ))}
                    </select>
                  </label>
                  {category?.draw ? (
                    <>
                      <DrawView
                        key={category.id}
                        draw={category.draw.snapshot}
                        entries={category.entries}
                        contests={category.draw.contests}
                        tatamis={t.tatamis}
                        busy={false}
                        canAssign={false}
                        readOnly
                        onAssign={() => {}}
                      />
                    </>
                  ) : (
                    <p className="state-box">
                      {text(
                        'Администратор ещё не опубликовал сетку этой категории.',
                        'Әкімші бұл санаттың торын әлі жариялаған жоқ.',
                      )}
                    </p>
                  )}
                </section>
              )}
            </>
          )}
          <p className="public-update">
            {text('Данные обновлены', 'Деректер жаңартылды')} ·{' '}
            {updated?.toLocaleTimeString(text('ru-RU', 'kk-KZ'))}
          </p>
        </>
      )}
    </Frame>
  );
}
