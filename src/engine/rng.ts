/* Seeded RNG (mulberry32). The generator state lives INSIDE BattleState (`state.rng`),
 * so the same seed + the same actions always produce the same battle, and a saved
 * state resumes with exactly the same future randomness. */

export interface HasRng {
  rng: number;
}

/** Float in [0, 1). Advances the state. */
export function nextRandom(s: HasRng): number {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Integer in [0, n). */
export function randomInt(s: HasRng, n: number): number {
  return Math.floor(nextRandom(s) * n);
}

export function randomPick<T>(s: HasRng, items: readonly T[]): T {
  if (items.length === 0) throw new Error('randomPick: empty list');
  return items[randomInt(s, items.length)] as T;
}

/** In-place Fisher-Yates. */
export function shuffleInPlace<T>(s: HasRng, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(s, i + 1);
    const tmp = items[i] as T;
    items[i] = items[j] as T;
    items[j] = tmp;
  }
  return items;
}

/** Pick an index by weight. Weights <= 0 are never picked. */
export function weightedIndex(s: HasRng, weights: readonly number[]): number {
  const total = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (total <= 0) throw new Error('weightedIndex: no positive weights');
  let r = nextRandom(s) * total;
  for (let i = 0; i < weights.length; i++) {
    r -= Math.max(0, weights[i] as number);
    if (r < 0) return i;
  }
  return weights.length - 1;
}

/** Tiny standalone seeded RNG for things outside BattleState (bots, tests). */
export function makeRng(seed: number): () => number {
  const holder: HasRng = { rng: seed | 0 };
  return () => nextRandom(holder);
}
