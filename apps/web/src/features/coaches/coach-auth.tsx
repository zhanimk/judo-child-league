'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Brand } from '../../components/layout/brand';
import { useLanguage, LanguageSwitch } from '../../shared/i18n/provider';
import { ThemeSwitch } from '../../shared/theme/provider';
import { request } from '../tournaments/api';
import { coachMessage } from './model';
import { CoachIcon } from './coach-icon';
import '../../components/layout/platform.css';
import './coaches.css';
import './coach-auth.css';
export function CoachAuth({ mode }: { mode: 'LOGIN' | 'REGISTER' | 'RESET' | 'LINK' }) {
  const { text, locale } = useLanguage(),
    router = useRouter();
  const [phone, setPhone] = useState(''),
    [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    [repeat, setRepeat] = useState(''),
    [code, setCode] = useState(''),
    [challengeId, setChallenge] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [sms, setSms] = useState<boolean | null>(null),
    [done, setDone] = useState(false);
  useEffect(() => {
    request<{ smsAvailable: boolean }>('/coach/capabilities')
      .then((r) => setSms(r.smsAvailable))
      .catch(() => setSms(false));
  }, []);
  async function sendCode() {
    setBusy(true);
    setError('');
    try {
      const result = await request<{ challengeId: string }>(
        mode === 'LINK' ? '/coach/phone/link/request' : '/coach/phone/request',
        {
          id: crypto.randomUUID(),
          phone,
          purpose: mode === 'REGISTER' ? 'REGISTER' : mode === 'LINK' ? 'LINK' : 'RESET',
        },
      );
      setChallenge(result.challengeId);
    } catch (e) {
      setError(coachMessage(e, locale === 'kk'));
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (mode !== 'LOGIN' && mode !== 'LINK' && password !== repeat) {
      setError(text('Пароли не совпадают.', 'Құпиясөздер сәйкес емес.'));
      return;
    }
    setBusy(true);
    try {
      if (mode === 'LOGIN') {
        await request('/coach/login', { phone, password });
        router.replace('/coach');
        return;
      }
      await request(mode === 'LINK' ? '/coach/phone/link/verify' : '/coach/phone/verify', {
        challengeId,
        code,
        ...(mode !== 'LINK' ? { password } : {}),
        ...(mode === 'REGISTER' ? { name } : {}),
      });
      setDone(true);
    } catch (err) {
      setError(coachMessage(err, locale === 'kk'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="platform coach-experience coach-auth-page">
      <div className="coach-auth-layout">
        <aside className="coach-auth-story">
          <Link
            href="/public"
            className="coach-auth-brand"
            aria-label={text('На страницу соревнований', 'Жарыстар бетіне')}
          >
            <Brand />
          </Link>
          <div className="coach-auth-story-copy">
            <span className="coach-auth-eyebrow">{text('ДЛЯ ТРЕНЕРОВ', 'ЖАТТЫҚТЫРУШЫЛАРҒА')}</span>
            <h2>
              {text('За каждой победой —', 'Әр жеңістің артында —')}
              <br />
              <em>{text('ваша команда.', 'сіздің командаңыз.')}</em>
            </h2>
            <p>
              {text(
                'Соберите состав, подайте заявку и готовьтесь к выходу на татами. Всё для вашей команды — в одном кабинете.',
                'Құрамды жинаңыз, өтінім беріңіз және татамиге шығуға дайындалыңыз. Командаңызға қажеттінің бәрі — бір кабинетте.',
              )}
            </p>
          </div>
          <div className="coach-auth-benefits">
            {[
              {
                icon: 'profile' as const,
                title: text('Команда', 'Команда'),
                copy: text('Спортсмены и категории', 'Спортшылар мен санаттар'),
              },
              {
                icon: 'file' as const,
                title: text('Заявки', 'Өтінімдер'),
                copy: text('Подача и статус рассмотрения', 'Жіберу және қаралу мәртебесі'),
              },
              {
                icon: 'trophy' as const,
                title: text('Соревнования', 'Жарыстар'),
                copy: text('Турниры вашей команды', 'Командаңыздың турнирлері'),
              },
            ].map((item) => (
              <div key={item.icon}>
                <span>
                  <CoachIcon name={item.icon} />
                </span>
                <div>
                  <strong>{item.title}</strong>
                  <p>{item.copy}</p>
                </div>
              </div>
            ))}
          </div>
          <Link href="/public" className="coach-auth-back">
            ← {text('К соревнованиям', 'Жарыстарға оралу')}
          </Link>
          <span className="coach-auth-story-mark" aria-hidden="true">
            柔道
          </span>
        </aside>
        <section className="coach-auth-form-panel">
          <div className="coach-auth-preferences">
            <ThemeSwitch />
            <LanguageSwitch />
          </div>
          <form className="panel coach-auth-card" onSubmit={submit}>
            <span className="coach-auth-eyebrow">JUDO CHILD LEAGUE</span>
            {(mode === 'LOGIN' || mode === 'REGISTER') && (
              <nav
                className="coach-auth-tabs"
                aria-label={text('Доступ в кабинет тренера', 'Жаттықтырушы кабинетіне кіру')}
              >
                <Link href="/coach/login" aria-current={mode === 'LOGIN' ? 'page' : undefined}>
                  {text('Вход', 'Кіру')}
                </Link>
                <Link
                  href="/coach/register"
                  aria-current={mode === 'REGISTER' ? 'page' : undefined}
                >
                  {text('Регистрация', 'Тіркелу')}
                </Link>
              </nav>
            )}
            <h1>
              {mode === 'LOGIN'
                ? text('С возвращением!', 'Қайта оралуыңызбен!')
                : mode === 'REGISTER'
                  ? text('Создайте кабинет тренера', 'Жаттықтырушы кабинетін ашыңыз')
                  : mode === 'LINK'
                    ? text('Подтвердить телефон аккаунта', 'Аккаунт телефонын растау')
                    : text('Восстановить пароль', 'Құпиясөзді қалпына келтіру')}
            </h1>
            <p className="coach-auth-description">
              {mode === 'LOGIN'
                ? text(
                    'Войдите, чтобы управлять составом команды и заявками на турниры.',
                    'Команда құрамын және турнир өтінімдерін басқару үшін кіріңіз.',
                  )
                : mode === 'REGISTER'
                  ? text(
                      'Представьтесь и подтвердите номер телефона. Затем задайте пароль для входа.',
                      'Аты-жөніңізді енгізіп, телефон нөмірін растаңыз. Содан кейін кіру құпиясөзін орнатыңыз.',
                    )
                  : text('Подтвердите номер с помощью SMS-кода.', 'Нөмірді SMS кодымен растаңыз.')}
            </p>
            {done ? (
              <p role="status">
                {text(
                  'Готово. Теперь можно войти с номером и паролем.',
                  'Дайын. Енді нөмір мен құпиясөз арқылы кіре аласыз.',
                )}{' '}
                <Link href="/coach/login">{text('Войти', 'Кіру')}</Link>
              </p>
            ) : (
              <>
                {sms === false && mode !== 'LOGIN' && (
                  <p className="coach-notice">
                    {coachMessage('SMS_NOT_CONFIGURED', locale === 'kk')}
                  </p>
                )}
                <fieldset disabled={busy} className="coach-fields">
                  {mode === 'REGISTER' && (
                    <label>
                      {text('ФИО тренера', 'Жаттықтырушының аты-жөні')}
                      <input
                        required
                        minLength={2}
                        maxLength={80}
                        placeholder={text('Например, Алишер Садыков', 'Мысалы, Әлішер Садықов')}
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                  )}
                  <label>
                    {text('Номер телефона', 'Телефон нөмірі')}
                    <input
                      required
                      type="tel"
                      autoComplete="tel"
                      maxLength={30}
                      placeholder="+7 (___) ___-__-__"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        setChallenge('');
                      }}
                    />
                  </label>
                  {mode !== 'LOGIN' && (
                    <>
                      <button
                        type="button"
                        disabled={!sms || phone.trim().length < 10}
                        onClick={() => void sendCode()}
                      >
                        {challengeId
                          ? text('Запросить новый SMS-код', 'Жаңа SMS кодын сұрау')
                          : text('Получить SMS-код', 'SMS кодын алу')}
                      </button>
                      <label>
                        {text('Код из SMS', 'SMS коды')}
                        <input
                          required
                          inputMode="numeric"
                          placeholder="000000"
                          autoComplete="one-time-code"
                          maxLength={10}
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {mode !== 'LINK' && (
                    <>
                      <label>
                        {mode === 'LOGIN'
                          ? text('Пароль', 'Құпиясөз')
                          : text(
                              'Новый пароль · минимум 12 символов',
                              'Жаңа құпиясөз · кемінде 12 таңба',
                            )}
                        <input
                          required
                          type="password"
                          minLength={mode === 'LOGIN' ? 1 : 12}
                          maxLength={128}
                          autoComplete={mode === 'LOGIN' ? 'current-password' : 'new-password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {mode !== 'LOGIN' && mode !== 'LINK' && (
                    <label>
                      {text('Повторите пароль', 'Құпиясөзді қайталаңыз')}
                      <input
                        required
                        type="password"
                        minLength={12}
                        maxLength={128}
                        autoComplete="new-password"
                        value={repeat}
                        onChange={(e) => setRepeat(e.target.value)}
                      />
                    </label>
                  )}
                </fieldset>
                {error && (
                  <p role="alert" className="error-box">
                    {error}
                  </p>
                )}
                <button
                  className="solid-button"
                  disabled={busy || (mode !== 'LOGIN' && !challengeId)}
                >
                  {mode === 'LOGIN' ? text('Войти', 'Кіру') : text('Подтвердить', 'Растау')}
                </button>
              </>
            )}
            <nav className="coach-actions coach-auth-help">
              {mode !== 'LOGIN' && mode !== 'REGISTER' && (
                <Link href="/coach/login">{text('Вход тренера', 'Жаттықтырушының кіруі')}</Link>
              )}
              <Link href="/coach/forgot-password">
                {text('Забыли пароль?', 'Құпиясөзді ұмыттыңыз ба?')}
              </Link>
            </nav>
          </form>
          <p className="coach-auth-footer">
            <CoachIcon name="lock" />
            {text('Личный кабинет вашей команды', 'Командаңыздың жеке кабинеті')}
          </p>
        </section>
      </div>
    </main>
  );
}
