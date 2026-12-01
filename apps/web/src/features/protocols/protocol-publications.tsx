'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLanguage } from '../../shared/i18n/provider';
import { request } from '../tournaments/api';
import { pollSnapshots } from '../../shared/live/snapshot-poller';
import { subscribeTournament } from '../../shared/live/subscribe';
import { exportCategories, exportSelection, type ExportCategory } from '../draws/protocol-scope';
import { ProtocolPreview } from './protocol-preview';
import { ProtocolArtifactCard } from './protocol-artifact-card';
import { protocolError, protocolLabels } from './protocol-labels';
import {
  clearPendingProtocol,
  deliverProtocol,
  pendingProtocolJson,
  readPendingProtocol,
  savePendingProtocol,
  creatableProtocolKinds,
  type PendingProtocol,
  type ProtocolArtifact,
  type ProtocolKind,
} from './protocol-model';
import { useProtocolHistory } from './use-protocol-history';
import './protocol-publications.css';
import '../draws/protocol-download.css';

export function ProtocolPublications({ tournamentId }: { tournamentId: string }) {
  const { text, locale } = useLanguage();
  const initialCategory = useSearchParams().get('categoryId');
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogTitle = useId();
  const visibilityDialog = useRef<HTMLDialogElement>(null);
  const visibilityTitle = useId();
  const [beforeVersion, setBeforeVersion] = useState<number | undefined>();
  const {
    history,
    error: readError,
    refresh,
  } = useProtocolHistory(tournamentId, false, beforeVersion);
  const [categories, setCategories] = useState<ExportCategory[]>([]);
  const [categoriesReady, setCategoriesReady] = useState(false);
  const [kind, setKind] = useState<ProtocolKind>('DRAW'),
    [lang, setLang] = useState<'ru' | 'kk'>(locale);
  const [scope, setScope] = useState<'ALL' | 'SELECTED'>(initialCategory ? 'SELECTED' : 'ALL'),
    [selectedIds, setSelectedIds] = useState<string[]>(initialCategory ? [initialCategory] : []);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<PendingProtocol | null>(null),
    [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false),
    [storageBlocked, setStorageBlocked] = useState(false);
  const [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [selection, setSelection] = useState<{
    artifact: ProtocolArtifact;
    type: 'PUBLISH' | 'UNPUBLISH' | 'DELETE' | 'RESTORE';
  } | null>(null);
  const [visibilityReason, setVisibilityReason] = useState(''),
    [approved, setApproved] = useState('');
  useEffect(() => {
    if (selection) visibilityDialog.current?.showModal();
  }, [selection]);
  const working = useRef(false),
    mounted = useRef(false);
  const eligible = exportCategories(categories, kind),
    chosen = exportSelection(categories, kind, selectedIds);
  const blocked = !ready || busy || !!pending || storageBlocked || !history || !!readError;
  const target = history?.artifacts.find((artifact) => artifact.id === selection?.artifact.id);
  const approval = JSON.stringify([
    target?.id,
    target?.sha256,
    history?.revision,
    visibilityReason,
  ]);
  const validReason = (value: string) =>
    (value.trim().length === 0 || value.trim().length >= 3) && value.trim().length <= 500;

  useEffect(() => {
    mounted.current = true;
    try {
      setPending(readPendingProtocol(sessionStorage, tournamentId));
    } catch {
      setStorageBlocked(true);
      setError(protocolError('PROTOCOL_STORAGE_INVALID', locale === 'kk'));
    }
    setReady(true);
    setCategoriesReady(false);
    const poller = pollSnapshots(
      () => request<{ categories: ExportCategory[] }>(`/tournaments/${tournamentId}`),
      (data) => {
        setCategories(data.categories);
        setCategoriesReady(true);
      },
      () => setCategoriesReady(false),
      5000,
    );
    const stop = subscribeTournament(tournamentId, (notice) => {
      if (notice.kind !== 'state') void poller.refresh();
    });
    void poller.refresh();
    return () => {
      stop();
      poller.stop();
      mounted.current = false;
    };
  }, [tournamentId]);
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  async function execute(command: PendingProtocol) {
    if (working.current || storageBlocked) return;
    try {
      savePendingProtocol(sessionStorage, command);
    } catch {
      setStorageBlocked(true);
      setError(protocolError('PROTOCOL_STORAGE_INVALID', locale === 'kk'));
      return;
    }
    setPending(command);
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await deliverProtocol(command, (path, body) => request(path, body));
      if (result.kind === 'retry') {
        dialog.current?.close();
        visibilityDialog.current?.close();
        if (mounted.current)
          setError(
            text(
              'Ответ неизвестен. Команда могла выполниться: повторите исходную команду после восстановления доступа.',
              'Жауап белгісіз. Команда орындалған болуы мүмкін: қолжетімділік қалпына келгенде бастапқы команданы қайталаңыз.',
            ),
          );
        return;
      }
      if (result.kind === 'success') {
        // A saved receipt may be older than current publication/name state. Read current history
        // before clearing the original; never show its old visibility as the current status.
        await refresh();
        clearPendingProtocol(sessionStorage, command);
        if (mounted.current) {
          setPending(null);
          if (command.action === 'CREATE') dialog.current?.close();
          setSelection(null);
          setApproved('');
          setReason('');
          setNotice(
            command.action === 'CREATE'
              ? text(
                  'Версия сохранена. Откройте PDF, проверьте его и опубликуйте отдельно.',
                  'Нұсқа сақталды. PDF-ті ашып, тексеріңіз және бөлек жариялаңыз.',
                )
              : text('Статус документа обновлён.', 'Құжат мәртебесі жаңартылды.'),
          );
        }
      } else {
        dialog.current?.close();
        clearPendingProtocol(sessionStorage, command);
        if (mounted.current) {
          setPending(null);
          setApproved('');
          setError(
            protocolError(
              result.error instanceof Error ? result.error.message : 'FAILED',
              locale === 'kk',
            ),
          );
        }
        await refresh();
      }
    } catch {
      dialog.current?.close();
      visibilityDialog.current?.close();
      if (mounted.current)
        setError(
          text(
            'Не удалось проверить актуальную историю или сохранить подтверждение. Исходная команда оставлена для точного повтора.',
            'Қазіргі тарихты тексеру немесе растауды сақтау мүмкін болмады. Бастапқы команда дәл қайталау үшін сақталған.',
          ),
        );
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function create() {
    if (
      blocked ||
      !categoriesReady ||
      !validReason(reason) ||
      !eligible.length ||
      (scope === 'SELECTED' && !chosen.length) ||
      !history
    )
      return;
    void execute({
      tournamentId,
      action: 'CREATE',
      body: {
        id: crypto.randomUUID(),
        expectedRevision: history.revision,
        reason: reason.trim(),
        kind,
        lang,
        ...(scope === 'SELECTED' ? { categoryIds: [...chosen].sort() } : {}),
      },
    });
  }
  function confirmVisibility() {
    if (
      blocked ||
      !selection ||
      !target ||
      !history ||
      !validReason(visibilityReason) ||
      approved !== approval ||
      (selection.type === 'PUBLISH' && (!target.sourceCurrent || !history.tournamentPublished))
    )
      return;
    void execute({
      tournamentId,
      action: selection.type,
      artifactId: target.id,
      artifactSnapshot: structuredClone(target),
      body: {
        id: crypto.randomUUID(),
        expectedRevision: history.revision,
        type: selection.type,
        reason: visibilityReason.trim(),
        sha256: target.sha256,
      },
    });
  }
  function exportPending() {
    try {
      const url = URL.createObjectURL(
        new Blob([pendingProtocolJson(sessionStorage, tournamentId)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `protocol-command-${pending?.body.id}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setStorageBlocked(true);
      setError(protocolError('PROTOCOL_STORAGE_INVALID', locale === 'kk'));
    }
  }
  return (
    <div className="protocol-publications">
      <section className="panel protocol-publish-card">
        <div className="protocol-publish-header">
          <div>
            <h2>{text('PDF документы', 'PDF құжаттары')}</h2>
            <p className="field-note">
              {text(
                'Создайте PDF → проверьте → опубликуйте',
                'PDF жасаңыз → тексеріңіз → жариялаңыз',
              )}
            </p>
          </div>
          <button
            className="solid-button"
            disabled={blocked}
            onClick={() => dialog.current?.showModal()}
          >
            {text('Создать PDF', 'PDF жасау')}
          </button>
        </div>
        <details className="interface-help">
          <summary>{text('Как публиковать PDF', 'PDF жариялау тәртібі')}</summary>
          <p>
            {text(
              'Сначала создайте и проверьте файл, затем опубликуйте его для зрителей. Каждая версия сохраняет исходные имена и результаты. Новая версия не снимает старую с публикации автоматически.',
              'Алдымен файлды жасап, тексеріңіз, содан кейін көрермендерге жариялаңыз. Әр нұсқа бастапқы есімдер мен нәтижелерді сақтайды. Жаңа нұсқа ескісін автоматты түрде жариялаудан алмайды.',
            )}
          </p>
          <p className="field-note">
            {text(
              'Публикация PDF отдельна от видимости живой сетки. Для закрытия файла зрителям используйте «Снять публикацию»; скачанные файлы отозвать нельзя.',
              'PDF жариялау тірі тордың көрінуінен бөлек. Файлды көрермендерге жабу үшін «Жариялауды тоқтату» батырмасын қолданыңыз; жүктелген файлдарды қайтарып алу мүмкін емес.',
            )}
          </p>
        </details>
        {error && (
          <p className="error-box" role="alert">
            {error}
          </p>
        )}
        {readError && (
          <p className="error-box" role="alert">
            {text(
              'История недоступна. Действия заблокированы до актуального ответа.',
              'Тарих қолжетімсіз. Қазіргі жауап алынғанша әрекеттер бұғатталған.',
            )}{' '}
            <button type="button" onClick={() => void refresh().catch(() => {})}>
              {text('Повторить', 'Қайталау')}
            </button>
          </p>
        )}
        {notice && (
          <p className="info-note" role="status">
            {notice}
          </p>
        )}
        {pending && (
          <div className="protocol-pending" role="status">
            <p>
              {text(
                'Есть сохранённая команда. Новые действия недоступны до проверки её результата.',
                'Сақталған команда бар. Нәтижесі тексерілгенше жаңа әрекеттер қолжетімсіз.',
              )}
            </p>
            <p>
              {pending.action === 'CREATE'
                ? text(...protocolLabels[pending.body.kind])
                : `${text(...protocolLabels[pending.artifactSnapshot.kind])} · ${text('Версия', 'Нұсқа')} ${pending.artifactSnapshot.version}`}
              {' · '}
              {text('Комментарий (необязательно)', 'Түсініктеме (міндетті емес)')}:{' '}
              {pending.body.reason}
            </p>
            <p className="field-note">
              {text('ID команды', 'Команда ID')}: <code>{pending.body.id}</code>
            </p>
            <div className="protocol-artifact-actions">
              <button
                className="solid-button"
                type="button"
                disabled={busy || storageBlocked}
                onClick={() => void execute(pending)}
              >
                {text('Повторить исходную команду', 'Бастапқы команданы қайталау')}
              </button>
              <button type="button" onClick={exportPending}>
                {text('Скачать команду', 'Команданы жүктеу')}
              </button>
            </div>
          </div>
        )}
        {storageBlocked && (
          <button type="button" onClick={() => location.reload()}>
            {text('Повторно открыть сохранённые данные', 'Сақталған деректерді қайта ашу')}
          </button>
        )}

        <dialog
          ref={dialog}
          className="protocol-export protocol-create-dialog"
          aria-labelledby={dialogTitle}
        >
          <header className="protocol-create-heading">
            <div>
              <h2 id={dialogTitle}>{text('Создать PDF', 'PDF жасау')}</h2>
              <p>{text('Документ, язык и категории', 'Құжат, тіл және санаттар')}</p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label={text('Закрыть окно', 'Терезені жабу')}
            >
              ×
            </button>
          </header>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              create();
            }}
          >
            <fieldset disabled={blocked || !!selection}>
              <legend className="sr-only">
                {text('Параметры документа', 'Құжат параметрлері')}
              </legend>
              <div className="protocol-fields">
                <label>
                  {text('Документ', 'Құжат')}
                  <select
                    value={kind}
                    onChange={(event) => setKind(event.target.value as ProtocolKind)}
                  >
                    {creatableProtocolKinds.map((value) => (
                      <option key={value} value={value}>
                        {text(...protocolLabels[value])}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {text('Язык PDF', 'PDF тілі')}
                  <select
                    value={lang}
                    onChange={(event) => setLang(event.target.value as 'ru' | 'kk')}
                  >
                    <option value="ru">Русский</option>
                    <option value="kk">Қазақша</option>
                  </select>
                </label>
                <label>
                  {text('Категории', 'Санаттар')}
                  <select
                    value={scope}
                    onChange={(event) => setScope(event.target.value as 'ALL' | 'SELECTED')}
                  >
                    <option value="ALL">{text('Все категории', 'Барлық санаттар')}</option>
                    <option value="SELECTED">
                      {text('Выбрать категории', 'Санаттарды таңдау')}
                    </option>
                  </select>
                </label>
              </div>
              {!categoriesReady && (
                <p role="status">
                  {text(
                    'Проверяем актуальные категории. Создание файла доступно после загрузки.',
                    'Қазіргі санаттар тексерілуде. Файл жасау жүктелгеннен кейін қолжетімді.',
                  )}
                </p>
              )}
              {scope === 'SELECTED' && (
                <div className="protocol-category-options">
                  {eligible.map((category) => (
                    <label key={category.id}>
                      <input
                        type="checkbox"
                        checked={chosen.includes(category.id)}
                        onChange={(event) =>
                          setSelectedIds((current) =>
                            event.target.checked
                              ? [...current, category.id]
                              : current.filter((id) => id !== category.id),
                          )
                        }
                      />
                      {category.name}
                    </label>
                  ))}
                </div>
              )}
              {(kind === 'RESULTS' || kind === 'TEAMS') && (
                <p className="field-note">
                  {text(
                    'Призёры по категориям и общий командный зачёт по медалям в одном PDF. Каждая включённая категория должна быть полностью подтверждена; неразрешённое равенство блокирует итог.',
                    'Санаттар бойынша жүлдегерлер мен медальдар бойынша командалық есеп бір PDF ішінде. Әр қосылған санат толық расталуы керек; шешілмеген теңдік қорытындыны бұғаттайды.',
                  )}
                </p>
              )}
              <details className="protocol-create-comment">
                <summary>{text('Добавить комментарий', 'Түсініктеме қосу')}</summary>
                <label>
                  {text('Комментарий (необязательно)', 'Түсініктеме (міндетті емес)')}
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder={text('Необязательно', 'Міндетті емес')}
                  />
                </label>
              </details>
              <button
                className="solid-button"
                type="submit"
                disabled={
                  blocked ||
                  !categoriesReady ||
                  !eligible.length ||
                  !validReason(reason) ||
                  (scope === 'SELECTED' && !chosen.length)
                }
              >
                {busy ? text('Сохраняем…', 'Сақталуда…') : text('Создать PDF', 'PDF жасау')}
              </button>
            </fieldset>
          </form>
        </dialog>
      </section>
      {selection && (
        <dialog
          className="protocol-export protocol-publish-card protocol-visibility-dialog"
          ref={visibilityDialog}
          aria-labelledby={visibilityTitle}
          onClose={() => setSelection(null)}
          onCancel={(event) => {
            if (busy || pending) event.preventDefault();
            else setSelection(null);
          }}
        >
          <h2 id={visibilityTitle}>
            {selection.type === 'PUBLISH'
              ? text('Опубликовать проверенную версию', 'Тексерілген нұсқаны жариялау')
              : selection.type === 'DELETE'
                ? text('Удалить PDF?', 'PDF жою керек пе?')
                : selection.type === 'RESTORE'
                  ? text('Восстановить PDF?', 'PDF қалпына келтіру керек пе?')
                  : text('Снять публикацию', 'Жариялауды тоқтату')}
          </h2>
          <p>
            {text('Версия', 'Нұсқа')} {selection.artifact.version} ·{' '}
            {text(...protocolLabels[selection.artifact.kind])} ·{' '}
            {selection.artifact.lang.toUpperCase()}
          </p>
          {!selection.artifact.deletedAt && <ProtocolPreview artifact={selection.artifact} />}
          {selection.type === 'DELETE' && (
            <p>
              {text(
                'Документ исчезнет из списка и станет недоступен зрителям. Его можно восстановить в разделе «Удалённые».',
                'Құжат тізімнен алынып, көрермендерге жабылады. «Жойылған» бөлімінде қалпына келтіруге болады.',
              )}
            </p>
          )}
          {selection.type === 'RESTORE' && (
            <p>
              {text(
                'Документ вернётся в список без публикации.',
                'Құжат тізімге жарияланбай қайтарылады.',
              )}
            </p>
          )}
          <details className="protocol-file-details">
            <summary>{text('Добавить комментарий', 'Түсініктеме қосу')}</summary>
            <label>
              {text('Комментарий (необязательно)', 'Түсініктеме (міндетті емес)')}
              <textarea
                value={visibilityReason}
                maxLength={500}
                disabled={blocked}
                onChange={(event) => setVisibilityReason(event.target.value)}
              />
            </label>
          </details>
          <label className="protocol-approval">
            <input
              type="checkbox"
              disabled={blocked}
              checked={approved === approval}
              onChange={(event) => setApproved(event.target.checked ? approval : '')}
            />
            {selection.type === 'PUBLISH'
              ? text(
                  'Я проверил PDF и подтверждаю публикацию этой версии для зрителей.',
                  'PDF-ті тексеріп, осы нұсқаны көрермендерге жариялауды растаймын.',
                )
              : selection.type === 'DELETE' || selection.type === 'RESTORE'
                ? text(
                    'Подтверждаю действие с этой версией PDF.',
                    'PDF-тің осы нұсқасына әрекетті растаймын.',
                  )
                : text(
                    'Подтверждаю закрытие гостевого скачивания этой версии. История и файл сохранятся.',
                    'Осы нұсқаны қонақтарға жүктеуді жабуды растаймын. Тарих пен файл сақталады.',
                  )}
          </label>
          {selection.type === 'PUBLISH' &&
            (!target?.sourceCurrent || !history?.tournamentPublished) && (
              <p className="error-box">
                {protocolError(
                  !history?.tournamentPublished
                    ? 'TOURNAMENT_NOT_PUBLISHED'
                    : 'PROTOCOL_SOURCE_CHANGED',
                  locale === 'kk',
                )}
              </p>
            )}
          <div className="protocol-artifact-actions">
            <button
              type="button"
              disabled={
                blocked ||
                !validReason(visibilityReason) ||
                approved !== approval ||
                !target ||
                (selection.type === 'PUBLISH' &&
                  (!target.sourceCurrent || !history?.tournamentPublished))
              }
              className="solid-button"
              onClick={confirmVisibility}
            >
              {selection.type === 'PUBLISH'
                ? text('Опубликовать PDF', 'PDF жариялау')
                : selection.type === 'DELETE'
                  ? text('Удалить PDF', 'PDF жою')
                  : selection.type === 'RESTORE'
                    ? text('Восстановить', 'Қалпына келтіру')
                    : text('Снять публикацию', 'Жариялауды тоқтату')}
            </button>
            <button type="button" disabled={busy || !!pending} onClick={() => setSelection(null)}>
              {text('Отмена', 'Бас тарту')}
            </button>
          </div>
          <p className="field-note">
            {text(
              'Для подтверждения отметьте флажок выше. Комментарий необязателен.',
              'Растау үшін жоғарыдағы құсбелгіні белгілеңіз. Түсініктеме міндетті емес.',
            )}
          </p>
          {error && (
            <p className="error-box" role="alert">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
        </dialog>
      )}
      <section className="panel protocol-publish-card">
        <h2>{text('Сохранённые документы', 'Сақталған құжаттар')}</h2>
        {!history ? (
          <p role="status">{text('Загрузка…', 'Жүктелуде…')}</p>
        ) : !history.artifacts.length ? (
          <p>{text('Сохранённых версий пока нет.', 'Сақталған нұсқалар әлі жоқ.')}</p>
        ) : (
          <div className="protocol-artifacts">
            {history.artifacts
              .filter((artifact) => !artifact.deletedAt)
              .map((artifact) => (
                <ProtocolArtifactCard key={artifact.id} artifact={artifact}>
                  <button
                    type="button"
                    disabled={
                      blocked || !!selection || (!artifact.publishedAt && !artifact.sourceCurrent)
                    }
                    onClick={() => {
                      setSelection({
                        artifact: structuredClone(artifact),
                        type: artifact.publishedAt ? 'UNPUBLISH' : 'PUBLISH',
                      });
                      setVisibilityReason('');
                      setApproved('');
                    }}
                  >
                    {artifact.publishedAt
                      ? text('Снять публикацию', 'Жариялауды тоқтату')
                      : text('Опубликовать', 'Жариялау')}
                  </button>
                  <button
                    type="button"
                    disabled={blocked || !!selection}
                    onClick={() => {
                      setSelection({ artifact: structuredClone(artifact), type: 'DELETE' });
                      setVisibilityReason('');
                      setApproved('');
                    }}
                  >
                    {text('Удалить', 'Жою')}
                  </button>
                </ProtocolArtifactCard>
              ))}
          </div>
        )}
        {history?.artifacts.some((artifact) => artifact.deletedAt) && (
          <details className="protocol-file-details">
            <summary>{text('Удалённые PDF', 'Жойылған PDF')}</summary>
            <div className="protocol-artifacts">
              {history.artifacts
                .filter((artifact) => artifact.deletedAt)
                .map((artifact) => (
                  <article className="protocol-artifact" key={artifact.id}>
                    <h3>
                      {text(...protocolLabels[artifact.kind])} · {text('Версия', 'Нұсқа')}{' '}
                      {artifact.version}
                    </h3>
                    <button
                      type="button"
                      disabled={blocked || !!selection}
                      onClick={() => {
                        setSelection({ artifact: structuredClone(artifact), type: 'RESTORE' });
                        setVisibilityReason('');
                        setApproved('');
                      }}
                    >
                      {text('Восстановить', 'Қалпына келтіру')}
                    </button>
                  </article>
                ))}
            </div>
          </details>
        )}
        <div className="protocol-artifact-actions">
          {beforeVersion && (
            <button
              type="button"
              disabled={busy || !!pending || !!selection}
              onClick={() => setBeforeVersion(undefined)}
            >
              {text('Последние версии', 'Соңғы нұсқалар')}
            </button>
          )}
          {history?.nextBeforeVersion && (
            <button
              type="button"
              disabled={busy || !!pending || !!selection}
              onClick={() => setBeforeVersion(history.nextBeforeVersion!)}
            >
              {text('Более ранние версии', 'Бұрынғы нұсқалар')}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
