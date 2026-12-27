/* =============================================================================
 * Rewards: what you pick from after a victory.
 *
 * A RewardTableDef lists weighted entries. Each entry names a reward *kind*
 * (card, equipment, heal, maxHp, ...). A kind knows how to list its candidate
 * options, label them, and apply one to a Loadout. Add your own kind in a
 * ContentPack: `rewardKinds: [{ id: 'relic', ... }]`.
 * ============================================================================= */

import { cardLine, equipmentLine } from './describe';
import { randomPick, weightedIndex } from './rng';
import type {
  BattleOutcome,
  Ctx,
  EquipmentLoadout,
  Loadout,
  Registry,
  RewardEntry,
  RewardStageDef,
  RewardKindDef,
  RewardOption,
  RewardTableDef,
  Rarity,
} from './types';

const DEFAULT_RARITIES: Rarity[] = ['common', 'uncommon', 'rare'];

function passes(
  entry: RewardEntry,
  d: { id: string; rarity?: Rarity; tags?: string[] },
): boolean {
  if (entry.ids && !entry.ids.includes(d.id)) return false;
  const rarities = entry.rarity ?? (entry.ids ? undefined : DEFAULT_RARITIES);
  if (rarities && !rarities.includes(d.rarity ?? 'common')) return false;
  if (entry.tags && !entry.tags.every((t) => d.tags?.includes(t))) return false;
  if (entry.excludeTags && entry.excludeTags.some((t) => d.tags?.includes(t))) return false;
  return true;
}

/** Add a piece of equipment, replacing anything that shares a slot with it. */
export function equipOrReplace(loadout: Loadout, defId: string, reg: Registry): Loadout {
  const def = reg.equipment.get(defId);
  if (!def) throw new Error(`Unknown equipment ${defId}`);
  const keep = loadout.equipment.filter((e) => {
    const other = reg.equipment.get(e.defId);
    return !other || !other.slots.some((s) => def.slots.includes(s));
  });
  return { ...loadout, equipment: [...keep, { defId, defenseCounters: 0, destroyed: false }] };
}

export const builtinRewardKinds: RewardKindDef[] = [
  {
    id: 'card',
    label: (o, reg) => `Add card: ${reg.cards.get(o.defId)?.name ?? o.defId}`,
    describe: (o, reg) => {
      const d = reg.cards.get(o.defId);
      return d ? [cardLine(reg, d)] : [];
    },
    candidates: (entry, reg, rules) =>
      [...reg.cards.values()]
        .filter((d) => passes(entry, d))
        // Reaction cards only appear when their window is switched on.
        .filter((d) => d.type !== 'reaction' || (!!d.window && rules.reactionWindows.includes(d.window)))
        .map((d) => ({ kind: 'card', defId: d.id })),
    apply: (l, o) => ({ ...l, deck: [...l.deck, o.defId] }),
  },
  {
    id: 'equipment',
    label: (o, reg) => `Equip: ${reg.equipment.get(o.defId)?.name ?? o.defId}`,
    describe: (o, reg, worn) => {
      const d = reg.equipment.get(o.defId);
      if (!d) return [];
      const out = [equipmentLine(reg, d)];
      // Exactly what equipOrReplace will remove, so the player sees the cost of taking it.
      const replaced = worn.filter((e) => reg.equipment.get(e.defId)?.slots.some((sl) => d.slots.includes(sl)));
      if (replaced.length) {
        out.push(
          'Replaces (discarded for good): ' +
            replaced.map((e) => `${reg.equipment.get(e.defId)?.name}${e.destroyed ? ' (destroyed)' : ''}`).join(', '),
        );
      } else out.push('Fills an empty slot.');
      return out;
    },
    candidates: (entry, reg) =>
      [...reg.equipment.values()].filter((d) => passes(entry, d)).map((d) => ({ kind: 'equipment', defId: d.id })),
    apply: (l, o, reg) => equipOrReplace(l, o.defId, reg),
  },
  {
    // Fixed amount, or a percentage of max HP, or of the HP lost. Never offers more than you are missing.
    id: 'heal',
    label: (o) => `Heal ${o.amount} HP`,
    candidates: (entry, _reg, _rules, l) => {
      const missing = l.maxHp - l.hp;
      const raw =
        entry.percentOfMax !== undefined ? Math.ceil(l.maxHp * entry.percentOfMax)
        : entry.percentOfLost !== undefined ? Math.ceil(missing * entry.percentOfLost)
        : (entry.amount ?? 10);
      const amount = Math.min(raw, missing);
      return amount > 0 ? [{ kind: 'heal', amount }] : [];
    },
    apply: (l, o) => ({ ...l, hp: Math.min(l.maxHp, l.hp + o.amount) }),
  },
  {
    id: 'maxHp',
    label: (o) => `+${o.amount} max HP`,
    candidates: (entry) => [{ kind: 'maxHp', amount: entry.amount ?? 5 }],
    apply: (l, o) => ({ ...l, maxHp: l.maxHp + o.amount, hp: l.hp + o.amount }),
  },
  {
    // Shift one card in the deck to the neighbouring pitch strength of the same design
    // (CardDef.family). Lower pitch = stronger card but less resource when pitched.
    // Offered as one option; picking it opens a screen listing every concrete move.
    id: 'retune',
    label: (o, reg) => {
      if (o.from === undefined) return 'Retune a card (shift its pitch by one)';
      const a = reg.cards.get(o.from);
      const b = reg.cards.get(o.to);
      return `Retune ${a?.name ?? o.from}: pitch ${a?.pitch} -> ${b?.pitch}`;
    },
    describe: (o, reg) => {
      if (o.from === undefined) return ['Choose a card in your deck and move it one pitch step up or down.'];
      const a = reg.cards.get(o.from);
      const b = reg.cards.get(o.to);
      return a && b ? [`now:     ${cardLine(reg, a)}`, `becomes: ${cardLine(reg, b)}`] : [];
    },
    candidates: (_entry, reg, _rules, l) => (retuneMoves(reg, l.deck).length ? [{ kind: 'retune' }] : []),
    expand: (_opt, reg, l) => retuneMoves(reg, l.deck),
    apply: (l, o) => {
      if (o.from === undefined) return l; // the un-expanded option changes nothing
      const i = l.deck.indexOf(o.from);
      if (i < 0) return l;
      const deck = [...l.deck];
      deck[i] = o.to;
      return { ...l, deck };
    },
  },
];

