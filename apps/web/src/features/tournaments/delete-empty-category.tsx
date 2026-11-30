'use client';
import { useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import type { Category } from './types';
import type { AdministrationOperation } from './administration-command';

export function DeleteEmptyCategory({
  category,
  revision,
  blocked,
  send,
}: {
  category: Category;
  revision: number;
  blocked: boolean;
  send: (
    operation: AdministrationOperation,
    payload: { expectedRevision: number; [key: string]: unknown },
  ) => Promise<void>;
}) {
  const { text } = useLanguage();
  const [confirmation, setConfirmation] = useState<{ name: string; revision: number } | null>(null);
  if ((category.entries?.length ?? category._count?.entries ?? 0) > 0 || category.draw) return null;
  if (!confirmation)
    return (
      <button
        type="button"
        disabled={blocked}
        onClick={() => setConfirmation({ name: category.name, revision })}
      >
        {text('Удалить пустую категорию', 'Бос санатты жою')}
      </button>
    );
  const stale = revision !== confirmation.revision || category.name !== confirmation.name;
  return (
    <div>
      <p>
        {text('Удалить категорию', 'Санатты жою')}: <strong>{confirmation.name}</strong>?
      </p>
      <p>
        {text(
          'Удаление необратимо. Категории с участниками или историей схваток сохраняются.',
          'Жоюды қайтару мүмкін емес. Қатысушылары немесе белдесу тарихы бар санаттар сақталады.',
        )}
      </p>
      {stale && (
        <p role="alert">
          {text(
            'Данные изменились. Откройте подтверждение заново.',
            'Деректер өзгерді. Растауды қайта ашыңыз.',
          )}
        </p>
      )}
      <button
        type="button"
        disabled={blocked || stale}
        onClick={() => {
          void send('DELETE_EMPTY_CATEGORY', {
            categoryId: category.id,
            confirmationName: confirmation.name,
            expectedRevision: confirmation.revision,
          });
        }}
      >
        {text('Подтвердить удаление', 'Жоюды растау')}
      </button>
      <button type="button" disabled={blocked} onClick={() => setConfirmation(null)}>
        {text('Отмена', 'Бас тарту')}
      </button>
    </div>
  );
}
