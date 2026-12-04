// Synthetic fixtures, never a runtime payment QR or an approved legal agreement.
export const testQr =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhKsAAAAASUVORK5CYII=';
export const testCoachTerms = {
  open: true,
  priceUnit: 'ATHLETE',
  priceTenge: 5000,
  recipient: 'ТЕСТОВЫЙ ПОЛУЧАТЕЛЬ',
  qrData: testQr,
  agreement: 'СИНТЕТИЧЕСКОЕ ТЕСТОВОЕ СОГЛАШЕНИЕ. Не для реального турнира.',
};
export const coachApplicant = (id, categoryId) => ({
  id,
  categoryId,
  firstName: 'Тестовый',
  lastName: 'Заявка-' + id.slice(0, 8),
  birthYear: 2012,
  gender: 'MALE',
});
