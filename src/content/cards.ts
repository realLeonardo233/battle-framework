import { cond, fx, type CardDef } from '../engine';
import { pitchVariants } from './helpers';

/**
 * HOW TO ADD A CARD
 *  - One-off:   push a CardDef into this array.
 *  - Three pitch strengths: use pitchVariants() as below (ids end in _1, _2, _3).
 * Rules text is generated from `effects`; keywords add behaviour (goAgain, exhaust).
 */
export const cards: CardDef[] = [
  // ---- Starter / basic ---------------------------------------------------
  ...pitchVariants({
    id: 'strike', name: 'Strike', type: 'attack', cost: 1, rarity: 'starter', targeting: 'enemy',
    values: [8, 7, 6], defense: 2,
    effects: (n) => [fx.damage(n)],
  }),
  ...pitchVariants({
    id: 'jab', name: 'Quick Jab', type: 'attack', cost: 0, rarity: 'starter', targeting: 'enemy',
    keywords: ['goAgain'], values: [4, 3, 2], defense: 2,
    effects: (n) => [fx.damage(n)],
  }),
  // Pure defenders: cannot be played, only pitched (for resources) or used to defend.
  // Lower pitch = better defender but less resource when pitched.
  ...pitchVariants({
    id: 'guard', name: 'Guard', type: 'action', cost: 0, rarity: 'starter',
    playable: cond.never(), text: 'Cannot be played. Pitch it or defend with it.',
    values: [0, 0, 0], defense: [5, 4, 3],
    effects: () => [],
  }),

  // ---- Common ------------------------------------------------------------
  ...pitchVariants({
    id: 'heavy', name: 'Heavy Swing', type: 'attack', cost: 2, rarity: 'common', targeting: 'enemy',
    values: [14, 13, 12], defense: 3,
    effects: (n) => [fx.damage(n)],
  }),
  ...pitchVariants({
    id: 'second_wind', name: 'Second Wind', type: 'action', cost: 1, rarity: 'common',
    keywords: ['goAgain'], values: [4, 3, 2], defense: 2,
    effects: (n) => [fx.draw(1), fx.heal(n)],
  }),
  ...pitchVariants({
    id: 'expose', name: 'Expose Weakness', type: 'action', cost: 0, rarity: 'common', targeting: 'enemy',
    keywords: ['goAgain'], values: [3, 2, 1], defense: 2,
    effects: (n) => [fx.status('vulnerable', n)],
  }),
  ...pitchVariants({
    id: 'sweep', name: 'Sweeping Blow', type: 'attack', cost: 2, rarity: 'common',
    values: [8, 7, 6], defense: 2,
    effects: (n) => [fx.damage(n, { to: 'allEnemies' })],
  }),
  {
    // Demonstrates a card that asks the player a question (discard -> choose).
    id: 'sift_3', name: 'Sift', type: 'action', cost: 0, pitch: 3, rarity: 'common',
    keywords: ['goAgain'], defense: 2,
    effects: [fx.discard(1), fx.draw(2)],
  },

  // ---- Uncommon ----------------------------------------------------------
  ...pitchVariants({
    id: 'venom_strike', name: 'Venom Strike', type: 'attack', cost: 1, rarity: 'uncommon', targeting: 'enemy',
    values: [4, 3, 2], defense: 2,
    effects: (n) => [fx.damage(n), fx.status('poison', n)],
  }),
  ...pitchVariants({
    id: 'battle_cry', name: 'Battle Cry', type: 'action', cost: 1, rarity: 'uncommon',
    keywords: ['goAgain'], values: [2, 2, 1], defense: 2,
    effects: (n) => [fx.status('might', n)],
  }),
  ...pitchVariants({
    id: 'iron_skin', name: 'Iron Skin', type: 'action', cost: 0, rarity: 'uncommon',
    playable: cond.never(), text: 'Cannot be played. Pitch it or defend with it.',
    values: [0, 0, 0], defense: [7, 6, 5],
    effects: () => [],
  }),
  ...pitchVariants({
    // Demonstrates a conditional effect: bonus damage once you have played 2+ cards this turn.
    id: 'rampage', name: 'Rampage', type: 'attack', cost: 1, rarity: 'uncommon', targeting: 'enemy',
    values: [4, 3, 2], defense: 2,
    effects: (n) => [fx.damage(n), fx.when(cond.playedThisTurn(2), [fx.damage(n)])],
  }),

  // ---- Rare --------------------------------------------------------------
  ...pitchVariants({
    id: 'execute', name: 'Execute', type: 'attack', cost: 2, rarity: 'rare', targeting: 'enemy',
    values: [7, 6, 5], defense: 2,
    effects: (n) => [fx.damage(n), fx.when(cond.hpBelowPct('target', 0.5), [fx.damage(n)])],
  }),
  ...pitchVariants({
    id: 'thorn_aura', name: 'Thorn Aura', type: 'action', cost: 2, rarity: 'rare',
    keywords: ['exhaust'], values: [4, 3, 2], defense: 2,
    effects: (n) => [fx.status('thorns', n)],
  }),

  // ---- Reaction (only appears when the 'defend' reaction window is enabled) ---
  {
    id: 'parry_2', name: 'Parry', type: 'reaction', window: 'defend', cost: 1, pitch: 2,
    rarity: 'uncommon',
    effects: [fx.defenseBonus(5)],
  },
];
