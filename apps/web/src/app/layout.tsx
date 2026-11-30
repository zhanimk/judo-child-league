import { LanguageProvider } from '../shared/i18n/provider';
import type { Metadata } from 'next';
import './globals.css';
import '../shared/theme/theme.css';
import { ThemeProvider } from '../shared/theme/provider';
export const metadata: Metadata = {
  title: 'Judo Child League — Управление турнирами',
  description: 'Подготовка и проведение соревнований по дзюдо',
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="kk" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('judo.theme');document.documentElement.dataset.theme=t==='light'||t==='dark'?t:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch{}",
          }}
        />
      </head>
      <body>
        <LanguageProvider>
          <ThemeProvider>{children}</ThemeProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
