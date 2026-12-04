'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { request } from '../tournaments/api';
import { coachMessage } from './model';
import './coaches.css';
type Coach = {
  userId: string | null;
  manualApplicationId?: string;
  tournamentId?: string;
  clubName: string;
  hasIdentity: boolean;
  user: { name: string; phone: string | null; phoneVerifiedAt: string | null };
};
export function AdminCoachDirectory() {
  const { text, locale } = useLanguage();
  const [coaches, setCoaches] = useState<Coach[]>([]),
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [filter, setFilter] = useState('ALL'),
    [retry, setRetry] = useState(0),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    request<Coach[]>('/coach/directory', undefined, controller.signal)
      .then(setCoaches)
      .catch((e) => {
        if (!controller.signal.aborted) setError(coachMessage(e, locale === 'kk'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [locale, retry]);
  const needle = query.normalize('NFKC').trim().toLocaleLowerCase();
  const shown = coaches.filter(
    (c) =>
      (filter === 'ALL' ||
        (filter === 'MANUAL'
          ? !c.userId
          : filter === 'DOCUMENT'
            ? c.hasIdentity
            : !c.hasIdentity)) &&
      `${c.user.name} ${c.clubName} ${c.user.phone ?? ''}`
        .normalize('NFKC')
        .toLocaleLowerCase()
        .includes(needle),
  );
  return (
    <div className="coach-admin-directory">
      <header className="coach-section-heading">
        <div>
          <h1>{text('Тренеры', 'Жаттықтырушылар')}</h1>
          <p>
            {text(
              'Карточки тренеров, документы и заявки команд',
              'Жаттықтырушы карточкалары, құжаттар және команда өтінімдері',
            )}
          </p>
        </div>
        <button disabled={loading} onClick={() => setRetry((v) => v + 1)}>
          {text('Обновить', 'Жаңарту')}
        </button>
      </header>
      <section className="panel coach-card">
        <div className="coach-admin-directory-filters">
          <label>
            {text('Поиск', 'Іздеу')}
            <input
              type="search"
              placeholder={text('ФИО, клуб или телефон', 'Аты-жөні, клуб немесе телефон')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            {text('Показать', 'Көрсету')}
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="ALL">{text('Все записи', 'Барлық жазба')}</option>
              <option value="DOCUMENT">{text('С удостоверением', 'Куәлігі бар')}</option>
              <option value="MISSING">{text('Без удостоверения', 'Куәлігі жоқ')}</option>
              <option value="MANUAL">{text('Ручные заявки', 'Қолмен өтінімдер')}</option>
            </select>
          </label>
          <span>
            {shown.length} / {coaches.length}
          </span>
        </div>
        {error && (
          <p className="error-box" role="alert">
            {error}
          </p>
        )}
        {loading && (
          <p role="status">{text('Загружаем тренеров…', 'Жаттықтырушылар жүктелуде…')}</p>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{text('Тренер / представитель', 'Жаттықтырушы / өкіл')}</th>
                <th>{text('Клуб', 'Клуб')}</th>
                <th>{text('Телефон', 'Телефон')}</th>
                <th>{text('Удостоверение', 'Куәлік')}</th>
                <th>{text('Карточка', 'Карточка')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const href = `/admin/coaches/${c.userId ? 'profile' : 'manual'}/${c.userId ?? c.manualApplicationId}`;
                return (
                  <tr key={c.userId ?? c.manualApplicationId}>
                    <td>
                      <Link className="coach-admin-name" href={href}>
                        {c.user.name}
                      </Link>
                      {!c.userId && (
                        <small className="coach-admin-manual-label">
                          {text('Ручная заявка · без аккаунта', 'Қолмен өтінім · аккаунтсыз')}
                        </small>
                      )}
                    </td>
                    <td>{c.clubName}</td>
                    <td>{c.user.phone ?? '—'}</td>
                    <td>
                      <span
                        className={`coach-badge ${c.hasIdentity ? 'coach-badge--accepted' : 'coach-badge--waiting'}`}
                      >
                        {c.hasIdentity
                          ? text('Загружено', 'Жүктелген')
                          : text('Не загружено', 'Жүктелмеген')}
                      </span>
                    </td>
                    <td>
                      <Link href={href}>{text('Открыть карточку', 'Карточканы ашу')} →</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!loading && !shown.length && (
          <p className="coach-admin-empty">
            {coaches.length
              ? text('По вашему запросу ничего не найдено.', 'Сұрауыңыз бойынша ештеңе табылмады.')
              : text(
                  'Тренеры и представители появятся после создания профиля или ручной заявки.',
                  'Профиль немесе қолмен өтінім құрылған соң жаттықтырушылар мен өкілдер пайда болады.',
                )}
          </p>
        )}
      </section>
    </div>
  );
}
