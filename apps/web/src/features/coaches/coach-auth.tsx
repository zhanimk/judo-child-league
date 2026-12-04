'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Brand } from '../../components/layout/brand';
import { useLanguage, LanguageSwitch } from '../../shared/i18n/provider';
import { ThemeSwitch } from '../../shared/theme/provider';
import { request } from '../tournaments/api';
import { coachMessage } from './model';
import '../../components/layout/platform.css';
import './coaches.css';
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
      <form className="panel coach-auth-card" onSubmit={submit}>
        <div className="coach-header">
          <Brand />
          <ThemeSwitch />
          <LanguageSwitch />
        </div>
        <h1>
          {mode === 'LOGIN'
            ? text('Вход тренера', 'Жаттықтырушының кіруі')
            : mode === 'REGISTER'
              ? text('Регистрация тренера', 'Жаттықтырушыны тіркеу')
              : mode === 'LINK'
                ? text('Подтвердить телефон аккаунта', 'Аккаунт телефонын растау')
                : text('Восстановить пароль', 'Құпиясөзді қалпына келтіру')}
        </h1>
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
              <p className="coach-notice">{coachMessage('SMS_NOT_CONFIGURED', locale === 'kk')}</p>
            )}
            <fieldset disabled={busy} className="coach-fields">
              {mode === 'REGISTER' && (
                <label>
                  {text('ФИО тренера', 'Жаттықтырушының аты-жөні')}
                  <input
                    required
                    minLength={2}
                    maxLength={80}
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
                  placeholder="+7 …"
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
            <button className="solid-button" disabled={busy || (mode !== 'LOGIN' && !challengeId)}>
              {mode === 'LOGIN' ? text('Войти', 'Кіру') : text('Подтвердить', 'Растау')}
            </button>
          </>
        )}
        <nav className="coach-actions">
          <Link href="/coach/login">{text('Вход по телефону', 'Телефонмен кіру')}</Link>
          <Link href="/coach/register">{text('Регистрация', 'Тіркелу')}</Link>
          <Link href="/coach/forgot-password">
            {text('Забыли пароль?', 'Құпиясөзді ұмыттыңыз ба?')}
          </Link>
        </nav>
      </form>
    </main>
  );
}
