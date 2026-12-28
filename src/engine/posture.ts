import type { EnemyDef, EnemyState, IntentDef, PostureDef, Registry } from './types';

/* Pure Posture rules: no state is changed here. The stateful parts (spending, breaking,
 * refilling) are in ops.ts and battle.ts so that every change emits an event. */

export const DEFAULT_FLINCH = 1;
export const flinchOf = (pd: PostureDef): number => pd.flinch ?? DEFAULT_FLINCH;

export const intentCost = (it: IntentDef | undefined): number => it?.cost ?? 0;

/**
 * The intent the enemy will really do: its planned one, or the first rung down its `fallback`
 * chain that it can pay for. Enemies without Posture always do the planned intent.
 */
export function effectiveIntentId(def: EnemyDef | undefined, e: EnemyState): string | null {
  if (!e.intent) return null;
  if (!def || !e.posture) return e.intent;
  const seen = new Set<string>();
  const have = e.posture.value;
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
  const have = e.posture.value;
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

/** How many Posture points the enemy spends guarding one hit (0 = it just takes it). */
export function guardPoints(pd: PostureDef, p: { posture: number; hp: number; keep: number; damage: number }): number {
  if (p.damage <= 0 || p.posture <= 0) return 0;
  const absorb = pd.absorb;
  const keep = p.keep;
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
