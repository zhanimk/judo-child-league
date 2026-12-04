import type { Application, CoachTournament } from './model.ts';
export function registrationIsOpen(t: CoachTournament, now = Date.now()) {
  return (
    !t.archivedAt &&
    t.status !== 'FINISHED' &&
    t.registrationOpen !== false &&
    !!t.registrationSettings?.open &&
    (!t.registrationSettings.closesAt || Date.parse(t.registrationSettings.closesAt) > now)
  );
}
export function tournamentPhase(t: { status?: string; archivedAt?: string | null }) {
  return t.archivedAt
    ? 'ARCHIVED'
    : t.status === 'FINISHED'
      ? 'FINISHED'
      : t.status === 'RUNNING'
        ? 'RUNNING'
        : 'UPCOMING';
}
export function tournamentPhaseLabel(
  t: { status?: string; archivedAt?: string | null },
  kk: boolean,
) {
  return {
    ARCHIVED: ['В архиве', 'Мұрағатта'],
    FINISHED: ['Завершён', 'Аяқталды'],
    RUNNING: ['Турнир идёт', 'Турнир өтіп жатыр'],
    UPCOMING: ['Предстоящий', 'Алдағы турнир'],
  }[tournamentPhase(t)][kk ? 1 : 0];
}
export function canCreateApplication(
  t: CoachTournament,
  applications: readonly Pick<Application, 'tournamentId'>[],
  now = Date.now(),
) {
  return registrationIsOpen(t, now) && !applications.some((a) => a.tournamentId === t.id);
}
