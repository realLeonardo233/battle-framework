import { fx, type EquipmentDef } from '../engine';

/**
 * HOW TO ADD EQUIPMENT
 *  - `slots` says what it occupies (two-handers list two slots).
 *  - `defense` + `wear` make it a defender; `abilities` make it an activated weapon;
 *    `triggers` make it react to events (see spiked_bracers / plate_cuirass).
 */
export const equipment: EquipmentDef[] = [
  // Weapons
  {
    id: 'short_sword', name: 'Short Sword', rarity: 'starter', slots: ['weapon'],
    abilities: [{ name: 'Slash', cost: 0, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(3)] }],
  },
  {
    id: 'war_axe', name: 'War Axe', rarity: 'uncommon', slots: ['weapon'],
    abilities: [{ name: 'Cleave', cost: 1, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(5)] }],
  },
  {
    id: 'great_hammer', name: 'Great Hammer', rarity: 'rare', slots: ['weapon', 'offhand'], // two-handed
    abilities: [{ name: 'Crush', cost: 2, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(9), fx.status('vulnerable', 1)] }],
  },

  // Head
  { id: 'leather_cap', name: 'Leather Cap', rarity: 'starter', slots: ['head'], defense: 1 },
  { id: 'iron_helm', name: 'Iron Helm', rarity: 'uncommon', slots: ['head'], defense: 2 },

  // Chest
  { id: 'chain_vest', name: 'Chain Vest', rarity: 'starter', slots: ['chest'], defense: 2 },
  {
    id: 'plate_cuirass', name: 'Plate Cuirass', rarity: 'rare', slots: ['chest'], defense: 3,
    triggers: [{
      on: 'turnStart', match: { side: 'player' },
      effects: [fx.block(2, 'self')],
      text: 'At the start of your turn, gain 2 block.',
    }],
  },

  // Arms
  { id: 'padded_gloves', name: 'Padded Gloves', rarity: 'common', slots: ['arms'], defense: 1 },
  {
    id: 'spiked_bracers', name: 'Spiked Bracers', rarity: 'uncommon', slots: ['arms'], defense: 1,
    triggers: [{
      on: 'damage', match: { to: '$owner', kind: 'attack' },
      effects: [fx.damage(2, { to: 'eventFrom', kind: 'effect' })],
      text: 'Retaliate: when an enemy attacks you, deal 2 damage to it.',
    }],
  },

  // Legs
  { id: 'shin_guards', name: 'Shin Guards', rarity: 'starter', slots: ['legs'], defense: 1 },
  { id: 'greaves', name: 'Greaves', rarity: 'uncommon', slots: ['legs'], defense: 2 },

  // Offhand
  { id: 'round_shield', name: 'Round Shield', rarity: 'uncommon', slots: ['offhand'], defense: 3 },
  { id: 'iron_buckler', name: 'Iron Buckler', rarity: 'common', slots: ['offhand'], defense: 2, wear: 'none' },
];
