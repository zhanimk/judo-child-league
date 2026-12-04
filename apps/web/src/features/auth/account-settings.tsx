'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { request } from '../tournaments/api';
import { useLanguage, LanguageSwitch } from '../../shared/i18n/provider';
import { ThemeSwitch } from '../../shared/theme/provider';
export function AccountSettings() {
  const { text } = useLanguage();
  const [user, setUser] = useState<{ name: string } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    request<{ name: string }>('/auth/me')
      .then(setUser)
      .catch(() => setError(true));
  }, []);
  return (
    <section className="panel form-panel">
      <h1>{text('Настройки', 'Баптаулар')}</h1>
      {error ? (
        <p role="alert">{text('Не удалось загрузить аккаунт.', 'Аккаунт жүктелмеді.')}</p>
      ) : (
        <p>{user?.name ?? text('Загрузка…', 'Жүктелуде…')}</p>
      )}
      <p className="field-note">
        {text(
          'Аккаунт администратора сохраняется. Удаление аккаунта здесь недоступно. Судей назначайте в разделе «Татами и доступ» нужного турнира.',
          'Әкімші аккаунты сақталады. Бұл жерде аккаунтты жою қолжетімсіз. Төрешілерді қажетті турнирдің «Татами және рұқсат» бөлімінде тағайындаңыз.',
        )}
      </p>
      <p>
        <Link href="/coach">
          {text(
            'Подать заявку своей команды как тренер',
            'Өз командасының өтінімін жаттықтырушы ретінде беру',
          )}
        </Link>
      </p>
      <div className="form-two">
        <label>
          {text('Язык', 'Тіл')}
          <LanguageSwitch />
        </label>
        <label>
          {text('Оформление', 'Көрініс')}
          <ThemeSwitch />
        </label>
      </div>
    </section>
  );
}
