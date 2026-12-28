import type { EnemyDef, EnemyState, IntentDef, PostureDef, Registry } from './types';

/* Pure Posture rules: no state is changed here. The stateful parts (spending, breaking,
 * refilling) are in ops.ts and battle.ts so that every change emits an event. */

export const DEFAULT_FLINCH = 1;
export const DEFAULT_BREAK_BOOST = 2;

export const flinchOf = (pd: PostureDef): number => pd.flinch ?? DEFAULT_FLINCH;
export const boostOf = (pd: PostureDef): number => pd.breakBoost ?? DEFAULT_BREAK_BOOST;

export const intentCost = (it: IntentDef | undefined): number => it?.cost ?? 0;

/**
 * Posture as the enemy will see it when its turn begins. After a break the bar is boosted, and it
 * scales back down in proportion (rounding up, so a nonzero value never becomes 0).
 */
export function scaledValue(pd: PostureDef | undefined, p: { value: number; boosted: boolean }): number {
  return p.boosted && pd ? Math.ceil(p.value / boostOf(pd)) : p.value;
}

/**
 * The intent the enemy will really do: its planned one, or the first rung down its `fallback`
 * chain that it can pay for. Enemies without Posture always do the planned intent.
 */
export function effectiveIntentId(def: EnemyDef | undefined, e: EnemyState): string | null {
  if (!e.intent) return null;
  if (!def || !e.posture) return e.intent;
  const seen = new Set<string>();
  const have = scaledValue(def.posture, e.posture);
  let id = e.intent;
  for (;;) {
    const it = def.intents.find((i) => i.id === id);
    if (!it || intentCost(it) <= have) return id;
    seen.add(id);
    if (!it.fallback || seen.has(it.fallback)) return id; // validation forbids this; stay safe at runtime
    id = it.fallback;
  }
}

export interface LadderRung {
  intent: IntentDef;
  cost: number;
  /** The enemy has enough Posture for this rung right now. */
  affordable: boolean;
  /** This is the rung it would do if its turn came now. */
  current: boolean;
}

/** The planned intent and everything below it, top to bottom. Empty when the enemy has no Posture or no intent. */
export function intentLadder(reg: Registry, e: EnemyState): LadderRung[] {
  const def = reg.enemies.get(e.defId);
  if (!def || !e.posture || !e.intent) return [];
  const now = effectiveIntentId(def, e);
  const have = scaledValue(def.posture, e.posture);
  const out: LadderRung[] = [];
  const seen = new Set<string>();
  let id: string | undefined = e.intent;
  while (id && !seen.has(id)) {
    seen.add(id);
    const intent = def.intents.find((i) => i.id === id);
    if (!intent) break;
    out.push({ intent, cost: intentCost(intent), affordable: intentCost(intent) <= have, current: intent.id === now });
    id = intent.fallback;
  }
  return out;
}

/**
 * While the Posture bar is boosted (x `scale`) each point is worth 1/scale of the damage and the
 * enemy must hold scale x its move's cost: the bar is fatter, but guarding is no stronger, so a
 * recovering enemy is hard to break again without becoming a wall.
 */
export const absorbPerPoint = (pd: PostureDef, scale: number): number => pd.absorb / scale;

/** How many Posture points the enemy spends guarding one hit (0 = it just takes it). */
export function guardPoints(pd: PostureDef, p: { posture: number; hp: number; keep: number; damage: number; scale?: number }): number {
  if (p.damage <= 0 || p.posture <= 0) return 0;
  const scale = p.scale ?? 1;
  const absorb = absorbPerPoint(pd, scale);
  const keep = p.keep * scale;
  const need = Math.ceil(p.damage / absorb - 1e-9);
  // 'thrifty' never spends its last point: that would break itself.
  const cap = Math.min(pd.guard === 'thrifty' ? p.posture - 1 : p.posture, need);
  let want: number;
  if (typeof pd.guard === 'function') {
    want = pd.guard({ damage: p.damage, hp: p.hp, posture: p.posture, keep, absorb });
  } else if (pd.guard === 'never') {
    want = 0;
  } else {
    if (pd.minHit !== undefined && p.damage < pd.minHit) return 0;
    want = pd.guard === 'greedy' ? need : Math.max(0, p.posture - keep);
  }
  return Math.max(0, Math.min(cap, Math.floor(want)));
}
