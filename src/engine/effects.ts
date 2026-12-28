/* =============================================================================
 * Built-in effect ops, conditions and keywords.
 *
 * To add a new op, write an EffectHandler and pass it in a ContentPack:
 *     { effects: { myOp: { run(ec, p) { ... } } } }
 * Cards/enemies/statuses then use `{ op: 'myOp', ... }` (or fx.custom).
 * ============================================================================= */

import { declareAttack } from './combat';
import {
  addStatus,
  cardDef,
  changePosture,
  dealDamage,
  drawCards,
  evalCondition,
  gainAP,
  gainBlock,
  gainResources,
  heal,
  moveCard,
  pushEffects,
  targetsFor,
} from './ops';
import { randomPick } from './rng';
import {
  PLAYER,
  type ConditionHandler,
  type EffectCtx,
  type EffectHandler,
  type EntityBase,
  type KeywordDef,
  type Validator,
} from './types';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function whoText(to?: string): string {
  switch (to) {
    case 'allEnemies': return ' to ALL enemies';
    case 'randomEnemy': return ' to a random enemy';
    case 'player': return ' to you';
    case 'eventFrom': return ' to the attacker';
    default: return '';
  }
}

function needNumber(p: Record<string, unknown>, key: string, v: Validator, min = 0): void {
  const x = p[key];
  if (x === '$stacks') return; // bound to the owner's status stacks when a trigger fires
  if (typeof x !== 'number' || !Number.isFinite(x) || x < min) v.error(`'${key}' must be a number >= ${min} (got ${JSON.stringify(x)})`);
}

function resolveWho(ec: EffectCtx, who: string): string | undefined {
  if (who === 'self') return ec.source;
  if (who === 'player') return PLAYER;
  if (who === 'target') return ec.target;
  return undefined;
}

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

export const builtinEffects: Record<string, EffectHandler> = {
  damage: {
    hostile: true,
    describe: (p, d) => `Deal ${d.dmg(p.amount)} damage${whoText(p.to)}.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      for (const t of targetsFor(ec, p)) {
        dealDamage(ec, { from: ec.source, to: t, amount: p.amount, kind: p.kind ?? 'attack' });
      }
    },
  },

  block: {
    describe: (p) => `Gain ${p.amount} block.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      for (const t of targetsFor(ec, p)) gainBlock(ec, t, p.amount);
    },
  },

  heal: {
    describe: (p) => `Heal ${p.amount}.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      for (const t of targetsFor(ec, p)) heal(ec, t, p.amount);
    },
  },

  loseHp: {
    describe: (p) => `Lose ${p.amount} HP.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      for (const t of targetsFor(ec, p)) {
        dealDamage(ec, { from: ec.source, to: t, amount: p.amount, kind: 'effect', skipDealt: true, skipTaken: true, ignoreBlock: true });
      }
    },
  },

  /** Give an enemy Posture back (default: the one using it). */
  gainPosture: {
    describe: (p) => `Regain ${p.amount} Posture.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      for (const t of targetsFor(ec, p)) {
        const e = ec.state.enemies.find((x) => x.id === t);
        if (e && !e.dead) changePosture(ec, e, p.amount, 'regain');
      }
    },
  },

  /** Knock an enemy's Posture down. Reaching 0 breaks it. */
  drainPosture: {
    hostile: true,
    describe: (p, _d) => `Enemy loses ${p.amount} Posture${whoText(p.to)}.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      for (const t of targetsFor(ec, p)) {
        const e = ec.state.enemies.find((x) => x.id === t);
        if (e && !e.dead) changePosture(ec, e, -p.amount, 'drain');
      }
    },
  },

  draw: {
    describe: (p) => `Draw ${plural(p.count, 'card')}.`,
    validate: (p, v) => needNumber(p, 'count', v),
    run(ec, p) {
      drawCards(ec, p.count);
    },
  },

  discard: {
    describe: (p) => (p.random ? `Discard ${plural(p.count ?? 1, 'random card')}.` : `Discard ${plural(p.count ?? 1, 'card')}.`),
    needsChoice(ec, p) {
      if (p.random || ec.state.player.hand.length === 0) return null;
      return {
        prompt: 'Choose a card to discard',
        options: ec.state.player.hand.map((ci) => ({ id: ci.id, label: cardDef(ec.reg, ci.defId).name })),
      };
    },
    run(ec, p, choice) {
      const hand = ec.state.player.hand;
      if (hand.length === 0) return;
      const id = p.random ? randomPick(ec.state, hand).id : choice;
      if (id && hand.some((ci) => ci.id === id)) moveCard(ec, id, 'graveyard', 'discard');
      const left = (p.count ?? 1) - 1;
      if (left > 0) {
        pushEffects(ec, [{ ...p, count: left }], { source: ec.source, target: ec.target, origin: ec.origin, trigger: ec.trigger });
      }
    },
  },

  gainAP: {
    describe: (p) => `Gain ${p.amount} action point${p.amount === 1 ? '' : 's'}.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      gainAP(ec, p.amount);
    },
  },

  gainResource: {
    describe: (p) => `Gain ${p.amount} resource${p.amount === 1 ? '' : 's'}.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      gainResources(ec, p.amount);
    },
  },

  status: {
    hostile: (p, reg) => !!reg.statuses.get(p.id)?.debuff,
    describe: (p, d) => {
      const name = d.reg.statuses.get(p.id)?.name ?? p.id;
      const debuff = !!d.reg.statuses.get(p.id)?.debuff;
      return `${debuff ? 'Apply' : 'Gain'} ${p.stacks ?? 1} ${name}${whoText(p.to)}.`;
    },
    validate: (p, v) => {
      if (!v.reg.statuses.has(p.id)) v.error(`unknown status '${p.id}'`);
      if (typeof (p.stacks ?? 1) !== 'number') v.error(`'stacks' must be a number`);
    },
    run(ec, p) {
      for (const t of targetsFor(ec, p)) addStatus(ec, t, p.id, p.stacks ?? 1);
    },
  },

  /** Enemy attack on the player. Goes through the defend step. */
  attack: {
    hostile: true,
    describe: (p, d) => {
      const hits = p.hits ?? 1;
      return `Attack for ${d.dmg(p.amount)}${hits > 1 ? ` x${hits}` : ''}${p.maxCardDefenders !== undefined ? ` (max ${p.maxCardDefenders} card defenders)` : ''}.`;
    },
    validate: (p, v) => {
      needNumber(p, 'amount', v);
      if (v.mode.source === 'player') v.error(`'attack' is for enemies; player cards use 'damage'`);
      if (p.hits !== undefined) needNumber(p, 'hits', v, 1);
      if (p.maxCardDefenders !== undefined) needNumber(p, 'maxCardDefenders', v, 0);
    },
    run(ec, p) {
      const hits = p.hits ?? 1;
      if (hits > 1) {
        const one = { ...p, hits: 1 };
        pushEffects(ec, Array.from({ length: hits }, () => one), { source: ec.source, target: ec.target, origin: ec.origin, trigger: ec.trigger });
        return;
      }
      declareAttack(ec, ec.source, p.amount, p.maxCardDefenders ?? null);
    },
  },

  /** Reaction: adds defense to the attack currently being defended. */
  defenseBonus: {
    describe: (p) => `+${p.amount} defense against the current attack.`,
    validate: (p, v) => needNumber(p, 'amount', v),
    run(ec, p) {
      if (ec.state.combat) ec.state.combat.bonusDefense += p.amount;
    },
  },

  if: {
    describe: (p, d) => {
      const text = (list: { op: string }[] | undefined) =>
        (list ?? []).map((e) => d.reg.effects.get(e.op)?.describe?.(e, d) ?? e.op).join(' ');
      const c = d.reg.conditions.get(p.cond?.type)?.describe?.(p.cond) ?? p.cond?.type;
      return `If ${c}: ${text(p.then)}${p.else?.length ? ` Otherwise: ${text(p.else)}` : ''}`;
    },
    validate: (p, v) => {
      v.condition(p.cond);
      if (!Array.isArray(p.then)) v.error(`'then' must be an array of effects`);
      v.effects(p.then);
      v.effects(p.else);
    },
    run(ec, p) {
      const ok = evalCondition(ec, p.cond, { source: ec.source, target: ec.target, trigger: ec.trigger });
      const list = ok ? p.then : p.else;
      if (list?.length) pushEffects(ec, list, { source: ec.source, target: ec.target, origin: ec.origin, trigger: ec.trigger });
    },
  },
};

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

