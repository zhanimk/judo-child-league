'use client';

import { useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import type { Club, Tournament } from '../tournaments/types';
import type { PendingRosterCommand } from './roster-command';

type RenameCommand = Extract<PendingRosterCommand, { kind: 'club-rename' }>;
export function ClubNameEditor({
  tournament,
  club,
  pending,
  blocked,
  busy,
  error,
  onDeliver,
  onClose,
  onExportPending,
  retryDisabled,
}: {
  tournament: Tournament;
  club: Club;
  pending: RenameCommand | null;
  blocked: boolean;
  busy: boolean;
  error: string;
  onDeliver: (command: RenameCommand) => Promise<void>;
  onClose: () => void;
  onExportPending: () => void;
  retryDisabled: boolean;
}) {
  const { text } = useLanguage();
  const [name, setName] = useState(pending?.payload.name ?? club.name);
  const [review, setReview] = useState<{ before: string; after: string; revision: number } | null>(
    null,
  );
  const clean = name.normalize('NFKC').trim().replace(/\s+/g, ' ');
  const valid = clean.length >= 2 && clean.length <= 120 && clean !== club.name;
  const reviewed =
    !!review &&
    review.before === club.name &&
    review.after === clean &&
    review.revision === tournament.rosterRevision;
  return (
    <form
      className="roster-club-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (blocked || !valid) return;
        if (!reviewed) {
          setReview({ before: club.name, after: clean, revision: tournament.rosterRevision });
          return;
        }
        void onDeliver({
          kind: 'club-rename',
          tournamentId: tournament.id,
          clubId: club.id,
          previousName: club.name,
          payload: { id: crypto.randomUUID(), expectedRevision: review.revision, name: clean },
        });
      }}
    >
      <h3>{text('Название клуба', 'Клуб атауы')}</h3>
      <p className="field-note">
        {text(
          'Название изменится у участников этого клуба только в этом турнире. Сетки и результаты сохранятся. Ранее созданные PDF останутся без изменений.',
          'Атау тек осы турнирдегі клуб қатысушыларында өзгереді. Торлар мен нәтижелер сақталады. Бұрын жасалған PDF өзгермейді.',
        )}
      </p>
      <label>
        {text('Новое название', 'Жаңа атау')}
        <input
          value={name}
          minLength={2}
          maxLength={120}
          required
          disabled={blocked}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      {reviewed && (
        <p className="roster-club-name-preview" role="status">
          <span>{review.before}</span>
          <span aria-hidden="true"> → </span>
          <strong>{review.after}</strong>
        </p>
      )}
      {error && (
        <p className="error-box" role="alert">
          {error}
        </p>
      )}
      {pending ? (
        <div className="roster-pending">
          <p>
            {text(
              'Результат отправки не подтверждён. Проверьте сохранённую команду.',
              'Жіберу нәтижесі расталмады. Сақталған команданы тексеріңіз.',
            )}
          </p>
          <div className="roster-actions">
            <button type="button" disabled={retryDisabled} onClick={() => void onDeliver(pending)}>
              {text('Проверить результат', 'Нәтижені тексеру')}
            </button>
            <button type="button" onClick={onExportPending}>
              {text('Скачать команду', 'Команданы жүктеу')}
            </button>
          </div>
        </div>
      ) : (
        <div className="roster-actions">
          <button type="submit" className="solid-button" disabled={blocked || !valid}>
            {busy
              ? text('Сохраняем…', 'Сақталуда…')
              : reviewed
                ? text('Подтвердить название', 'Атауды растау')
                : text('Проверить название', 'Атауды тексеру')}
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            {text('Отмена', 'Бас тарту')}
          </button>
        </div>
      )}
    </form>
  );
}
