'use client';
import { useState } from 'react';
import styles from './tournament-details-editor.module.css';
import { useLanguage } from '../../shared/i18n/provider';
import type { Tournament } from './types';
import type { AdministrationOperation } from './administration-command';

export function TournamentDetailsEditor({
  tournament,
  blocked,
  send,
}: {
  tournament: Tournament;
  blocked: boolean;
  send: (
    operation: AdministrationOperation,
    payload: { expectedRevision: number; [key: string]: unknown },
  ) => Promise<void>;
}) {
  const { text } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [baseRevision, setBaseRevision] = useState(tournament.administrationRevision);
  const [fields, setFields] = useState({
    name: tournament.name,
    city: tournament.city,
    venue: tournament.venue,
    startDate: tournament.startDate,
    endDate: tournament.endDate,
  });
  const [categoryId, setCategoryId] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const fieldLabels = {
    name: ['Название', 'Атауы'],
    city: ['Город', 'Қала'],
    venue: ['Место проведения', 'Өтетін орын'],
    startDate: ['Начало', 'Басталуы'],
    endDate: ['Окончание', 'Аяқталуы'],
  } as const;
  const stale = editing && baseRevision !== tournament.administrationRevision;
  return (
    <section className={`panel ${styles.card}`}>
      <div className={styles.header}>
        <h2>{text('Данные турнира', 'Турнир деректері')}</h2>
        {!editing && (
          <button
            disabled={blocked}
            onClick={() => {
              setFields({
                name: tournament.name,
                city: tournament.city,
                venue: tournament.venue,
                startDate: tournament.startDate,
                endDate: tournament.endDate,
              });
              setBaseRevision(tournament.administrationRevision);
              setEditing(true);
            }}
          >
            {text('Редактировать', 'Өңдеу')}
          </button>
        )}
      </div>
      {!editing ? (
        <dl className={styles.summary}>
          {(['name', 'city', 'venue', 'startDate', 'endDate'] as const).map((key) => (
            <div key={key}>
              <dt>{text(fieldLabels[key][0], fieldLabels[key][1])}</dt>
              <dd>{tournament[key]}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className={styles.editor}>
          {stale && (
            <p role="alert">
              {text(
                'Данные изменились. Закройте редактирование и откройте заново, чтобы увидеть актуальные значения.',
                'Деректер өзгерді. Қазіргі мәндерді көру үшін өңдеуді жауып, қайта ашыңыз.',
              )}
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send('DETAILS', { ...fields, expectedRevision: baseRevision });
            }}
          >
            <fieldset className={styles.fields} disabled={blocked || stale}>
              {(['name', 'city', 'venue', 'startDate', 'endDate'] as const).map((key) => (
                <label key={key}>
                  {text(fieldLabels[key][0], fieldLabels[key][1])}
                  <input
                    required
                    type={key.endsWith('Date') ? 'date' : 'text'}
                    value={fields[key]}
                    min={key === 'endDate' ? fields.startDate : undefined}
                    maxLength={key === 'name' ? 120 : key === 'city' ? 80 : 160}
                    onChange={(event) => setFields({ ...fields, [key]: event.target.value })}
                  />
                </label>
              ))}
              <button className="solid-button">
                {text('Сохранить данные', 'Деректерді сақтау')}
              </button>
            </fieldset>
          </form>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send('CATEGORY_NAME', {
                categoryId,
                name: categoryName,
                expectedRevision: baseRevision,
              });
            }}
          >
            <fieldset className={styles.fields} disabled={blocked || stale}>
              <label>
                {text('Переименовать категорию', 'Санат атауын өзгерту')}
                <select
                  value={categoryId}
                  onChange={(event) => {
                    setCategoryId(event.target.value);
                    setCategoryName(
                      tournament.categories.find((c) => c.id === event.target.value)?.name ?? '',
                    );
                  }}
                >
                  <option value="">{text('Выберите категорию', 'Санатты таңдаңыз')}</option>
                  {tournament.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              {categoryId && (
                <label>
                  {text('Название категории', 'Санат атауы')}
                  <input
                    required
                    minLength={2}
                    maxLength={100}
                    value={categoryName}
                    onChange={(event) => setCategoryName(event.target.value)}
                  />
                </label>
              )}
              <button disabled={!categoryId}>{text('Сохранить название', 'Атауын сақтау')}</button>
            </fieldset>
          </form>
          <button type="button" disabled={blocked} onClick={() => setEditing(false)}>
            {text('Закрыть редактирование', 'Өңдеуді жабу')}
          </button>
        </div>
      )}
    </section>
  );
}
