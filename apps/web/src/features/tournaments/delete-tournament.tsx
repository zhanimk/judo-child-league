'use client';
import { useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { useAdministrationCommand } from './use-administration-command';
import type { Tournament } from './types';
export function DeleteTournament({
  tournament,
  onDeleted,
}: {
  tournament: Tournament;
  onDeleted: () => Promise<void>;
}) {
  const { text } = useLanguage();
  const [opened, setOpened] = useState(false),
    [name, setName] = useState('');
  const command = useAdministrationCommand(tournament.id, onDeleted);
  return (
    <div className={`tournament-delete${opened ? ' is-open' : ''}`}>
      {command.notice}
      {!opened ? (
        <button
          className="tournament-delete-trigger"
          type="button"
          aria-expanded={opened}
          disabled={command.blocked}
          onClick={() => setOpened(true)}
        >
          {text('Удалить турнир полностью', 'Турнирді толық жою')}
        </button>
      ) : (
        <>
          <p>
            {text(
              'Будут удалены участники этого турнира, сетки, результаты, PDF и доступ пультов. Обычной отмены нет. Технический резервный снимок и аудит сохранятся.',
              'Осы турнирдің қатысушылары, торлары, нәтижелері, PDF және пульт рұқсаттары жойылады. Қалыпты қайтару жоқ. Техникалық резервтік көшірме мен аудит сақталады.',
            )}
          </p>
          <p>
            {tournament.categories.length} {text('категорий', 'санат')} ·{' '}
            {tournament.categories.reduce(
              (sum, category) => sum + (category._count?.entries ?? 0),
              0,
            )}{' '}
            {text('участников', 'қатысушы')}
          </p>
          <label>
            {text('Введите точное название турнира', 'Турнирдің нақты атауын енгізіңіз')}
            <input
              disabled={command.blocked}
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
            />
          </label>
          <button
            type="button"
            disabled={command.blocked || name !== tournament.name}
            onClick={() =>
              void command.send('DELETE_TOURNAMENT', {
                expectedRevision: tournament.administrationRevision,
                confirmationName: name,
              })
            }
          >
            {text('Подтвердить полное удаление', 'Толық жоюды растау')}
          </button>
          <button
            type="button"
            disabled={command.blocked}
            onClick={() => {
              setOpened(false);
              setName('');
            }}
          >
            {text('Отмена', 'Бас тарту')}
          </button>
        </>
      )}
    </div>
  );
}
