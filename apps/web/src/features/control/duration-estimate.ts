export type TimedBout = {
  status: string;
  durationSeconds: number;
  tatamiId: string | null;
  plannedTatamiId?: string | null;
};
/** Planning allowance, not a prediction of Golden Score, rests, or interruptions. */
export function estimateBouts(bouts: TimedBout[]) {
  const remaining = bouts.filter((bout) => ['WAITING', 'READY', 'ACTIVE'].includes(bout.status));
  const mats = new Map<string, number>();
  let totalSeconds = 0;
  let unassignedSeconds = 0;
  for (const bout of remaining) {
    const seconds = Math.max(0, bout.durationSeconds) + 60;
    totalSeconds += seconds;
    const mat = bout.tatamiId ?? bout.plannedTatamiId;
    if (mat) mats.set(mat, (mats.get(mat) ?? 0) + seconds);
    else unassignedSeconds += seconds;
  }
  return {
    count: remaining.length,
    totalSeconds,
    parallelSeconds: Math.max(0, ...mats.values()),
    unassignedSeconds,
  };
}
export function durationLabel(seconds: number, kazakh: boolean) {
  const minutes = Math.ceil(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours
    ? `${hours} ${kazakh ? 'сағ' : 'ч'}${minutes % 60 ? ` ${minutes % 60} мин` : ''}`
    : `${minutes} мин`;
}
