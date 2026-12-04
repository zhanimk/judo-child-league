'use client';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { request, isDefinitiveCommandRejection } from '../tournaments/api';
import type { Tournament } from '../tournaments/types';
import { CompetitionDraw } from '../draws/competition-draw';
import type { Draw } from '@judo/engine/draw';

type Action = 'EDIT' | 'ADD' | 'TRANSFER';
type Intent = {
  action: Action;
  entryId?: string;
  proposedEntryId: string;
  categoryId: string;
  clubId: string;
  athleteId?: string;
  firstName: string;
  lastName: string;
  birthYear: number;
  gender: 'MALE' | 'FEMALE';
  reason: string;
};
type Preview = {
  canSave: boolean;
  errors: string[];
  warnings: string[];
  expectedRevision: number;
  impactToken: string;
  preserveHistory: boolean;
  changes: {
    categoryId: string;
    categoryName: string;
    mode: string;
    oldContestCount: number;
    newContestCount: number;
    snapshot: Draw;
    contests: {
      id: string;
      key: string;
      status: string;
      tatamiId: string | null;
      winnerEntryId: string | null;
    }[];
  }[];
};
type Command = Intent & { id: string; expectedRevision: number; impactToken: string };
const messages: Record<string, [string, string]> = {
  NO_SAFE_FIRST_ROUND_SLOT: [
    'Нет безопасного места в первом круге. Участник остаётся в прежней категории; можно выбрать другую категорию или отменить действие.',
    'Бірінші айналымда қауіпсіз орын жоқ. Қатысушы бұрынғы санатта қалады; басқа санатты таңдаңыз немесе әрекеттен бас тартыңыз.',
  ],
  OFFLINE_RECONCILIATION_REQUIRED: [
    'Сначала синхронизируйте автономный журнал затронутой категории.',
    'Алдымен санаттың автономды журналын синхрондаңыз.',
  ],
  STOP_MATCH_FIRST: [
    'Сначала остановите таймер и удержание.',
    'Алдымен таймер мен ұстап тұруды тоқтатыңыз.',
  ],
  WITHDRAWAL_MATCH_REQUIRES_REVIEW: [
    'Перенос затрагивает начатую встречу. Сначала завершите её или выполните отдельное исправление результата.',
    'Ауыстыру басталған белдесуге әсер етеді. Алдымен оны аяқтаңыз немесе нәтижені бөлек түзетіңіз.',
  ],
  IMPACT_CHANGED: [
    'Данные изменились. Повторите предпросмотр.',
    'Деректер өзгерді. Алдын ала тексеруді қайталаңыз.',
  ],
  BIRTH_YEAR_OUT_OF_RANGE: [
    'Год рождения не соответствует категории.',
    'Туған жылы санатқа сәйкес емес.',
  ],
  GENDER_MISMATCH: ['Пол не соответствует категории.', 'Жынысы санатқа сәйкес емес.'],
  POSSIBLE_DUPLICATE: [
    'Есть участник с такими же ФИО и годом рождения. Записи не будут объединены.',
    'Аты-жөні мен туған жылы бірдей қатысушы бар. Жазбалар біріктірілмейді.',
  ],
  ATHLETE_ALREADY_REGISTERED: [
    'У этого спортсмена уже есть активная заявка в турнире.',
    'Бұл спортшының турнирде белсенді өтінімі бар.',
  ],
  TOURNAMENT_FINISHED: [
    'В завершённом турнире доступны исправления данных, добавление и перенос недоступны.',
    'Аяқталған турнирде деректерді түзетуге болады, қосу мен ауыстыру қолжетімсіз.',
  ],
  CATEGORY_CAPACITY: ['В категории уже 128 участников.', 'Санатта 128 қатысушы бар.'],
  IDENTITY_UNCHANGED: [
    'Выберите другого спортсмена в справочнике.',
    'Анықтамалықтан басқа спортшыны таңдаңыз.',
  ],
};
export function RosterAdjustments({
  tournament,
  launch,
  disabled,
  onUpdate,
  onCreateClub,
  onPendingChange,
  allowAdd = true,
}: {
  tournament: Tournament;
  allowAdd?: boolean;
  launch: { entryId: string; nonce: number } | null;
  disabled: boolean;
  onUpdate: () => Promise<void>;
  onCreateClub: (name: string) => Promise<void>;
  onPendingChange: (value: boolean) => void;
}) {
  const { text, locale } = useLanguage();
  const message = (code: string) =>
    code === 'NO_SAFE_FIRST_ROUND_SLOT' && action === 'ADD'
      ? text(
          'Нет безопасного места в первом круге. Выберите другую категорию или отмените добавление.',
          'Бірінші айналымда қауіпсіз орын жоқ. Басқа санатты таңдаңыз немесе қосудан бас тартыңыз.',
        )
      : (messages[code]?.[locale === 'kk' ? 1 : 0] ?? code);
  const [open, setOpen] = useState(false),
    [action, setAction] = useState<Action>('EDIT'),
    [entryId, setEntryId] = useState('');
  const [categoryId, setCategoryId] = useState(''),
    [clubId, setClubId] = useState(''),
    [firstName, setFirstName] = useState(''),
    [lastName, setLastName] = useState(''),
    [birthYear, setBirthYear] = useState('2012'),
    [gender, setGender] = useState<'MALE' | 'FEMALE'>('MALE'),
    [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ signature: string; data: Preview } | null>(null),
    [accepted, setAccepted] = useState(false),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Command | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [clubName, setClubName] = useState('');
  const proposedId = useRef(''),
    busyRef = useRef(false),
    generation = useRef(0);
  const pendingCallback = useRef(onPendingChange);
  pendingCallback.current = onPendingChange;
  const [storageBlocked, setStorageBlocked] = useState(false);
  const entries = tournament.categories.flatMap((c) =>
    (c.entries ?? [])
      .filter((e) => !e.archivedAt)
      .map((e) => ({ ...e, categoryId: c.id, categoryName: c.name, gender: e.gender ?? c.gender })),
  );
  const key = `judo:roster-adjustment:v1:${tournament.id}`;
  const signature = JSON.stringify([
    action,
    entryId,
    categoryId,
    clubId,
    firstName,
    lastName,
    birthYear,
    gender,
    reason,
    tournament.rosterRevision,
  ]);
  useEffect(() => {
    proposedId.current = crypto.randomUUID();
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const command = JSON.parse(raw) as Command;
        if (
          !command.id ||
          !command.impactToken ||
          !['EDIT', 'ADD', 'TRANSFER'].includes(command.action)
        )
          throw new Error();
        setPending(command);
        setOpen(true);
        pendingCallback.current(true);
      }
    } catch {
      setError(
        text(
          'Не удалось прочитать сохранённую команду. Действия заблокированы.',
          'Сақталған команданы оқу мүмкін болмады. Әрекеттер бұғатталған.',
        ),
      );
      pendingCallback.current(true);
      setStorageBlocked(true);
    }
    return () => {
      generation.current++;
    };
  }, [key]);
  function select(id: string) {
    setEntryId(id);
    const e = entries.find((e) => e.id === id);
    if (e) {
      setCategoryId(e.categoryId);
      setClubId(e.clubId ?? '');
      setFirstName(e.firstName);
      setLastName(e.lastName);
      setBirthYear(String(e.birthYear ?? ''));
      setGender(e.gender as 'MALE' | 'FEMALE');
    }
    setPreview(null);
  }
  const selected = entries.find((e) => e.id === entryId);
  useEffect(() => {
    if (!launch || pending) return;
    select(launch.entryId);
    setAction('EDIT');
    setOpen(true);
    document
      .getElementById('roster-adjustments')
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [launch]);
  function payload(): Intent {
    return {
      action,
      ...(action !== 'ADD' ? { entryId } : {}),
      proposedEntryId: proposedId.current,
      categoryId,
      clubId,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      birthYear: Number(birthYear),
      gender,
      reason,
    };
  }
  async function check() {
    if (busyRef.current || disabled || pending) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setPreview(null);
    setAccepted(false);
    const g = ++generation.current;
    try {
      const data = await request<Preview>(
        `/tournaments/${tournament.id}/roster/adjustment/preview`,
        payload(),
      );
      if (g === generation.current) setPreview({ signature, data });
    } catch (e) {
      setError(message(e instanceof Error ? e.message : String(e)));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function deliver(command: Command) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      sessionStorage.setItem(key, JSON.stringify(command));
      setPending(command);
      onPendingChange(true);
      await request(`/tournaments/${tournament.id}/roster/adjustment`, command);
      sessionStorage.removeItem(key);
      setPending(null);
      onPendingChange(false);
      setPreview(null);
      setAccepted(false);
      setNotice(text('Изменения сохранены.', 'Өзгерістер сақталды.'));
      proposedId.current = crypto.randomUUID();
      await onUpdate();
    } catch (e) {
      setError(message(e instanceof Error ? e.message : String(e)));
      if (isDefinitiveCommandRejection(e)) {
        sessionStorage.removeItem(key);
        setPending(null);
        onPendingChange(false);
        setPreview(null);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function createClub() {
    if (busyRef.current || disabled || pending || clubName.trim().length < 2) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onCreateClub(clubName.trim());
      setClubName('');
      setPreview(null);
    } catch (e) {
      setError(message(e instanceof Error ? e.message : String(e)));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  const valid =
    firstName.trim() &&
    lastName.trim() &&
    clubId &&
    categoryId &&
    Number.isInteger(Number(birthYear)) &&
    Number(birthYear) >= 1900 &&
    Number(birthYear) <= 2100 &&
    (action === 'ADD' || selected) &&
    (action !== 'TRANSFER' || categoryId !== selected?.categoryId);
  const blocked = disabled || busy || !!pending || storageBlocked;
  return (
    <section id="roster-adjustments" className="panel roster-card">
      <div className="roster-card-header">
        <h2>
          {allowAdd
            ? text('Исправления и позднее добавление', 'Түзетулер және кеш қосу')
            : text('Исправления участников', 'Қатысушыларды түзету')}
        </h2>
        <button type="button" disabled={busy} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? text('Свернуть', 'Жию') : text('Открыть', 'Ашу')}
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {open && (
        <div className="roster-card-body">
          {error && (
            <p className="error-box" role="alert">
              {error}
            </p>
          )}
          {pending ? (
            <>
              <p>
                {text(
                  'Команда сохранена. Повторная отправка проверит результат без дублирования участника.',
                  'Команда сақталды. Қайта жіберу қатысушыны қайталамай нәтижені тексереді.',
                )}
              </p>
              <p>
                {pending.lastName} {pending.firstName}
              </p>
              <button type="button" disabled={busy} onClick={() => void deliver(pending)}>
                {text('Проверить и повторить', 'Тексеру және қайталау')}
              </button>
            </>
          ) : (
            <>
              <fieldset disabled={blocked} className="roster-adjustment-fields">
                <label>
                  {text('Действие', 'Әрекет')}
                  <select
                    value={action}
                    onChange={(e) => {
                      setAction(e.target.value as Action);
                      setPreview(null);
                      if (e.target.value === 'ADD') {
                        setEntryId('');
                        setFirstName('');
                        setLastName('');
                      }
                    }}
                  >
                    <option value="EDIT">{text('Исправить данные', 'Деректерді түзету')}</option>
                    {allowAdd && (
                      <option value="ADD" disabled={tournament.status === 'FINISHED'}>
                        {text('Позднее добавление', 'Кеш қосу')}
                      </option>
                    )}
                    <option value="TRANSFER" disabled={tournament.status === 'FINISHED'}>
                      {text('Перенести в другую категорию', 'Басқа санатқа ауыстыру')}
                    </option>
                  </select>
                </label>
                {action !== 'ADD' && (
                  <label>
                    {text('Участник', 'Қатысушы')}
                    <select value={entryId} onChange={(e) => select(e.target.value)}>
                      <option value="">{text('Выберите участника', 'Қатысушыны таңдаңыз')}</option>
                      {entries.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.lastName} {e.firstName} — {e.categoryName}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  {text('Фамилия', 'Тегі')}
                  <input
                    maxLength={80}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                  />
                </label>
                <label>
                  {text('Имя', 'Аты')}
                  <input
                    maxLength={80}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                  />
                </label>
                <label>
                  {text('Год рождения', 'Туған жылы')}
                  <input
                    type="number"
                    min={1900}
                    max={2100}
                    value={birthYear}
                    onChange={(e) => setBirthYear(e.target.value)}
                  />
                </label>
                <label>
                  {text('Пол', 'Жынысы')}
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'MALE' | 'FEMALE')}
                  >
                    <option value="MALE">{text('Мужской', 'Ер')}</option>
                    <option value="FEMALE">{text('Женский', 'Әйел')}</option>
                  </select>
                </label>
                <label>
                  {text('Клуб', 'Клуб')}
                  <select value={clubId} onChange={(e) => setClubId(e.target.value)}>
                    <option value="">{text('Выберите клуб', 'Клубты таңдаңыз')}</option>
                    {tournament.clubs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {text('Новый клуб', 'Жаңа клуб')}
                  <input
                    maxLength={120}
                    value={clubName}
                    onChange={(e) => setClubName(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={clubName.trim().length < 2}
                  onClick={() => void createClub()}
                >
                  {text('Создать клуб', 'Клуб құру')}
                </button>
                <label>
                  {text('Категория', 'Санат')}
                  <select
                    value={categoryId}
                    disabled={action === 'EDIT'}
                    onChange={(e) => setCategoryId(e.target.value)}
                  >
                    <option value="">{text('Выберите категорию', 'Санатты таңдаңыз')}</option>
                    {tournament.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {text('Комментарий (необязательно)', 'Түсініктеме (міндетті емес)')}
                  <textarea
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              </fieldset>
              <button
                type="button"
                disabled={blocked || !valid || storageBlocked}
                onClick={() => void check()}
              >
                {text('Предпросмотр изменений', 'Өзгерістерді алдын ала көру')}
              </button>
              {preview?.signature === signature && (
                <div className="roster-preview" aria-live="polite">
                  {preview.data.errors.map((code) => (
                    <p key={code} className="error-box">
                      {message(code)}
                    </p>
                  ))}
                  {preview.data.warnings.map((code) => (
                    <p key={code} className="info-note">
                      {message(code)}
                    </p>
                  ))}
                  <p>
                    <strong>
                      {lastName} {firstName}
                    </strong>{' '}
                    — {tournament.clubs.find((c) => c.id === clubId)?.name}, {birthYear},{' '}
                    {gender === 'MALE' ? text('Мужской', 'Ер') : text('Женский', 'Әйел')}
                  </p>
                  <p>
                    {selected?.categoryName ?? text('Новый участник', 'Жаңа қатысушы')} →{' '}
                    {tournament.categories.find((c) => c.id === categoryId)?.name}
                  </p>
                  {preview.data.preserveHistory && (
                    <p>
                      {text(
                        'Прежние схватки и ID заявки сохраняются в истории старой категории. В новой категории создаётся отдельная заявка того же спортсмена; прежние победы не переносятся. Отдых учитывается.',
                        'Бұрынғы белдесулер мен өтінім ID ескі санаттың тарихында сақталады. Жаңа санатта сол спортшының бөлек өтінімі құрылады; бұрынғы жеңістер ауыстырылмайды. Демалыс ескеріледі.',
                      )}
                    </p>
                  )}
                  {preview.data.changes.map((c) => (
                    <div key={c.categoryId}>
                      <h3>{c.categoryName}</h3>
                      <p>
                        {c.mode === 'REBUILD'
                          ? text('Обновление сетки', 'Торды жаңарту')
                          : c.mode === 'INSERT'
                            ? text('Свободное место первого круга', 'Бірінші айналымның бос орны')
                            : text(
                                'Прекращение дальнейшей борьбы в прежней категории',
                                'Бұрынғы санаттағы келесі белдесулерді тоқтату',
                              )}{' '}
                        · {c.oldContestCount} → {c.newContestCount} {text('встреч', 'белдесу')}
                      </p>
                      <CompetitionDraw
                        tatamis={[]}
                        busy={false}
                        canAssign={false}
                        onAssign={() => {}}
                        contests={c.contests}
                        readOnly
                        draw={c.snapshot}
                        entries={[
                          ...(tournament.categories.find((x) => x.id === c.categoryId)?.entries ??
                            []),
                          {
                            id:
                              action === 'ADD' || preview.data.preserveHistory
                                ? proposedId.current
                                : entryId,
                            firstName,
                            lastName,
                            club: tournament.clubs.find((x) => x.id === clubId)?.name ?? '',
                          },
                        ]}
                      />
                    </div>
                  ))}
                  {preview.data.canSave && (
                    <>
                      <label>
                        <input
                          type="checkbox"
                          checked={accepted}
                          disabled={blocked}
                          onChange={(e) => setAccepted(e.target.checked)}
                        />
                        {text(
                          'Проверено: подтверждаю данные, предупреждения и изменения пар',
                          'Тексерілді: деректерді, ескертулерді және жұп өзгерістерін растаймын',
                        )}
                      </label>
                      <button
                        type="button"
                        className="solid-button"
                        disabled={blocked || !accepted}
                        onClick={() =>
                          void deliver({
                            ...payload(),
                            id: crypto.randomUUID(),
                            expectedRevision: preview.data.expectedRevision,
                            impactToken: preview.data.impactToken,
                          })
                        }
                      >
                        {text('Подтвердить изменения', 'Өзгерістерді растау')}
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