/** Every (card -> neighbouring pitch of the same family) move available for the cards in `deck`. */
function retuneMoves(reg: Registry, deck: string[]): RewardOption[] {
  const out: { opt: RewardOption; name: string; from: number; to: number }[] = [];
  for (const id of new Set(deck)) {
    const d = reg.cards.get(id);
    if (!d?.family) continue;
    for (const other of reg.cards.values()) {
      if (other.family === d.family && Math.abs(other.pitch - d.pitch) === 1) {
        out.push({ opt: { kind: 'retune', from: d.id, to: other.id }, name: d.name, from: d.pitch, to: other.pitch });
      }
    }
  }
  out.sort((x, y) => x.name.localeCompare(y.name) || x.from - y.from || x.to - y.to);
  return out.map((x) => x.opt);
}

/** A table as a list of screens (the single-screen shorthand becomes one stage). */
export function tableStages(t: RewardTableDef): RewardStageDef[] {
  return t.stages ?? [{ picks: t.picks, entries: t.entries ?? [], allowSkip: t.allowSkip }];
}

/** The run as it stands in the middle of the reward screens: this battle's HP and deck plus the picks so far. */
export function loadoutNow(c: Ctx, chosen: RewardOption[]): Loadout {
  const p = c.state.player;
  const deck = [p.deck, p.hand, p.graveyard, p.pitch, p.arsenal, p.banished, p.inPlay].flatMap((z) => z.map((ci) => ci.defId));
  let l: Loadout = {
    name: p.id,
    maxHp: p.maxHp,
    hp: p.hp,
    handSize: p.handSize,
    deck,
    equipment: p.equipment.map((q) => ({ defId: q.defId, defenseCounters: q.defenseCounters, destroyed: q.destroyed })),
  };
  for (const o of chosen) l = c.reg.rewardKinds.get(o.kind)?.apply(l, o, c.reg) ?? l;
  return l;
}

/** Roll the options for one reward screen. Deterministic for a given battle state. */
export function generateStage(c: Ctx, stage: RewardStageDef, chosen: RewardOption[]): RewardOption[] {
  const s = c.state;
  const loadout = loadoutNow(c, chosen);
  const cands = (entry: RewardEntry) => c.reg.rewardKinds.get(entry.kind)?.candidates(entry, c.reg, s.rules, loadout) ?? [];
  const out: RewardOption[] = [];
  if (stage.fixed) {
    for (const entry of stage.entries) {
      const list = cands(entry);
      if (list.length) out.push(randomPick(s, list));
    }
    return out;
  }
  const weights = stage.entries.map((e) => e.weight);
  for (let attempt = 0; attempt < 60 && out.length < (stage.picks ?? 3); attempt++) {
    const entry = stage.entries[weightedIndex(s, weights)] as RewardEntry;
    const taken = new Set(out.map((o) => JSON.stringify(o)));
    const list = cands(entry).filter((o) => !taken.has(JSON.stringify(o)));
    if (list.length) out.push(randomPick(s, list));
  }
  return out;
}

/** The follow-up screen for an option (e.g. which card to retune), or [] if it has none. */
export function expandReward(c: Ctx, opt: RewardOption, chosen: RewardOption[]): RewardOption[] {
  return c.reg.rewardKinds.get(opt.kind)?.expand?.(opt, c.reg, loadoutNow(c, chosen)) ?? [];
}

export function rewardLabel(reg: Registry, opt: RewardOption): string {
  return reg.rewardKinds.get(opt.kind)?.label(opt, reg) ?? opt.kind;
}

/** Extra lines describing a reward option (card text, gear stats and what it replaces). Empty if the kind has none. */
export function rewardDetail(reg: Registry, opt: RewardOption, equipment: EquipmentLoadout[] = []): string[] {
  return reg.rewardKinds.get(opt.kind)?.describe?.(opt, reg, equipment) ?? [];
}

/** Fold a finished battle back into the run's loadout (HP, equipment wear, then every chosen reward in order). */
export function applyOutcome(reg: Registry, loadout: Loadout, outcome: BattleOutcome): Loadout {
  let next: Loadout = { ...loadout, hp: outcome.hp, equipment: outcome.equipment.map((e) => ({ ...e })) };
  if (outcome.result === 'victory') {
    for (const r of outcome.rewards) next = reg.rewardKinds.get(r.kind)?.apply(next, r, reg) ?? next;
  }
  return next;
}
