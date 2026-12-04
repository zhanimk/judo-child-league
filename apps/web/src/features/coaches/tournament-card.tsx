'use client';
import Link from 'next/link';
import { useLanguage } from '../../shared/i18n/provider';
import type { Application, CoachTournament } from './model';
import { applicationStatus } from './model';
import { CoachIcon } from './coach-icon';
import { registrationIsOpen, tournamentPhase, tournamentPhaseLabel } from './coach-status';
export function CoachTournamentCard({
  t,
  application,
  disabled,
  onApply,
  onApplication,
}: {
  t: CoachTournament;
  application?: Application;
  disabled: boolean;
  onApply: () => void;
  onApplication: () => void;
}) {
  const { text, locale } = useLanguage();
  const date = t.startDate ? new Date(t.startDate + 'T12:00:00') : null;
  const validDate = date && !Number.isNaN(date.getTime());
  const open = registrationIsOpen(t);
  return (
    <article className="coach-event-card panel">
      <div className="coach-event-top">
        <div className="coach-event-date">
          <strong>{validDate ? date.getDate() : '—'}</strong>
          <span>
            {validDate
              ? new Intl.DateTimeFormat(locale === 'kk' ? 'kk-KZ' : 'ru-RU', {
                  month: 'short',
                }).format(date)
              : text('ДАТА', 'КҮНІ')}
          </span>
        </div>
        <span className={`coach-badge coach-badge--${tournamentPhase(t).toLowerCase()}`}>
          {tournamentPhaseLabel(t, locale === 'kk')}
        </span>
      </div>
      <h3>{t.name}</h3>
      <p className="coach-event-place">
        {[t.city, t.venue].filter(Boolean).join(' · ') ||
          text('Место уточняется', 'Өтетін орын нақтылануда')}
      </p>
      <div className="coach-event-meta">
        <span>
          {t.categories.length} {text('категорий', 'санат')}
        </span>
        <span>
          {open
            ? text('Приём заявок открыт', 'Өтінім қабылдау ашық')
            : text('Приём заявок закрыт', 'Өтінім қабылдау жабық')}
        </span>
      </div>
      {application ? (
        <div className="coach-event-application">
          <CoachIcon name="check" />
          <span>{applicationStatus(application.status, locale === 'kk')}</span>
        </div>
      ) : (
        t.registrationSettings && (
          <p className="coach-event-price">
            <strong>{t.registrationSettings.priceTenge.toLocaleString('ru-RU')} ₸</strong> /{' '}
            {t.registrationSettings.priceUnit === 'TEAM'
              ? text('команда', 'команда')
              : text('спортсмен', 'спортшы')}
          </p>
        )
      )}
      <div className="coach-event-footer">
        {application ? (
          <button className="solid-button" disabled={disabled} onClick={onApplication}>
            {text('Моя заявка', 'Менің өтінімім')}
            <CoachIcon name="arrow" />
          </button>
        ) : (
          <button className="solid-button" disabled={disabled || !open} onClick={onApply}>
            {open ? text('Подать заявку', 'Өтінім беру') : text('Приём закрыт', 'Қабылдау жабық')}
            {open && <CoachIcon name="arrow" />}
          </button>
        )}
        {t.publiclyVisible && (
          <Link href={`/public/tournaments/${t.id}`}>
            {text('Сетки и результаты', 'Торлар мен нәтижелер')}
          </Link>
        )}
      </div>
    </article>
  );
}
