'use client';
import { useLanguage } from '../i18n/provider';
import './country-flag.css';
export function CountryFlag({ code = false }: { code?: boolean }) {
  const { text } = useLanguage();
  return (
    <span className="participant-country">
      <img src="/flags/kz.svg" width={30} height={15} alt={text('Казахстан', 'Қазақстан')} />
      {code && <span>KAZ</span>}
    </span>
  );
}
