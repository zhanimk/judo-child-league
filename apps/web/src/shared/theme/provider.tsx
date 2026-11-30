'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useLanguage } from '../i18n/provider';
type Theme = 'system' | 'light' | 'dark';
const ThemeContext = createContext<{ theme: Theme; change: (theme: Theme) => void }>({
  theme: 'system',
  change: () => {},
});
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>('system');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('judo.theme');
      if (saved === 'light' || saved === 'dark') setTheme(saved);
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme, ready]);
  function change(value: Theme) {
    setTheme(value);
    try {
      localStorage.setItem('judo.theme', value);
    } catch {}
  }
  return <ThemeContext.Provider value={{ theme, change }}>{children}</ThemeContext.Provider>;
}
export function ThemeSwitch() {
  const { theme, change } = useContext(ThemeContext);
  const { text } = useLanguage();
  return (
    <select
      className="theme-switch"
      aria-label={text('Тема оформления', 'Көрініс тақырыбы')}
      value={theme}
      onChange={(event) => change(event.target.value as Theme)}
    >
      <option value="system">{text('Как на устройстве', 'Құрылғыдағыдай')}</option>
      <option value="light">{text('Светлая', 'Ашық')}</option>
      <option value="dark">{text('Тёмная', 'Қараңғы')}</option>
    </select>
  );
}
