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
    id: 'heal',
    label: (o) => `Heal ${o.amount} HP`,
    candidates: (entry) => [{ kind: 'heal', amount: entry.amount ?? 10 }],
    apply: (l, o) => ({ ...l, hp: Math.min(l.maxHp, l.hp + o.amount) }),
  },
  {
    id: 'maxHp',
    label: (o) => `+${o.amount} max HP`,
    candidates: (entry) => [{ kind: 'maxHp', amount: entry.amount ?? 5 }],
    apply: (l, o) => ({ ...l, maxHp: l.maxHp + o.amount, hp: l.hp + o.amount }),
  },
];

/** Roll the options for a reward table. Deterministic for a given battle state. */
export function generateRewards(c: Ctx, table: RewardTableDef): RewardOption[] {
  const s = c.state;
  const out: RewardOption[] = [];
  const weights = table.entries.map((e) => e.weight);
  for (let attempt = 0; attempt < 60 && out.length < table.picks; attempt++) {
    const entry = table.entries[weightedIndex(s, weights)] as RewardEntry;
    const kind = c.reg.rewardKinds.get(entry.kind);
    if (!kind) continue;
    const taken = new Set(out.map((o) => JSON.stringify(o)));
    const cands = kind.candidates(entry, c.reg, s.rules).filter((o) => !taken.has(JSON.stringify(o)));
    if (cands.length) out.push(randomPick(s, cands));
  }
  return out;
}

export function rewardLabel(reg: Registry, opt: RewardOption): string {
  return reg.rewardKinds.get(opt.kind)?.label(opt, reg) ?? opt.kind;
}

/** Extra lines describing a reward option (card text, gear stats and what it replaces). Empty if the kind has none. */
export function rewardDetail(reg: Registry, opt: RewardOption, equipment: EquipmentLoadout[] = []): string[] {
  return reg.rewardKinds.get(opt.kind)?.describe?.(opt, reg, equipment) ?? [];
}

/** Fold a finished battle back into the run's loadout (HP, equipment wear, chosen reward). */
export function applyOutcome(reg: Registry, loadout: Loadout, outcome: BattleOutcome): Loadout {
  let next: Loadout = { ...loadout, hp: outcome.hp, equipment: outcome.equipment.map((e) => ({ ...e })) };
  if (outcome.result === 'victory' && outcome.reward) {
    const kind = reg.rewardKinds.get(outcome.reward.kind);
    if (kind) next = kind.apply(next, outcome.reward, reg);
  }
  return next;
}
