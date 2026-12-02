'use client';
import { useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { startReadiness } from './start-readiness';
import type { Tournament } from './types';
export function TatamiPlan({
  tournament: t,
  onSchedule,
  disabled = false,
}: {
  tournament: Tournament;
  onSchedule: () => Promise<void>;
  disabled?: boolean;
}) {
  const { text } = useLanguage();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const active = startReadiness(t.categories).active;
  const confirmed = active.filter((c) => c.draw?.status === 'CONFIRMED').length;
  const pinned = active.filter((c) => c.homeTatamiId).length;
  async function distribute() {
    if (busy || disabled) return;
    setBusy(true);
    setError('');
    try {
      await onSchedule();
    } catch {
      setError(
        text(
          'Не удалось распределить. Подтвердите все сетки и повторите.',
          'Бөлу мүмкін болмады. Барлық торларды растап, қайталаңыз.',
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="tatami-plan" open={pinned < active.length}>
      <summary>
        <span>{text('Распределение по татами', 'Татамиге бөлу')}</span>
        <span>
          {pinned} / {active.length} {text('категорий распределено', 'санат бөлінді')}
        </span>
      </summary>
      <div className="tatami-plan-body">
        <div className="draw-section-heading">
          <button
            className="solid-button"
            disabled={
              disabled ||
              busy ||
              !active.length ||
              confirmed !== active.length ||
              t.status === 'FINISHED'
            }
            onClick={distribute}
          >
            {busy
              ? text('Распределяем…', 'Бөлінуде…')
              : text('Автораспределение', 'Автоматты бөлу')}
          </button>
        </div>
        {error && (
          <p className="error-box" role="alert">
            {error}
          </p>
        )}
        {confirmed < active.length && (
          <p className="field-note">
            {text(
              'Сначала подтвердите все сетки. При запуске турнира распределение выполняется автоматически.',
              'Алдымен барлық торларды растаңыз. Турнир басталғанда бөлу автоматты орындалады.',
            )}
          </p>
        )}
        <div className="tatami-plan-grid">
          {t.tatamis?.map((m) => {
            const categories = t.categories.filter((c) =>
              c.tatamiLoads
                ? c.tatamiLoads.some((load) => load.tatamiId === m.id) ||
                  (!c.tatamiLoads.length && c.homeTatamiId === m.id)
                : c.homeTatamiId === m.id,
            );
            const loads = categories.flatMap(
              (c) => c.tatamiLoads?.filter((load) => load.tatamiId === m.id) ?? [],
            );
            const count = loads.reduce((sum, load) => sum + load.remaining, 0);
            const seconds = loads.reduce((sum, load) => sum + load.seconds, 0);
            return (
              <article key={m.id}>
                <header>
                  <strong>Татами {m.number}</strong>
                  <span>
                    {count} {text('осталось', 'қалды')} · {Math.ceil(seconds / 60)}{' '}
                    {text('мин', 'мин')}
                  </span>
                </header>
                <div>
                  {categories.length ? (
                    categories.map((c) => (
                      <span className="category-chip" key={c.id}>
                        {c.name} ·{' '}
                        {c.tatamiLoads?.find((load) => load.tatamiId === m.id)?.remaining ?? 0}{' '}
                        {text('осталось', 'қалды')}
                      </span>
                    ))
                  ) : (
                    <p>{text('Пока без категорий', 'Әзірге санаттар жоқ')}</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </details>
  );
}
