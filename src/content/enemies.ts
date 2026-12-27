import { fx, type ContentPack, type EnemyDef, type IntentPicker } from '../engine';

/**
 * HOW TO ADD AN ENEMY
 *  - `intents` is the move list. Each intent is a list of effects run with the enemy
 *    as the source: fx.attack() opens the player's defend decision; hostile effects
 *    (debuffs) aim at the player by default; buffs and block aim at the enemy.
 *  - `pattern` picks the next intent at the end of each enemy turn, so the player
 *    always sees what is coming:  cycle | weighted | custom (a function, for bosses).
 */
export const enemies: EnemyDef[] = [
  {
    id: 'training_dummy', name: 'Training Dummy', maxHp: 40,
    intents: [{ id: 'idle', name: 'Stands there', actions: [] }],
    pattern: { type: 'cycle', order: ['idle'] },
  },
  {
    // The tutorial enemy: its hits can be absorbed by armor plus one or two cards.
    id: 'goblin_scout', name: 'Goblin Scout', maxHp: 24,
    intents: [
      { id: 'stab', name: 'Stab', actions: [fx.attack(5)] },
      { id: 'jeer', name: 'Jeer', actions: [fx.status('weak', 1), fx.block(3)] },
      { id: 'smash', name: 'Smash', actions: [fx.attack(8)] },
    ],
    pattern: { type: 'weighted', weights: { stab: 5, jeer: 2, smash: 2 }, maxRepeat: 2 },
  },
  {
    id: 'goblin_raider', name: 'Goblin Raider', maxHp: 22,
    intents: [
      { id: 'stab', name: 'Stab', actions: [fx.attack(8)] },
      { id: 'jeer', name: 'Jeer', actions: [fx.status('weak', 1), fx.block(3)] },
      { id: 'smash', name: 'Smash', actions: [fx.attack(13)] },
    ],
    pattern: { type: 'weighted', weights: { stab: 5, jeer: 2, smash: 3 }, maxRepeat: 2 },
  },
  {
    id: 'bone_archer', name: 'Bone Archer', maxHp: 18,
    intents: [
      { id: 'volley', name: 'Volley', actions: [fx.attack(4, { hits: 2 })] },
      { id: 'dart', name: 'Poison Dart', actions: [fx.attack(5), fx.status('poison', 2)] },
    ],
    pattern: { type: 'cycle', order: ['volley', 'dart'] },
  },
  {
    id: 'cave_brute', name: 'Cave Brute', maxHp: 40,
    intents: [
      { id: 'roar', name: 'Roar', actions: [fx.status('might', 2)] },
      { id: 'club', name: 'Crushing Club', actions: [fx.attack(14, { maxCardDefenders: 1 })] },
      { id: 'guard', name: 'Brace', actions: [fx.block(8)] },
    ],
    pattern: { type: 'cycle', order: ['roar', 'club', 'club', 'guard'] },
  },
  {
    id: 'warden', name: 'The Warden', maxHp: 48,
    intents: [
      { id: 'slam', name: 'Slam', actions: [fx.attack(13)] },
      { id: 'flurry', name: 'Flurry', actions: [fx.attack(4, { hits: 3 })] },
      { id: 'bulwark', name: 'Bulwark', actions: [fx.block(12), fx.status('might', 1)] },
      { id: 'rage', name: 'Rage', actions: [fx.status('might', 2), fx.attack(8)] },
    ],
    pattern: { type: 'custom', picker: 'warden' },
    opening: ['bulwark'],
  },
];

/** Custom pickers are plain functions: use them for phases, conditions, anything. */
const wardenPicker: IntentPicker = ({ enemy, random }) => {
  const enraged = enemy.hp / enemy.maxHp < 0.5;
  const last = enemy.intentHistory[enemy.intentHistory.length - 1];
  const pool = enraged ? ['rage', 'flurry', 'slam'] : ['slam', 'flurry', 'bulwark'];
  const options = pool.filter((id) => id !== last);
  return options[Math.floor(random() * options.length)] as string;
};

export const enemyPack: ContentPack = { enemies, intentPickers: { warden: wardenPicker } };
