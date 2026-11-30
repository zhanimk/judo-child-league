'use client';
import { CountryFlag } from '../../shared/ui/country-flag';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { request } from '../tournaments/api';
import { pollSnapshots } from '../../shared/live/snapshot-poller';
import { subscribeTournament } from '../../shared/live/subscribe';
import './announcer.css';
type Person = { firstName: string; lastName: string; club: string };
type Bout = {
  id: string;
  number: number | null;
  category: string;
  white: Person | null;
  blue: Person | null;
  offlineActive?: boolean;
  blockedByRound?: boolean;
  athleteBusy?: boolean;
  restUntil?: number | null;
};
type Snapshot = {
  name: string;
  capturedAt: string;
  status: string;
  tatamis: { id: string; number: number; current: Bout | null; next: Bout[] }[];
};
export function Announcer({ tournamentId }: { tournamentId: string }) {
  const { text } = useLanguage();
  const [data, setData] = useState<Snapshot | null>(null),
    [connected, setConnected] = useState(false),
    [now, setNow] = useState(0);
  useEffect(() => {
    setData(null);
    setConnected(false);
    const poller = pollSnapshots(
      () => request<Snapshot>(`/tournaments/${tournamentId}/control/announcer`),
      (snapshot) => {
        setData(snapshot);
        setConnected(true);
        setNow(Date.now());
      },
      () => setConnected(false),
      3000,
    );
    const unsubscribe = subscribeTournament(tournamentId, () => void poller.refresh());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    void poller.refresh();
    return () => {
      clearInterval(timer);
      poller.stop();
      unsubscribe();
    };
  }, [tournamentId]);
  function bout(value: Bout | null | undefined, label: string) {
    return (
      <section className="announcer-bout">
        <h3>{label}</h3>
        {!value ? (
          <p>{text('Пара пока не определена', 'Жұп әлі анықталмаған')}</p>
        ) : (
          <>
            <p>
              <strong>№ {value.number ?? '—'}</strong> · {value.category}
            </p>
            {(['white', 'blue'] as const).map((side) => (
              <div className={`announcer-${side}`} key={side}>
                <span>
                  {side === 'white'
                    ? text('Белое кимоно', 'Ақ кимоно')
                    : text('Синее кимоно', 'Көк кимоно')}
                </span>
                <strong>
                  {value[side] && <CountryFlag />}
                  {value[side] ? `${value[side]!.lastName} ${value[side]!.firstName}` : '—'}
                </strong>
                <small>{value[side]?.club}</small>
              </div>
            ))}
            {value.blockedByRound && (
              <p className="announcer-wait">
                {text('Ожидание предыдущего круга', 'Алдыңғы айналымды күту')}
              </p>
            )}
            {value.athleteBusy && (
              <p className="announcer-wait">
                {text('Спортсмен ещё на другой схватке', 'Спортшы әлі басқа белдесуде')}
              </p>
            )}
            {!!value.restUntil && value.restUntil > now && (
              <p className="announcer-wait">
                {text('Отдых', 'Демалыс')}: {Math.ceil((value.restUntil - now) / 60000)}{' '}
                {text('мин', 'мин')}
              </p>
            )}
            {value.offlineActive && (
              <p className="announcer-wait">
                {text(
                  'Пульт работает автономно — ожидается сверка',
                  'Пульт автономды жұмыс істейді — тексеру күтілуде',
                )}
              </p>
            )}
          </>
        )}
      </section>
    );
  }
  return (
    <section
      className="announcer-page"
      aria-label={text('Экран объявляющего', 'Жариялаушы экраны')}
    >
      <div className="page-heading">
        <div>
          <h1>{text('Экран объявляющего', 'Жариялаушы экраны')}</h1>
          <p>{data?.name}</p>
        </div>
        <Link href={`/tournaments/${tournamentId}`}>
          {text('Вернуться в турнир', 'Турнирге оралу')}
        </Link>
      </div>
      <p>
        {text(
          'Очередь обновляется автоматически. Номера схваток указаны внутри категории. Экран не управляет схватками.',
          'Кезек автоматты жаңартылады. Белдесу нөмірлері санат ішінде көрсетілген. Экран белдесулерді басқармайды.',
        )}
      </p>
      {!connected && (
        <p role="alert" className="error-box">
          {text(
            'Нет свежих данных сервера. Не объявляйте пары по устаревшему списку.',
            'Сервердің жаңа деректері жоқ. Ескірген тізім бойынша жұптарды жарияламаңыз.',
          )}
        </p>
      )}
      {data ? (
        <>
          <p>
            {text('Обновлено', 'Жаңартылды')}: {new Date(data.capturedAt).toLocaleTimeString()}
          </p>
          <div className={`announcer-grid${connected ? '' : ' announcer-stale'}`}>
            {data.tatamis.map((mat) => (
              <article className="panel" key={mat.id}>
                <h2>
                  {text('Татами', 'Татами')} {mat.number}
                </h2>
                {bout(mat.current, text('Сейчас', 'Қазір'))}
                {bout(mat.next[0], text('Следующая пара', 'Келесі жұп'))}
                {bout(mat.next[1], text('Приготовиться', 'Дайындалу'))}
              </article>
            ))}
          </div>
        </>
      ) : (
        <p role="status">{text('Загрузка очереди…', 'Кезек жүктелуде…')}</p>
      )}
    </section>
  );
}
