'use client';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { CoachIcon } from './coach-icon';

export type ProfileAgreementData = {
  ru: string;
  kk: string;
  version: string;
  termsHash: string;
};

export function ProfileAgreement({
  agreement,
  consent,
  accepted,
  hasIdentity,
  disabled,
  onAccept,
  error,
  canRetry,
  onRetry,
}: {
  agreement: ProfileAgreementData;
  consent?: { acceptedAt: string; signerName: string } | null;
  accepted: boolean;
  hasIdentity: boolean;
  disabled: boolean;
  onAccept: () => Promise<void>;
  error: string;
  canRetry: boolean;
  onRetry: () => Promise<void>;
}) {
  const { text, locale } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [readToEnd, setReadToEnd] = useState(false);
  const [checked, setChecked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const content = locale === 'kk' ? agreement.kk : agreement.ru;

  useEffect(() => {
    if (!open) return;
    const element = reader.current;
    if (!element) return;
    const check = () => {
      if (element.scrollHeight - element.scrollTop - element.clientHeight <= 8) setReadToEnd(true);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, content]);

  function show() {
    setChecked(false);
    setReadToEnd(false);
    setOpen(true);
    if (reader.current) reader.current.scrollTop = 0;
    dialog.current?.showModal();
  }

  return (
    <section className="panel coach-card coach-profile-document">
      <div className="coach-profile-card-heading">
        <span className="coach-profile-card-icon">
          <CoachIcon name="file" />
        </span>
        <div>
          <h2>{text('Договор тренера', 'Жаттықтырушы келісімі')}</h2>
          <p>
            {text(
              'Условия участия и ответственность за команду',
              'Қатысу шарттары және команда үшін жауапкершілік',
            )}
          </p>
        </div>
        <span
          className={`coach-badge ${accepted ? 'coach-badge--accepted' : 'coach-badge--waiting'}`}
        >
          {accepted ? text('Принят', 'Қабылданған') : text('Нужно принять', 'Қабылдау қажет')}
        </span>
      </div>
      <div className="coach-contract-cover">
        <span className="coach-contract-file">
          <CoachIcon name="file" />
        </span>
        <div>
          <strong>{text('Соглашение об ответственности', 'Жауапкершілік туралы келісім')}</strong>
          <p>
            {text(
              'Предварительный текст · полный PDF будет добавлен позже',
              'Алдын ала мәтін · толық PDF кейін қосылады',
            )}
          </p>
        </div>
      </div>
      {accepted && consent ? (
        <p className="coach-profile-signed">
          {text('Подтвердил', 'Растады')}: {consent.signerName} ·{' '}
          {new Date(consent.acceptedAt).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU')}
        </p>
      ) : (
        <p className="coach-profile-help">
          {text(
            'Откройте документ, прочитайте до конца и подтвердите согласие.',
            'Құжатты ашып, соңына дейін оқып, келісіміңізді растаңыз.',
          )}
        </p>
      )}
      <button
        type="button"
        className={accepted ? 'coach-profile-secondary' : 'coach-profile-primary'}
        onClick={show}
      >
        {accepted
          ? text('Посмотреть договор', 'Келісімді көру')
          : text('Открыть и прочитать', 'Ашу және оқу')}
        <CoachIcon name="arrow" />
      </button>
      <dialog
        ref={dialog}
        className="coach-contract-dialog"
        aria-labelledby="coach-contract-title"
        onClose={() => {
          setOpen(false);
          setChecked(false);
        }}
        onCancel={(event) => {
          if (confirming) event.preventDefault();
        }}
      >
        <header className="coach-contract-header">
          <div>
            <span>{text('ДОКУМЕНТ ТРЕНЕРА', 'ЖАТТЫҚТЫРУШЫ ҚҰЖАТЫ')}</span>
            <h2 id="coach-contract-title">
              {text('Соглашение об ответственности', 'Жауапкершілік туралы келісім')}
            </h2>
          </div>
          <button
            type="button"
            className="coach-contract-close"
            aria-label={text('Закрыть договор', 'Келісімді жабу')}
            disabled={confirming}
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </header>
        <div
          className="coach-contract-reader"
          ref={reader}
          tabIndex={0}
          role="region"
          aria-label={text('Текст договора', 'Келісім мәтіні')}
          onScroll={(event) => {
            const e = event.currentTarget;
            if (e.scrollHeight - e.scrollTop - e.clientHeight <= 8) setReadToEnd(true);
          }}
        >
          <article className="coach-contract-paper">
            <p className="coach-contract-sample">
              {text('Предварительный текст', 'Алдын ала мәтін')}
            </p>
            <h3>
              {text(
                'Договор тренера и представителя команды',
                'Жаттықтырушы және команда өкілінің келісімі',
              )}
            </h3>
            <p className="coach-contract-intro">
              {text(
                'Условия и обязательства при подаче заявок на соревнования',
                'Жарыстарға өтінім беру кезіндегі шарттар мен міндеттер',
              )}
            </p>
            {content.split(/(?<=\.)\s+/u).map((paragraph, index) => (
              <p key={index}>
                <span className="coach-contract-clause">{index + 1}.</span>
                {paragraph}
              </p>
            ))}
            <div className="coach-contract-end">{text('Конец документа', 'Құжаттың соңы')}</div>
          </article>
        </div>
        <footer className="coach-contract-footer">
          {error && (
            <div className="error-box" role="alert">
              <p>{error}</p>
              {canRetry && (
                <button
                  type="button"
                  className="coach-profile-secondary"
                  disabled={confirming}
                  onClick={() => void onRetry()}
                >
                  {text('Повторить сохранение', 'Сақтауды қайталау')}
                </button>
              )}
            </div>
          )}
          {accepted ? (
            <>
              <p className="coach-profile-signed">
                {text('Ваше согласие сохранено', 'Келісіміңіз сақталған')}
              </p>
              <button
                type="button"
                className="coach-profile-primary"
                onClick={() => dialog.current?.close()}
              >
                {text('Готово', 'Дайын')}
              </button>
            </>
          ) : (
            <>
              <p className="coach-contract-reading" role="status">
                {!hasIdentity
                  ? text(
                      'Сначала загрузите удостоверение в профиле.',
                      'Алдымен профильге куәлікті жүктеңіз.',
                    )
                  : readToEnd
                    ? text(
                        'Документ просмотрен до конца. Подтвердите согласие.',
                        'Құжат соңына дейін қаралды. Келісімді растаңыз.',
                      )
                    : text(
                        'Прокрутите документ до конца, чтобы продолжить.',
                        'Жалғастыру үшін құжатты соңына дейін айналдырыңыз.',
                      )}
              </p>
              <label
                className={`coach-contract-check ${!readToEnd || !hasIdentity ? 'is-disabled' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled || confirming || !readToEnd || !hasIdentity}
                  onChange={(e) => setChecked(e.target.checked)}
                />
                <span>
                  {text(
                    'Я прочитал договор, согласен с условиями и принимаю ответственность за своих спортсменов.',
                    'Келісімді оқыдым, шарттармен келісемін және спортшыларым үшін жауапкершілік аламын.',
                  )}
                </span>
              </label>
              <div className="coach-contract-actions">
                <button
                  type="button"
                  className="coach-profile-secondary"
                  disabled={confirming}
                  onClick={() => dialog.current?.close()}
                >
                  {text('Позже', 'Кейін')}
                </button>
                <button
                  type="button"
                  className="coach-profile-primary"
                  disabled={disabled || confirming || !readToEnd || !hasIdentity || !checked}
                  onClick={async () => {
                    setConfirming(true);
                    try {
                      await onAccept();
                    } finally {
                      setConfirming(false);
                    }
                  }}
                >
                  {confirming
                    ? text('Сохраняем…', 'Сақталуда…')
                    : text('Принять договор', 'Келісімді қабылдау')}
                </button>
              </div>
            </>
          )}
        </footer>
      </dialog>
    </section>
  );
}
