'use client';
import { useState } from 'react';
import { useLanguage } from '../../shared/i18n/provider';
import { coachMessage, fileData, type RegistrationSettings } from './model';
export function RegistrationSettingsFields({
  value,
  onChange,
  disabled = false,
}: {
  value: RegistrationSettings;
  onChange: (v: RegistrationSettings) => void;
  disabled?: boolean;
}) {
  const { text, locale } = useLanguage();
  const [error, setError] = useState('');
  return (
    <fieldset disabled={disabled} className="coach-fields">
      <label>
        <input
          type="checkbox"
          checked={value.open}
          onChange={(e) => onChange({ ...value, open: e.target.checked })}
        />
        {text('Приём заявок тренеров открыт', 'Жаттықтырушылар өтінімін қабылдау ашық')}
      </label>
      <label>
        {text('Стоимость', 'Құны')}
        <input
          required
          type="number"
          min={1}
          max={10000000}
          value={value.priceTenge || ''}
          onChange={(e) => onChange({ ...value, priceTenge: Number(e.target.value) })}
        />
      </label>
      <label>
        {text('Расчёт оплаты', 'Төлемді есептеу')}
        <select
          value={value.priceUnit}
          onChange={(e) => onChange({ ...value, priceUnit: e.target.value as 'ATHLETE' | 'TEAM' })}
        >
          <option value="ATHLETE">{text('Тенге за спортсмена', 'Спортшыға теңге')}</option>
          <option value="TEAM">{text('Тенге за заявку команды', 'Команда өтініміне теңге')}</option>
        </select>
      </label>
      <label>
        {text('Получатель Kaspi', 'Kaspi алушысы')}
        <input
          required
          maxLength={200}
          value={value.recipient}
          onChange={(e) => onChange({ ...value, recipient: e.target.value })}
        />
      </label>
      <label>
        {text('QR Kaspi · изображение до 400 КБ', 'Kaspi QR · сурет 400 КБ дейін')}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f)
              void fileData(f, 400000)
                .then((qrData) => {
                  onChange({ ...value, qrData });
                  setError('');
                })
                .catch((err) => setError(coachMessage(err, locale === 'kk')));
          }}
        />
      </label>
      {value.qrData && (
        <img
          className="coach-qr"
          src={value.qrData}
          alt={text('QR оплаты Kaspi', 'Kaspi төлем QR')}
        />
      )}
      <label>
        {text('Окончание приёма (необязательно)', 'Қабылдаудың аяқталуы (міндетті емес)')}
        <input
          type="datetime-local"
          value={
            value.closesAt
              ? new Date(
                  Date.parse(value.closesAt) - new Date(value.closesAt).getTimezoneOffset() * 60000,
                )
                  .toISOString()
                  .slice(0, 16)
              : ''
          }
          onChange={(e) =>
            onChange({
              ...value,
              closesAt: e.target.value ? new Date(e.target.value).toISOString() : '',
            })
          }
        />
      </label>
      <label className="coach-wide">
        {text(
          'Утверждённый текст соглашения об ответственности',
          'Жауапкершілік келісімінің бекітілген мәтіні',
        )}
        <textarea
          required
          minLength={10}
          maxLength={12000}
          rows={7}
          value={value.agreement}
          onChange={(e) => onChange({ ...value, agreement: e.target.value })}
        />
      </label>
      {error && (
        <p className="error-box" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
