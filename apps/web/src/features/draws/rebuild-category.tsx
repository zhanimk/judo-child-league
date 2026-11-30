'use client';
import { useState } from 'react';
import type { Draw } from '@judo/engine/draw';
import { useLanguage } from '../../shared/i18n/provider';
import { request } from '../tournaments/api';
import type { Entry } from '../tournaments/types';
import type { AdministrationOperation } from '../tournaments/administration-command';
import { CompetitionDraw } from './competition-draw';
export type RebuildSender = (
  operation: AdministrationOperation,
  payload: { expectedRevision: number; [key: string]: unknown },
) => Promise<void>;
type Impact = {
  expectedRevision: number;
  expectedVersion: number;
  impactToken: string;
  entryId: string;
  entries: Entry[];
  snapshot: Draw;
  oldContestCount: number;
};
export function RebuildCategory({
  tournamentId,
  categoryId,
  entries,
  disabled,
  send,
}: {
  tournamentId: string;
  categoryId: string;
  entries: Entry[];
  disabled: boolean;
  send: RebuildSender;
}) {
  const { text } = useLanguage();
  const [entryId, setEntryId] = useState(''),
    [impact, setImpact] = useState<Impact | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <details className="draw-bottom-section">
      <summary>
        {text('Удалить участника и пересоздать сетку', 'Қатысушыны алып тастап, торды қайта құру')}
      </summary>
      <p>
        {text(
          'Доступно до начала первой схватки этой категории. Старый состав и сетка сохранятся в истории. После начала борьбы используйте снятие с дальнейшего участия.',
          'Осы санаттың алғашқы белдесуі басталғанға дейін қолжетімді. Бұрынғы құрам мен тор тарихта сақталады. Белдесу басталса, әрі қарай қатысудан шығаруды қолданыңыз.',
        )}
      </p>
      <label>
        {text('Участник', 'Қатысушы')}
        <select
          disabled={disabled || busy}
          value={entryId}
          onChange={(event) => {
            setEntryId(event.target.value);
            setImpact(null);
            setError('');
          }}
        >
          <option value="">{text('Выберите участника', 'Қатысушыны таңдаңыз')}</option>
          {entries.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.lastName} {entry.firstName} · {entry.club}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={disabled || busy || !entryId}
        onClick={async () => {
          setBusy(true);
          setError('');
          setImpact(null);
          try {
            setImpact(
              await request<Impact>(`/tournaments/${tournamentId}/rebuild-category-impact`, {
                categoryId,
                entryId,
              }),
            );
          } catch {
            setError(
              text(
                'Пересоздание недоступно: проверьте, что схватки категории ещё не начинались, нет автономного журнала и остаются участники для новой сетки.',
                'Қайта құру қолжетімсіз: санат белдесулері басталмағанын, автономды журнал жоқтығын және жаңа торға қатысушылар қалғанын тексеріңіз.',
              ),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {text('Показать новую сетку', 'Жаңа торды көрсету')}
      </button>
      {error && <p role="alert">{error}</p>}
      {impact && (
        <>
          <p>
            {text('Останется участников', 'Қалатын қатысушылар')}: {impact.entries.length}.{' '}
            {text('Прежних неначатых встреч', 'Бұрынғы басталмаған белдесулер')}:{' '}
            {impact.oldContestCount}.
          </p>
          <p>
            {text(
              'Публикация прежней сетки и связанных PDF будет отозвана. Новую сетку нужно отдельно подтвердить и распределить по татами.',
              'Бұрынғы тор мен оған қатысты PDF жарияланымы алынады. Жаңа торды бөлек растап, татамиге бөлу қажет.',
            )}
          </p>
          <CompetitionDraw
            draw={impact.snapshot}
            entries={impact.entries}
            contests={[]}
            tatamis={[]}
            busy={false}
            canAssign={false}
            onAssign={() => {}}
            readOnly
          />
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => {
              void send('REBUILD_CATEGORY', {
                categoryId,
                entryId: impact.entryId,
                expectedRevision: impact.expectedRevision,
                expectedVersion: impact.expectedVersion,
                impactToken: impact.impactToken,
              });
            }}
          >
            {text('Подтвердить удаление и новую сетку', 'Алып тастау мен жаңа торды растау')}
          </button>
        </>
      )}
    </details>
  );
}
