'use client';
import { useState } from 'react';
import { MAX_CORRECTED_GOLDEN_MS, type MatchState } from '@judo/engine/match';
import { useLanguage } from '../../shared/i18n/provider';
import { clockEditValue, formatClockTenths, previewClockCorrection } from '../control/clock-edit';

export function StoppedClockEditor({
  state,
  disabled,
  onSave,
  onClose,
}: {
  state: MatchState;
  disabled: boolean;
  onSave: (correction: { phase: 'REGULAR' | 'GOLDEN'; elapsedMs: number }) => void;
  onClose: () => void;
}) {
  const { text } = useLanguage();
  const [value, setValue] = useState(clockEditValue(state));
  const maximum = state.phase === 'REGULAR' ? state.rules.durationMs : MAX_CORRECTED_GOLDEN_MS;
  let preview: ReturnType<typeof previewClockCorrection> | null = null;
  try {
    preview = previewClockCorrection(state, value);
  } catch {
    /* Keep invalid input editable. */
  }
  const enteredMs = preview
    ? state.phase === 'REGULAR'
      ? maximum - preview.correction.elapsedMs
      : preview.correction.elapsedMs
    : 0;
  return (
    <form
      className="stopped-clock-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && preview) onSave(preview.correction);
      }}
    >
      <button type="button" className="clock-editor-close" onClick={onClose}>
        {text('Закрыть', 'Жабу')} ×
      </button>
      {disabled && (
        <p role="status">
          {text(
            'Сохранение недоступно. Проверьте связь и актуальное состояние, затем откройте изменение времени заново.',
            'Сақтау қолжетімсіз. Байланыс пен өзекті күйді тексеріп, уақытты өзгертуді қайта ашыңыз.',
          )}
        </p>
      )}
      <fieldset disabled={disabled}>
        <legend>{text('Изменить время на паузе', 'Үзілістегі уақытты өзгерту')}</legend>
        <label>
          {state.phase === 'REGULAR'
            ? text('Оставшееся время', 'Қалған уақыт')
            : text('Прошедшее время Golden Score', 'Golden Score өткен уақыты')}
          <input
            aria-label={text('Время: минуты, секунды и десятые', 'Уақыт: минут, секунд және ондық')}
            value={value}
            maxLength={8}
            placeholder="02:35.4"
            autoComplete="off"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <input
          type="range"
          min={0}
          max={maximum}
          step={100}
          value={enteredMs}
          aria-label={text('Прокрутить время', 'Уақытты жылжыту')}
          aria-valuetext={value}
          onChange={(event) => setValue(formatClockTenths(Number(event.target.value)))}
        />
        <div className="clock-nudge-actions">
          {[-10, -1, 1, 10].map((seconds) => (
            <button
              key={seconds}
              type="button"
              disabled={!preview}
              onClick={() =>
                setValue(
                  formatClockTenths(Math.max(0, Math.min(maximum, enteredMs + seconds * 1000))),
                )
              }
            >
              {seconds > 0 ? '+' : '−'}
              {Math.abs(seconds)} {text('сек', 'сек')}
            </button>
          ))}
        </div>
        {!preview && (
          <p role="status">
            {text(
              'Введите mm:ss.t, например 02:35.4, в пределах времени схватки.',
              'mm:ss.t пішімін енгізіңіз, мысалы 02:35.4, белдесу уақыты шегінде.',
            )}
          </p>
        )}
        <p>
          {preview?.state.status === 'DECISION' || preview?.state.outcome
            ? text(
                'Это время завершит основной отсчёт. После сохранения проверьте результат.',
                'Бұл уақыт негізгі есепті аяқтайды. Сақтағаннан кейін нәтижені тексеріңіз.',
              )
            : text(
                'После сохранения время останется на паузе.',
                'Сақтағаннан кейін уақыт үзілісте қалады.',
              )}
        </p>
        <div className="form-actions">
          <button type="submit" disabled={!preview}>
            {text('Сохранить время', 'Уақытты сақтау')}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
