import { fx, type EquipmentDef } from '../engine';

/**
 * HOW TO ADD EQUIPMENT
 *  - `slots` says which zones it fills, one entry per zone. There are two 'weapon' zones, so a
 *    one-hander lists ['weapon'] and a two-hander ['weapon', 'weapon'].
 *  - `subtype` (optional) limits how many of a kind can be worn: 'offhand' = at most one.
 *  - `defense` + `wear` make it a defender; `abilities` make it an activated weapon;
 *    `triggers` make it react to events (see spiked_bracers / plate_cuirass).
 */
export const equipment: EquipmentDef[] = [
  // Weapons
  {
    id: 'short_sword', name: 'Short Sword', rarity: 'starter', slots: ['weapon'],
    abilities: [{ name: 'Slash', cost: 1, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(3)], text: 'Deal 3 damage.' }],
  },
  {
    id: 'war_axe', name: 'War Axe', rarity: 'uncommon', slots: ['weapon'],
    abilities: [{ name: 'Cleave', cost: 2, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(5)] }],
  },
  {
    id: 'great_hammer', name: 'Great Hammer', rarity: 'rare', slots: ['weapon', 'weapon'], // two-handed: fills both weapon zones
    abilities: [{ name: 'Crush', cost: 3, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(9), fx.status('vulnerable', 1)] }],
  },
  {
    id: 'kodachi', name: 'kodachi', rarity: 'uncommon', slots: ['weapon'],
    abilities: [{ name: 'Stab', cost: 1, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(1), fx.gainAP(1)], text: 'Deal 1 damage. Go again.' }],
  },

  // Head
  { id: 'leather_cap', name: 'Leather Cap', rarity: 'starter', slots: ['head'], defense: 1 },
  { id: 'iron_helm', name: 'Iron Helm', rarity: 'uncommon', slots: ['head'], defense: 2 },

  // Chest
  { id: 'chain_vest', name: 'Chain Vest', rarity: 'starter', slots: ['chest'], defense: 2 },
  { id: 'plate_cuirass', name: 'Plate Cuirass', rarity: 'rare', slots: ['chest'], defense: 3, wear: 'none' },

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

  // Offhand gear sits in a weapon zone. `subtype: 'offhand'` allows only one at a time (rules.subtypeLimits).
  { id: 'round_shield', name: 'Round Shield', rarity: 'uncommon', slots: ['weapon'], subtype: 'offhand', defense: 4 },
  { id: 'iron_buckler', name: 'Iron Buckler', rarity: 'common', slots: ['weapon'], subtype: 'offhand', defense: 2, wear: 'none' },
];
