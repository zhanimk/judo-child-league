// Synthetic data used only by the isolated administrative-adjustment verification.
export const adjustmentEntry = (index) => ({
  firstName: 'Тестовый',
  lastName: `Проверка-${String(index).padStart(3, '0')}`,
  birthYear: 2012,
  gender: 'MALE',
});
