/** Count actual physical assignments, rather than charging an entire split
 * category to its home mat. Completed history contributes no remaining time. */
export function categoryQueueLoads(category: {
  homeTatamiId: string | null;
  durationSeconds: number;
  draw: { contests: { tatamiId: string | null; status: string }[] } | null;
}) {
  const loads = new Map<
    string,
    { tatamiId: string; total: number; remaining: number; seconds: number }
  >();
  for (const row of category.draw?.contests ?? []) {
    const tatamiId = row.tatamiId ?? category.homeTatamiId;
    if (!tatamiId) continue;
    const load = loads.get(tatamiId) ?? { tatamiId, total: 0, remaining: 0, seconds: 0 };
    load.total++;
    if (row.status !== 'CONFIRMED') {
      load.remaining++;
      load.seconds += category.durationSeconds;
    }
    loads.set(tatamiId, load);
  }
  return [...loads.values()];
}
