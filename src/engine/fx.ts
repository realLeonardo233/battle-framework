/* Typed builders for effect and condition specs. They just produce plain data;
 * use them so cards read like `[fx.damage(5), fx.status('vulnerable', 2)]`.
 * A custom op you registered yourself can use `fx.custom('myOp', { ... })`. */

import type { ConditionSpec, DamageKind, EffectSpec, TargetSel } from './types';

/** A number, or '$stacks' inside status triggers (replaced by the owner's stacks). */
export type Amount = number | '$stacks';

function compact<T extends Record<string, unknown>>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

export const fx = {
  /** Damage to `to` (default: the chosen target; for enemies: the player). */
  damage: (amount: Amount, o: { to?: TargetSel; kind?: DamageKind } = {}): EffectSpec =>
    compact({ op: 'damage', amount, to: o.to, kind: o.kind }),

  block: (amount: Amount, to?: TargetSel): EffectSpec => compact({ op: 'block', amount, to }),
  heal: (amount: Amount, to?: TargetSel): EffectSpec => compact({ op: 'heal', amount, to }),
  /** Lose HP directly (ignores block and damage modifiers). */
  loseHp: (amount: Amount, to?: TargetSel): EffectSpec => compact({ op: 'loseHp', amount, to }),

  /** Give an enemy Posture back (enemy intents: use on itself). */
  gainPosture: (amount: number, to?: TargetSel): EffectSpec => compact({ op: 'gainPosture', amount, to }),
  /** Knock Posture off an enemy; at 0 it breaks and loses its next intent. */
  drainPosture: (amount: number, to?: TargetSel): EffectSpec => compact({ op: 'drainPosture', amount, to }),

  draw: (count: number): EffectSpec => ({ op: 'draw', count }),
  /** Player chooses which card, unless `random`. */
  discard: (count = 1, o: { random?: boolean } = {}): EffectSpec => compact({ op: 'discard', count, random: o.random }),
  gainAP: (amount: number): EffectSpec => ({ op: 'gainAP', amount }),
  gainResource: (amount: number): EffectSpec => ({ op: 'gainResource', amount }),

  /** Apply status stacks. Debuffs default to the opponent, buffs to self. */
  status: (id: string, stacks = 1, to?: TargetSel): EffectSpec => compact({ op: 'status', id, stacks, to }),

  /** ENEMY ONLY: attack the player (opens a defend decision). */
  attack: (amount: number, o: { hits?: number; maxCardDefenders?: number } = {}): EffectSpec =>
    compact({ op: 'attack', amount, hits: o.hits, maxCardDefenders: o.maxCardDefenders }),

  /** Reaction effect: add defense to the attack currently being defended. */
  defenseBonus: (amount: number): EffectSpec => ({ op: 'defenseBonus', amount }),

  /** Conditional effects. */
  when: (cond: ConditionSpec, then: EffectSpec[], otherwise: EffectSpec[] = []): EffectSpec => ({
    op: 'if',
    cond,
    then,
    else: otherwise,
  }),

  custom: (op: string, params: Record<string, unknown> = {}): EffectSpec => ({ op, ...params }),
};

export type WhoSel = 'self' | 'target' | 'player';

export const cond = {
  /** `who`'s HP is below pct (0..1) of max. */
  hpBelowPct: (who: WhoSel, pct: number): ConditionSpec => ({ type: 'hpBelowPct', who, pct }),
  hasStatus: (who: WhoSel, status: string, min = 1): ConditionSpec => ({ type: 'hasStatus', who, status, min }),
  /** At least n cards (or attacks) played this turn, INCLUDING the one resolving. */
  playedThisTurn: (n: number, of: 'cards' | 'attacks' = 'cards'): ConditionSpec => ({ type: 'playedThisTurn', n, of }),
  handEmpty: (): ConditionSpec => ({ type: 'handEmpty' }),
  /** Never true. As a card's `playable`: the card can only be pitched or used to defend. */
  never: (): ConditionSpec => ({ type: 'never' }),
};
