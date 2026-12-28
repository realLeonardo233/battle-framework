import { fx, type ContentPack, type EnemyDef, type IntentPicker } from '../engine';

/**
 * HOW TO ADD AN ENEMY
 *  - `intents` is the move list. Each intent is a list of effects run with the enemy
 *    as the source: fx.attack() opens the player's defend decision; hostile effects
 *    (debuffs) aim at the player by default; buffs and block aim at the enemy.
 *  - POSTURE (optional): `posture` gives the enemy a stand-in for a hand of cards. Every hit
 *    drains it, guarding spends it to absorb damage, and at 0 the enemy is broken and loses its
 *    next intent; its Posture is then locked for your next turn and its following move is
 *    `posture.recovery` (a weaker attack; a berserker could name a stronger one). An intent with `cost` needs that much Posture and drops to its `fallback` rung
 *    when the enemy cannot pay, so a chain of fallbacks is the enemy's "ladder". Guard styles:
 *    'never' | 'greedy' | 'thrifty' | a function (see PostureDef).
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
    // The tutorial enemy: its hits can be absorbed by armor plus one or two cards, and with only
    // 3 Posture a few quick hits will break it, which teaches that mechanic in the first fight.
    id: 'goblin_scout', name: 'Goblin Scout', maxHp: 24,
    posture: { max: 3, absorb: 2, guard: 'thrifty', recovery: 'flail' },
    intents: [
      { id: 'stab', name: 'Stab', cost: 1, fallback: 'jeer', actions: [fx.attack(5)] },
      { id: 'jeer', name: 'Jeer', actions: [fx.status('weak', 1), fx.block(3)] },
      { id: 'flail', name: 'Flail', actions: [fx.attack(2)] },
      { id: 'smash', name: 'Smash', cost: 2, fallback: 'stab', actions: [fx.attack(8)] },
    ],
    pattern: { type: 'weighted', weights: { stab: 5, jeer: 2, smash: 2 }, maxRepeat: 2 },
  },
  {
    // Guards only against big hits, so chip damage flinches it but does not drain it fast.
    id: 'goblin_raider', name: 'Goblin Raider', maxHp: 22,
    posture: { max: 3, absorb: 3, guard: 'greedy', minHit: 6, recovery: 'scramble' },
    intents: [
      { id: 'stab', name: 'Stab', cost: 1, fallback: 'scramble', actions: [fx.attack(8)] },
      { id: 'scramble', name: 'Scramble', actions: [fx.attack(3)] },
      { id: 'jeer', name: 'Jeer', actions: [fx.status('weak', 1), fx.block(3)] },
      { id: 'smash', name: 'Smash', cost: 3, fallback: 'stab', actions: [fx.attack(13)] },
    ],
    pattern: { type: 'weighted', weights: { stab: 5, jeer: 2, smash: 3 }, maxRepeat: 2 },
  },
  {
    // Panics: spends Posture freely, but each point only absorbs 1 damage.
    id: 'bone_archer', name: 'Bone Archer', maxHp: 18,
    posture: { max: 3, absorb: 1, guard: 'greedy', recovery: 'plink' },
    intents: [
      { id: 'volley', name: 'Volley', cost: 2, fallback: 'plink', actions: [fx.attack(4, { hits: 2 })] },
      { id: 'dart', name: 'Poison Dart', cost: 1, fallback: 'plink', actions: [fx.attack(5), fx.status('poison', 2)] },
      { id: 'plink', name: 'Plink', actions: [fx.attack(2)] },
    ],
    pattern: { type: 'cycle', order: ['volley', 'dart'] },
  },
  {
    // Never guards, so it takes everything, but it has a deep Posture pool: only a long chain of
    // hits (many small ones are as good as big ones) will rattle it.
    id: 'cave_brute', name: 'Cave Brute', maxHp: 40,
    posture: { max: 6, absorb: 3, guard: 'never', recovery: 'shove' },
    intents: [
      { id: 'roar', name: 'Roar', actions: [fx.status('might', 2)] },
      { id: 'club', name: 'Crushing Club', cost: 3, fallback: 'shove', actions: [fx.attack(14, { maxCardDefenders: 1 })] },
      { id: 'shove', name: 'Shove', actions: [fx.attack(6)] },
      { id: 'guard', name: 'Brace', actions: [fx.block(8)] },
    ],
    pattern: { type: 'cycle', order: ['roar', 'club', 'club', 'guard'] },
  },
  {
    // Efficient guard that always keeps what its next big move needs. Bulwark lets it recover Posture.
    id: 'warden', name: 'The Warden', maxHp: 48,
    posture: { max: 6, absorb: 1, guard: 'thrifty', recovery: 'jab' },
    intents: [
      { id: 'slam', name: 'Slam', cost: 4, fallback: 'flurry', actions: [fx.attack(13)] },
      { id: 'flurry', name: 'Flurry', cost: 2, fallback: 'jab', actions: [fx.attack(4, { hits: 3 })] },
      { id: 'jab', name: 'Jab', actions: [fx.attack(4)] },
      { id: 'bulwark', name: 'Bulwark', actions: [fx.block(12), fx.status('might', 1), fx.gainPosture(3)] },
      { id: 'rage', name: 'Rage', cost: 3, fallback: 'flurry', actions: [fx.status('might', 2), fx.attack(8)] },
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
