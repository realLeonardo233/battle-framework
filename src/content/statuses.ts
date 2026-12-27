import { fx, type StatusDef } from '../engine';

export const statuses: StatusDef[] = [
  {
    id: 'vulnerable',
    name: 'Vulnerable',
    debuff: true,
    decay: 'turn',
    decayAt: 'opponentTurn', // matters while being attacked, so it lasts until the attacker's turn ends
    text: 'Takes 50% more damage. Loses 1 stack at the end of the opponent\'s turn.',
    modify: { damageTaken: { mult: () => 1.5 } },
  },
  {
    id: 'weak',
    name: 'Weak',
    debuff: true,
    decay: 'turn',
    text: 'Deals 25% less damage. Loses 1 stack each turn.',
    modify: { damageDealt: { mult: () => 0.75 } },
  },
  {
    id: 'might',
    name: 'Might',
    text: 'Attacks deal +1 damage per stack.',
    modify: { damageDealt: { add: (stacks, info) => (info.kind === 'attack' ? stacks : 0) } },
  },
  {
    id: 'poison',
    name: 'Poison',
    debuff: true,
    decay: 'turn',
    text: 'At end of turn, lose 1 HP per stack (ignores block), then lose a stack.',
    triggers: [{ on: 'turnEnd', match: { entity: '$owner' }, effects: [fx.loseHp('$stacks', 'self')] }],
  },
  {
    id: 'thorns',
    name: 'Thorns',
    text: 'When attacked, deal damage equal to stacks back to the attacker.',
    triggers: [
      {
        on: 'damage',
        match: { to: '$owner', kind: 'attack' },
        effects: [fx.damage('$stacks', { to: 'eventFrom', kind: 'effect' })],
      },
    ],
  },
];
