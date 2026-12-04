'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '../../shared/i18n/provider';
import {
  blankApplicationRow,
  type Application,
  type CoachTournament,
  type ApplicationRow,
} from './model';
export function ApplicationEditor({
  application,
  defaultTournamentId,
  tournaments,
  manual,
  amendment = false,
  defaultName = '',
  defaultClub = '',
  disabled,
  onSave,
  onCancel,
}: {
  application?: Application;
  defaultTournamentId?: string;
  tournaments: CoachTournament[];
  manual: boolean;
  amendment?: boolean;
  defaultName?: string;
  defaultClub?: string;
  disabled: boolean;
  onSave: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const { text } = useLanguage();
  const [id] = useState(() => application?.id ?? crypto.randomUUID()),
    [tournamentId, setTournament] = useState(
      application?.tournamentId ?? defaultTournamentId ?? tournaments[0]?.id ?? '',
    ),
    [coachName, setName] = useState(application?.coachName ?? defaultName),
    [clubName, setClub] = useState(application?.clubName ?? defaultClub),
    [rows, setRows] = useState<ApplicationRow[]>(
      () => application?.rows ?? [blankApplicationRow()],
    );
  const [responsibilityBasis, setBasis] = useState('');
  const [responsibilityAccepted, setResponsibilityAccepted] = useState(false);
  const tournament = tournaments.find((t) => t.id === tournamentId);
  function change(id: string, value: Partial<ApplicationRow>) {
    setRows(rows.map((r) => (r.id === id ? { ...r, ...value } : r)));
  }
  return (
    <form
      className="panel coach-card"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(id, {
          id: crypto.randomUUID(),
          expectedRevision: application?.revision ?? 0,
          source: manual ? 'ADMIN' : 'COACH',
          tournamentId,
          coachName,
          clubName,
          ...(amendment ? { responsibilityBasis, responsibilityAccepted } : {}),
          rows: rows.map(({ entryId, ...row }) => row),
        });
      }}
    >
      <h2>
        {manual
          ? text('Ручная заявка администратора', 'Әкімшінің қолмен өтінімі')
          : text('Состав заявки', 'Өтінім құрамы')}
      </h2>
      <fieldset disabled={disabled} className="coach-fields">
        <label>
          {text('Турнир', 'Турнир')}
          <select
            required
            disabled={!!application}
            value={tournamentId}
            onChange={(e) => {
              setTournament(e.target.value);
              setRows([blankApplicationRow()]);
            }}
          >
            <option value="">—</option>
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text('ФИО тренера / представителя', 'Жаттықтырушы / өкілдің аты-жөні')}
          <input
            disabled={!manual}
            required
            minLength={2}
            maxLength={80}
            value={coachName}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {text('Клуб / команда', 'Клуб / команда')}
          <input
            required
            minLength={2}
            maxLength={120}
            value={clubName}
            onChange={(e) => setClub(e.target.value)}
          />
        </label>
      </fieldset>
      <div className="coach-rows">
        <table>
          <thead>
            <tr>
              {[
                text('Фамилия', 'Тегі'),
                text('Имя', 'Аты'),
                text('Год', 'Жылы'),
                text('Пол', 'Жынысы'),
                text('Категория', 'Санат'),
                '',
              ].map((v, i) => (
                <th key={i}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td>
                  <input
                    disabled={disabled || !!r.entryId}
                    required
                    maxLength={80}
                    aria-label={`${text('Фамилия', 'Тегі')} ${i + 1}`}
                    value={r.lastName}
                    onChange={(e) => change(r.id, { lastName: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    disabled={disabled || !!r.entryId}
                    required
                    maxLength={80}
                    aria-label={`${text('Имя', 'Аты')} ${i + 1}`}
                    value={r.firstName}
                    onChange={(e) => change(r.id, { firstName: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    disabled={disabled || !!r.entryId}
                    required
                    type="number"
                    min={1900}
                    max={2100}
                    aria-label={`${text('Год рождения', 'Туған жылы')} ${i + 1}`}
                    value={r.birthYear || ''}
                    onChange={(e) => change(r.id, { birthYear: Number(e.target.value) })}
                  />
                </td>
                <td>
                  <select
                    disabled={disabled || !!r.entryId}
                    aria-label={`${text('Пол', 'Жынысы')} ${i + 1}`}
                    value={r.gender}
                    onChange={(e) => change(r.id, { gender: e.target.value as 'MALE' | 'FEMALE' })}
                  >
                    <option value="MALE">{text('Мужской', 'Ер')}</option>
                    <option value="FEMALE">{text('Женский', 'Әйел')}</option>
                  </select>
                </td>
                <td>
                  <select
                    disabled={disabled || !!r.entryId}
                    required
                    aria-label={`${text('Категория', 'Санат')} ${i + 1}`}
                    value={r.categoryId}
                    onChange={(e) => change(r.id, { categoryId: e.target.value })}
                  >
                    <option value="">—</option>
                    {tournament?.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    disabled={disabled || !!r.entryId || rows.length === 1}
                    onClick={() => setRows(rows.filter((x) => x.id !== r.id))}
                  >
                    {text('Убрать', 'Алу')}
                  </button>
                  {manual && r.entryId && (
                    <Link
                      href={`/tournaments/${tournamentId}?section=applications&entry=${r.entryId}#entry-${r.entryId}`}
                    >
                      {text('Изменить участника', 'Қатысушыны өзгерту')}
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {amendment && (
        <label>
          {text(
            'Комментарий администратора (необязательно)',
            'Әкімші түсініктемесі (міндетті емес)',
          )}
          <textarea
            maxLength={1000}
            value={responsibilityBasis}
            onChange={(e) => setBasis(e.target.value)}
          />
        </label>
      )}
      {amendment && (
        <>
          <p>
            {text('Новая стоимость заявки', 'Өтінімнің жаңа құны')}:{' '}
            {application?.conditions?.priceUnit === 'TEAM'
              ? application.conditions.amountTenge
              : (application?.conditions?.priceTenge ?? 0) * rows.length}{' '}
            ₸ · {text('Уже оплачено', 'Төленген')}: {application?.paidAmount ?? 0} ₸
          </p>
          <label>
            <input
              type="checkbox"
              required
              checked={responsibilityAccepted}
              onChange={(e) => setResponsibilityAccepted(e.target.checked)}
            />
            {text(
              'Подтверждаю изменения состава и ответственности как администратор',
              'Құрам мен жауапкершілік өзгерістерін әкімші ретінде растаймын',
            )}
          </label>
        </>
      )}
      <div className="coach-actions">
        <button
          type="button"
          disabled={disabled || rows.length >= 128}
          onClick={() => setRows([...rows, blankApplicationRow()])}
        >
          {text('Добавить строку', 'Жол қосу')}
        </button>
        <button
          className="solid-button"
          disabled={disabled || (amendment && !responsibilityAccepted)}
        >
          {text('Сохранить черновик', 'Жобаны сақтау')}
        </button>
        <button type="button" disabled={disabled} onClick={onCancel}>
          {text('Закрыть', 'Жабу')}
        </button>
      </div>
    </form>
  );
}
