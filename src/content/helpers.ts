import type { CardDef, CardType, ConditionSpec, EffectSpec, Rarity } from '../engine';

export interface VariantSpec {
  /** Base id; variants become `${id}_1`, `${id}_2`, `${id}_3` (suffix = pitch value). */
  id: string;
  name: string;
  type: CardType;
  cost: number;
  rarity?: Rarity;
  targeting?: 'none' | 'enemy';
  keywords?: string[];
  tags?: string[];
  ap?: number;
  /** Per-variant numbers for pitch 1, 2, 3. Stronger cards pitch for less. */
  values: [number, number, number];
  /** Defense value (same for all variants, or per variant). */
  defense?: number | [number, number, number];
  /** Extra play condition. `cond.never()` makes a pitch-or-defend-only card. */
  playable?: ConditionSpec;
  /** Overrides the generated rules text. */
  text?: string;
  /** Build the effects from the variant's number. */
  effects: (n: number) => EffectSpec[];
}

/** One card design in three pitch strengths: the classic pitch-economy trade-off. */
export function pitchVariants(s: VariantSpec): CardDef[] {
  return ([1, 2, 3] as const).map((pitch): CardDef => {
    const n = s.values[pitch - 1] as number;
    const defense = Array.isArray(s.defense) ? s.defense[pitch - 1] : s.defense;
    return {
      id: `${s.id}_${pitch}`,
      family: s.id,
      name: s.name,
      type: s.type,
      rarity: s.rarity,
      cost: s.cost,
      pitch,
      defense,
      ap: s.ap,
      targeting: s.targeting,
      keywords: s.keywords,
      tags: s.tags,
      effects: s.effects(n),
      playable: s.playable,
      text: s.text,
    };
  });
}
