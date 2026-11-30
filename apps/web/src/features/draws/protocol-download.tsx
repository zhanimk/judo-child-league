'use client';
import Link from 'next/link';
import { useLanguage } from '../../shared/i18n/provider';
export function ProtocolDownload({
  tournamentId,
  categoryId,
}: {
  tournamentId: string;
  categoryId?: string;
}) {
  const { text } = useLanguage();
  const query = new URLSearchParams({ section: 'protocols' });
  if (categoryId) query.set('categoryId', categoryId);
  return (
    <Link className="solid-link" href={`/tournaments/${tournamentId}?${query}`}>
      {text('Создать протоколы', 'Хаттамаларды жасау')} ↓
    </Link>
  );
}