const WHO = ['self', 'target', 'player'];
const checkWho = (p: Record<string, unknown>, v: Validator) => {
  if (!WHO.includes(p.who as string)) v.error(`'who' must be one of ${WHO.join(', ')}`);
};

export const builtinConditions: Record<string, ConditionHandler> = {
  /** Always false. Put it in a card's `playable` for a card that can only be pitched or used to defend. */
  never: {
    describe: () => 'never',
    test: () => false,
  },

  hpBelowPct: {
    describe: (p) => `${p.who === 'player' ? 'your' : p.who === 'self' ? 'its' : "the target's"} HP is below ${Math.round(p.pct * 100)}%`,
    validate: (p, v) => {
      checkWho(p, v);
      needNumber(p, 'pct', v);
    },
    test(ec, p) {
      const id = resolveWho(ec, p.who);
      if (!id) return false;
      const e: EntityBase = id === PLAYER ? ec.state.player : (ec.state.enemies.find((x) => x.id === id) as EntityBase);
      return !!e && e.hp / e.maxHp < p.pct;
    },
  },

  hasStatus: {
    describe: (p) => `${p.who} has ${p.status}`,
    validate: (p, v) => {
      checkWho(p, v);
      if (!v.reg.statuses.has(p.status)) v.error(`unknown status '${p.status}'`);
    },
    test(ec, p) {
      const id = resolveWho(ec, p.who);
      if (!id) return false;
      const e: EntityBase = id === PLAYER ? ec.state.player : (ec.state.enemies.find((x) => x.id === id) as EntityBase);
      return !!e && (e.statuses[p.status] ?? 0) >= (p.min ?? 1);
    },
  },

  playedThisTurn: {
    describe: (p) => `you have played ${p.n}+ ${p.of ?? 'cards'} this turn`,
    validate: (p, v) => {
      needNumber(p, 'n', v);
      if (p.of !== undefined && p.of !== 'cards' && p.of !== 'attacks') v.error(`'of' must be 'cards' or 'attacks'`);
    },
    test(ec, p) {
      const t = ec.state.player.turn;
      return (p.of === 'attacks' ? t.attacksPlayed : t.cardsPlayed) >= p.n;
    },
  },

  handEmpty: {
    describe: () => 'your hand is empty',
    test: (ec) => ec.state.player.hand.length === 0,
  },
};

// ---------------------------------------------------------------------------
// Keywords
// ---------------------------------------------------------------------------

export const builtinKeywords: KeywordDef[] = [
  {
    id: 'goAgain',
    label: 'Go again',
    text: 'Go again (gain 1 action point after this resolves).',
    appendEffects: [{ op: 'gainAP', amount: 1 }],
  },
  {
    id: 'exhaust',
    label: 'Exhaust',
    text: 'Exhaust (banished after it resolves; gone for this battle).',
    afterPlay: 'banished',
  },
];
