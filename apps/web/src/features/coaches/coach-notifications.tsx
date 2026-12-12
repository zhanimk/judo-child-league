'use client';
import { useCallback, useEffect, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { pollSnapshots } from '../../shared/live/snapshot-poller';
import { request } from '../tournaments/api';
import { useCoachCommand } from './use-coach-command';
import { coachMessage, type CoachNotification } from './model';
import { notificationLabel } from './notification-model';
export function CoachNotifications({
  userId,
  active,
  onUnread,
  onOpen,
}: {
  userId: string;
  active: boolean;
  onUnread: (n: number) => void;
  onOpen: (id: string) => void;
}) {
  const { text, locale } = useLanguage();
  const [items, setItems] = useState<CoachNotification[]>([]),
    [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    const n = await request<CoachNotification[]>('/coach/notifications');
    setItems(n);
    setFailed(false);
  }, []);
  const command = useCoachCommand(userId + ':notifications', refresh);
  useEffect(() => {
    const poll = pollSnapshots(
      () => request<CoachNotification[]>('/coach/notifications'),
      (n) => {
        setItems(n);
        setFailed(false);
      },
      () => setFailed(true),
      15000,
    );
    void poll.refresh();
    return () => poll.stop();
  }, [userId]);
  useEffect(() => onUnread(items.filter((n) => !n.readAt).length), [items, onUnread]);
  return (
    <section
      className="panel coach-card coach-inbox"
      hidden={!active}
      aria-label={text('Уведомления тренера', 'Жаттықтырушы хабарламалары')}
    >
      <h2>
        {text('Уведомления', 'Хабарламалар')} · {items.filter((n) => !n.readAt).length}{' '}
        {text('не прочитано', 'оқылмаған')}
      </h2>
      {failed && (
        <p role="status" className="coach-notice">
          {text(
            'Нет связи. Показаны последние полученные уведомления.',
            'Байланыс жоқ. Соңғы алынған хабарламалар көрсетілген.',
          )}
        </p>
      )}
      {!items.length && (
        <p>
          {text(
            'Здесь появятся решения администратора, статусы оплаты и ответы по вашим заявкам.',
            'Мұнда әкімші шешімдері, төлем мәртебелері және өтінім жауаптары пайда болады.',
          )}
        </p>
      )}
      {items.map((n) => (
        <article key={n.id} className={`coach-notification ${n.readAt ? '' : 'unread'}`}>
          <div>
            <strong>{notificationLabel(n.kind, locale === 'kk')}</strong>
            <time dateTime={n.createdAt}>
              {new Date(n.createdAt).toLocaleString(locale === 'kk' ? 'kk-KZ' : 'ru-RU')}
            </time>
          </div>
          <p>
            {n.application.tournament.name} · {n.application.clubName}
          </p>
          {(n.kind === 'ENTRY_ACCEPTED' || n.kind === 'ROW_REVIEW') && (
            <p>
              {String(n.data.lastName ?? '')} {String(n.data.firstName ?? '')}
            </p>
          )}
          {typeof n.data.amountTenge === 'number' && <p>{n.data.amountTenge.toLocaleString()} ₸</p>}
          {n.message && <p className="coach-notice">{n.message}</p>}
          <div className="coach-actions">
            <button type="button" onClick={() => onOpen(n.applicationId)}>
              {text('Открыть заявку', 'Өтінімді ашу')}
            </button>
            {!n.readAt && (
              <button
                type="button"
                disabled={command.blocked}
                onClick={() =>
                  void command.send(`/coach/notifications/${n.id}/read`, {
                    id: crypto.randomUUID(),
                    expectedRevision: 0,
                  })
                }
              >
                {text('Отметить прочитанным', 'Оқылды деп белгілеу')}
              </button>
            )}
          </div>
        </article>
      ))}
      {command.pending && (
        <button disabled={command.busy} onClick={() => void command.retry()}>
          {text('Повторить отметку прочтения', 'Оқылған белгісін қайталау')}
        </button>
      )}
      {!!command.error && <p role="alert">{coachMessage(command.error, locale === 'kk')}</p>}
    </section>
  );
}
