import type { RewardTableDef } from '../engine';

/** Weighted reward tables. Each entry names a reward kind (card, equipment, heal, maxHp, ...). */
export const rewardTables: RewardTableDef[] = [
  {
    id: 'default',
    picks: 3,
    entries: [
      { weight: 6, kind: 'card', rarity: ['common'] },
      { weight: 3, kind: 'card', rarity: ['uncommon'] },
      { weight: 1, kind: 'card', rarity: ['rare'] },
      { weight: 2, kind: 'equipment', rarity: ['common', 'uncommon'] },
      { weight: 1, kind: 'heal', amount: 8 },
    ],
  },
  {
    id: 'elite',
    picks: 3,
    entries: [
      { weight: 3, kind: 'card', rarity: ['uncommon'] },
      { weight: 3, kind: 'card', rarity: ['rare'] },
      { weight: 3, kind: 'equipment', rarity: ['uncommon', 'rare'] },
      { weight: 1, kind: 'maxHp', amount: 5 },
    ],
  },
  {
    id: 'boss',
    picks: 3,
    allowSkip: false,
    entries: [
      { weight: 3, kind: 'card', rarity: ['rare'] },
      { weight: 3, kind: 'equipment', rarity: ['rare'] },
      { weight: 1, kind: 'maxHp', amount: 10 },
    ],
  },
];
