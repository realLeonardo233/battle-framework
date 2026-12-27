import type { RewardStageDef, RewardTableDef } from '../engine';

/**
 * Reward tables are a list of screens ("stages"). Each pick is applied before the next screen
 * is rolled, so later screens see earlier picks (a new card is already retunable on screen 2).
 *
 *   screen 1: pick a card / gear / max HP (can skip)
 *   screen 2: heal OR retune a card's pitch by one step (`fixed`: both are always offered)
 *
 * Heal is a % of max HP here. Use `percentOfLost` for "% of the HP you are missing" instead,
 * or `amount` for a flat number. Healing is never offered at full HP.
 */
const healOrRetune = (healPercent: number): RewardStageDef => ({
  fixed: true,
  allowSkip: false,
  entries: [
    { weight: 1, kind: 'heal', percentOfMax: healPercent },
    { weight: 1, kind: 'retune' },
  ],
});

export const rewardTables: RewardTableDef[] = [
  {
    id: 'default',
    stages: [
      {
        picks: 3,
        entries: [
          { weight: 6, kind: 'card', rarity: ['common'] },
          { weight: 3, kind: 'card', rarity: ['uncommon'] },
          { weight: 1, kind: 'card', rarity: ['rare'] },
          { weight: 2, kind: 'equipment', rarity: ['common', 'uncommon'] },
        ],
      },
      healOrRetune(0.25),
    ],
  },
  {
    id: 'elite',
    stages: [
      {
        picks: 3,
        entries: [
          { weight: 3, kind: 'card', rarity: ['uncommon'] },
          { weight: 3, kind: 'card', rarity: ['rare'] },
          { weight: 3, kind: 'equipment', rarity: ['uncommon', 'rare'] },
          { weight: 1, kind: 'maxHp', amount: 5 },
        ],
      },
      healOrRetune(0.3),
    ],
  },
  {
    id: 'boss',
    stages: [
      {
        picks: 3,
        allowSkip: false,
        entries: [
          { weight: 3, kind: 'card', rarity: ['rare'] },
          { weight: 3, kind: 'equipment', rarity: ['rare'] },
          { weight: 1, kind: 'maxHp', amount: 10 },
        ],
      },
      healOrRetune(0.4),
    ],
  },
];
