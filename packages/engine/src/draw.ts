export type Entry = Readonly<{ id: string; clubId: string }>;
export type Slot = Readonly<{ entryId: string }> | Readonly<{ winnerOf: string }>;
export type Match = Readonly<{ id: string; round: number; white: Slot; blue: Slot }>;
export type Draw = Readonly<{
  algorithm: 'custom-club-balanced-v1';
  seed: number;
  size: number;
  positions: readonly (Entry | null)[];
  matches: readonly Match[];
  firstRoundClubPairs: number;
  optimalityProven: false;
}>;

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** Custom, unseeded draw only. Club balancing is a heuristic, not an IJF profile. */
export function createDraw(entries: readonly Entry[], seed: number): Draw {
  if (entries.length < 2 || entries.length > 128) throw new Error('ENTRY_COUNT');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('INVALID_SEED');
  if (entries.some((e) => !e.id.trim() || !e.clubId.trim())) throw new Error('INVALID_ENTRY');
  if (new Set(entries.map((e) => e.id)).size !== entries.length) throw new Error('DUPLICATE_ENTRY');
  const rng = random(seed);
  const size = 2 ** Math.ceil(Math.log2(entries.length));
  const ordered = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  function split(list: Entry[], capacity: number): (Entry | null)[] {
    if (capacity === 1) return [list[0] ? { ...list[0] } : null];
    const groups = new Map<string, Entry[]>();
    for (const e of list) groups.set(e.clubId, [...(groups.get(e.clubId) ?? []), e]);
    const buckets = shuffle([...groups.values()], rng).sort((a, b) => b.length - a.length);
    const left: Entry[] = [],
      right: Entry[] = [];
    for (const group of buckets) {
      for (const entry of shuffle([...group], rng)) {
        const lc = left.filter((e) => e.clubId === entry.clubId).length;
        const rc = right.filter((e) => e.clubId === entry.clubId).length;
        const takeLeft =
          left.length >= capacity / 2
            ? false
            : right.length >= capacity / 2
              ? true
              : lc !== rc
                ? lc < rc
                : left.length !== right.length
                  ? left.length < right.length
                  : rng() < 0.5;
        (takeLeft ? left : right).push(entry);
      }
    }
    return [...split(left, capacity / 2), ...split(right, capacity / 2)];
  }
  const positions = split(ordered, size);
  const matches: Match[] = [];
  let sources: (Slot | null)[] = positions.map((e) => (e ? { entryId: e.id } : null));
  let round = 1;
  while (sources.length > 1) {
    const next: (Slot | null)[] = [];
    for (let i = 0; i < sources.length; i += 2) {
      const white = sources[i],
        blue = sources[i + 1];
      if (!white || !blue) {
        next.push(white ?? blue);
        continue;
      }
      const id = `r${round}-m${i / 2 + 1}`;
      matches.push({ id, round, white, blue });
      next.push({ winnerOf: id });
    }
    sources = next;
    round++;
  }
  let firstRoundClubPairs = 0;
  for (let i = 0; i < size; i += 2) {
    if (positions[i] && positions[i + 1] && positions[i]!.clubId === positions[i + 1]!.clubId)
      firstRoundClubPairs++;
  }
  return {
    algorithm: 'custom-club-balanced-v1',
    seed,
    size,
    positions,
    matches,
    firstRoundClubPairs,
    optimalityProven: false,
  };
}

/** Replay confirmed winners without mutating the draw. BYEs never become results. */
export function resolveMatches(draw: Draw, winners: Readonly<Record<string, string>>) {
  const known = new Set(draw.matches.map((m) => m.id));
  for (const id of Object.keys(winners)) if (!known.has(id)) throw new Error('UNKNOWN_MATCH');
  const resolved = new Map<string, string>();
  const rows = [];
  const resolve = (slot: Slot) => ('entryId' in slot ? slot.entryId : resolved.get(slot.winnerOf));
  for (const match of draw.matches) {
    const white = resolve(match.white),
      blue = resolve(match.blue);
    const winner = winners[match.id];
    if (winner !== undefined) {
      if (!white || !blue) throw new Error('DEPENDENCY_UNCONFIRMED');
      if (winner !== white && winner !== blue) throw new Error('INVALID_WINNER');
      resolved.set(match.id, winner);
    }
    rows.push({
      ...match,
      whiteEntryId: white,
      blueEntryId: blue,
      winnerEntryId: winner,
      ready: !!white && !!blue && winner === undefined,
    });
  }
  return rows;
}
