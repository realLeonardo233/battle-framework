/* Shared test helpers: a tiny content pack with known numbers (so assertions are exact),
 * plus functions to set up and drive precise board states. */

import {
  cond,
  createEngine,
  fx,
  type Action,
  type BattleState,
  type CardDef,
  type ContentPack,
  type Engine,
  type EnemyDef,
  type EquipmentDef,
  type GameEvent,
  type Loadout,
  type Rules,
} from '../src/engine';
import { statuses } from '../src/content/statuses';

// ---------------------------------------------------------------------------
// Test content
// ---------------------------------------------------------------------------

const card = (id: string, o: Partial<CardDef> & { pitch: number }): CardDef => ({
  id,
  name: id,
  type: 'action',
  cost: 0,
  rarity: 'starter',
  effects: [],
  ...o,
});

export const testCards: CardDef[] = [
  card('hit3', { type: 'attack', pitch: 1, defense: 1, targeting: 'enemy', effects: [fx.damage(3)] }),
  card('hit5', { type: 'attack', cost: 1, pitch: 2, defense: 2, targeting: 'enemy', rarity: 'common', effects: [fx.damage(5)] }),
  card('hit9', { type: 'attack', cost: 2, pitch: 3, defense: 3, targeting: 'enemy', rarity: 'uncommon', effects: [fx.damage(9)] }),
  card('tax1', { pitch: 1, cost: 1, keywords: ['goAgain'] }),
  card('chain', { type: 'attack', pitch: 1, defense: 1, targeting: 'enemy', keywords: ['goAgain'], effects: [fx.damage(1)] }),
  card('wall', { pitch: 3, defense: 4, rarity: 'rare', effects: [fx.block(5)] }),
  card('blank1', { pitch: 1 }),
  card('blank2', { pitch: 2 }),
  card('blank3', { pitch: 3 }),
  card('guard2', { pitch: 1, defense: 2 }),
  card('guard3', { pitch: 1, defense: 3 }),
  card('aoe', { type: 'attack', pitch: 1, effects: [fx.damage(4, { to: 'allEnemies' })] }),
  card('vuln', { pitch: 1, targeting: 'enemy', effects: [fx.status('vulnerable', 2)] }),
  card('poisoner', { pitch: 1, targeting: 'enemy', effects: [fx.status('poison', 3)] }),
  card('mighty', { pitch: 1, effects: [fx.status('might', 2)] }),
  card('thornup', { pitch: 1, effects: [fx.status('thorns', 3)] }),
  card('burnout', { pitch: 1, keywords: ['exhaust'], effects: [fx.draw(1)] }),
  card('discard1', { pitch: 1, effects: [fx.discard(1), fx.draw(1)] }),
  card('discard2', { pitch: 1, effects: [fx.discard(2)] }),
  card('rdiscard', { pitch: 1, effects: [fx.discard(1, { random: true })] }),
  card('draw2', { pitch: 1, effects: [fx.draw(2)] }),
  card('exec', {
    type: 'attack', pitch: 1, targeting: 'enemy',
    effects: [fx.when(cond.hpBelowPct('target', 0.5), [fx.damage(10)], [fx.damage(1)])],
  }),
  // One design in three pitch strengths (a "family"), for the retune reward.
  card('sw1', { type: 'attack', pitch: 1, family: 'sw', targeting: 'enemy', effects: [fx.damage(7)] }),
  card('sw2', { type: 'attack', pitch: 2, family: 'sw', targeting: 'enemy', effects: [fx.damage(5)] }),
  card('sw3', { type: 'attack', pitch: 3, family: 'sw', targeting: 'enemy', effects: [fx.damage(3)] }),
  card('react', { type: 'reaction', window: 'defend', cost: 1, pitch: 1, effects: [fx.defenseBonus(4)] }),
  card('react0', { type: 'reaction', window: 'defend', cost: 0, pitch: 1, effects: [fx.defenseBonus(2)] }),
];

export const testEquipment: EquipmentDef[] = [
  { id: 'helm', name: 'helm', slots: ['head'], defense: 2 },
  { id: 'plate', name: 'plate', slots: ['chest'], defense: 1, wear: 'breakOnBlock' },
  { id: 'shield', name: 'shield', slots: ['weapon'], subtype: 'offhand', defense: 3, wear: 'none', rarity: 'common' },
  {
    id: 'sword', name: 'sword', slots: ['weapon'], rarity: 'common',
    abilities: [{ name: 'Slash', cost: 0, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(2)] }],
  },
  {
    id: 'hammer', name: 'hammer', slots: ['weapon', 'weapon'], rarity: 'rare',
    abilities: [{ name: 'Smash', cost: 0, ap: 1, targeting: 'enemy', effects: [fx.damage(7)] }],
  },
  {
    id: 'thorny', name: 'thorny', slots: ['arms'], defense: 0,
    triggers: [{ on: 'damage', match: { to: '$owner', kind: 'attack' }, effects: [fx.damage(2, { to: 'eventFrom', kind: 'effect' })] }],
  },
  {
    id: 'pulse', name: 'pulse', slots: ['legs'],
    triggers: [{ on: 'turnStart', match: { side: 'player' }, effects: [fx.block(3, 'self')] }],
  },
];

const enemy = (id: string, o: Partial<EnemyDef> & Pick<EnemyDef, 'intents' | 'pattern'>): EnemyDef => ({ id, name: id, maxHp: 30, ...o });

export const testEnemies: EnemyDef[] = [
  enemy('dummy', { intents: [{ id: 'idle', name: 'idle', actions: [] }], pattern: { type: 'cycle', order: ['idle'] } }),
  enemy('glass', { maxHp: 5, intents: [{ id: 'idle', name: 'idle', actions: [] }], pattern: { type: 'cycle', order: ['idle'] } }),
  enemy('hitter', { maxHp: 20, intents: [{ id: 'hit', name: 'hit', actions: [fx.attack(6)] }], pattern: { type: 'cycle', order: ['hit'] } }),
  enemy('multi', { intents: [{ id: 'hit', name: 'hit', actions: [fx.attack(3, { hits: 2 })] }], pattern: { type: 'cycle', order: ['hit'] } }),
  enemy('dominator', { intents: [{ id: 'hit', name: 'hit', actions: [fx.attack(8, { maxCardDefenders: 1 })] }], pattern: { type: 'cycle', order: ['hit'] } }),
  enemy('combo', {
    intents: [{ id: 'combo', name: 'combo', actions: [fx.attack(5), fx.status('weak', 1)] }],
    pattern: { type: 'cycle', order: ['combo'] },
  }),
  enemy('cycler', {
    intents: [
      { id: 'a', name: 'a', actions: [fx.attack(1)] },
      { id: 'b', name: 'b', actions: [fx.block(2)] },
      { id: 'c', name: 'c', actions: [fx.status('might', 1)] },
    ],
    pattern: { type: 'cycle', order: ['a', 'b'] },
    opening: ['c'],
  }),
  enemy('weighted', {
    intents: [
      { id: 'a', name: 'a', actions: [] },
      { id: 'b', name: 'b', actions: [] },
      { id: 'c', name: 'c', actions: [] },
      { id: 'never', name: 'never', actions: [] },
    ],
    pattern: { type: 'weighted', weights: { a: 1, b: 1, c: 1, never: 0 }, maxRepeat: 1 },
  }),
  enemy('custom', {
    intents: [{ id: 'a', name: 'a', actions: [] }, { id: 'b', name: 'b', actions: [fx.block(4)] }],
    pattern: { type: 'custom', picker: 'alwaysB' },
  }),
  enemy('badpicker', {
    intents: [{ id: 'a', name: 'a', actions: [] }],
    pattern: { type: 'custom', picker: 'liar' },
  }),
  enemy('blocker', {
    maxHp: 20,
    intents: [{ id: 'b', name: 'b', actions: [fx.block(7)] }],
    pattern: { type: 'cycle', order: ['b'] },
  }),
];

export const testPack: ContentPack = {
  cards: testCards,
  equipment: testEquipment,
  enemies: testEnemies,
  statuses,
  intentPickers: {
    alwaysB: () => 'b',
    liar: () => 'nope',
  },
  rewardTables: [
    {
      id: 'default',
      picks: 3,
      entries: [
        { weight: 1, kind: 'card', rarity: ['common', 'uncommon', 'rare'] },
        { weight: 1, kind: 'equipment', rarity: ['common', 'rare'] },
        { weight: 1, kind: 'heal', amount: 7 },
      ],
    },
    { id: 'rare_only', picks: 2, allowSkip: false, entries: [{ weight: 1, kind: 'card', rarity: ['rare'] }, { weight: 1, kind: 'heal', amount: 3 }] },
    // Screen 1: one card. Screen 2: heal 25% of max HP OR retune (both always offered).
    {
      id: 'two_stage',
      stages: [
        { picks: 1, entries: [{ weight: 1, kind: 'card', ids: ['sw2'] }] },
        { fixed: true, allowSkip: false, entries: [{ weight: 1, kind: 'heal', percentOfMax: 0.25 }, { weight: 1, kind: 'retune' }] },
      ],
    },
    { id: 'heal_max', stages: [{ fixed: true, entries: [{ weight: 1, kind: 'heal', percentOfMax: 0.25 }] }] },
    { id: 'heal_lost', stages: [{ fixed: true, entries: [{ weight: 1, kind: 'heal', percentOfLost: 0.5 }] }] },
    { id: 'cards_with_reactions', picks: 3, entries: [{ weight: 1, kind: 'card', ids: ['react', 'react0', 'hit5', 'hit9'] }] },
  ],
};

export function testEngine(...extra: ContentPack[]): Engine {
  return createEngine(testPack, ...extra);
}

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

export interface StartOpts {
  enemies?: string[];
  deck?: string[];
  equipment?: string[];
  hp?: number;
  maxHp?: number;
  handSize?: number;
  seed?: number;
  rules?: Partial<Rules>;
  table?: string;
  initiative?: 'player' | 'enemy' | 'choose';
}

export function mkLoadout(o: StartOpts = {}): Loadout {
  const deck = o.deck ?? Array.from({ length: 12 }, (_, i) => (['blank1', 'blank2', 'blank3'] as const)[i % 3]);
  return {
    name: 'tester',
    maxHp: o.maxHp ?? 40,
    hp: o.hp ?? o.maxHp ?? 40,
    handSize: o.handSize ?? 4,
    deck,
    equipment: (o.equipment ?? []).map((defId) => ({ defId, defenseCounters: 0, destroyed: false })),
  };
}

export function startBattle(engine: Engine, o: StartOpts = {}): { state: BattleState; events: GameEvent[] } {
  return engine.start({
    seed: o.seed ?? 1,
    loadout: mkLoadout(o),
    enemies: o.enemies ?? ['dummy'],
    rules: o.rules,
    rewardTable: o.table,
    initiative: o.initiative,
  });
}

export interface Rig {
  hand?: string[];
  deck?: string[];
  graveyard?: string[];
  arsenal?: string[];
  pitch?: string[];
  ap?: number;
  resources?: number;
  hp?: number;
  enemyHp?: number[];
}

/** Return a copy of `state` with zones replaced by fresh cards. Test-only. */
export function rig(state: BattleState, z: Rig): BattleState {
  const s = structuredClone(state);
  const mk = (ids: string[]) => ids.map((defId) => ({ id: `c${s.nextId++}`, defId }));
  const p = s.player;
  if (z.hand) p.hand = mk(z.hand);
  if (z.deck) p.deck = mk(z.deck);
  if (z.graveyard) p.graveyard = mk(z.graveyard);
  if (z.arsenal) p.arsenal = mk(z.arsenal);
  if (z.pitch) p.pitch = mk(z.pitch);
  if (z.ap !== undefined) p.ap = z.ap;
  if (z.resources !== undefined) p.resources = z.resources;
  if (z.hp !== undefined) p.hp = z.hp;
  z.enemyHp?.forEach((hp, i) => {
    const e = s.enemies[i];
    if (e) e.hp = hp;
  });
  return s;
}

// ---------------------------------------------------------------------------
// Driving helpers
// ---------------------------------------------------------------------------

export interface Stepper {
  state: BattleState;
  events: GameEvent[];
}

export function step(engine: Engine, state: BattleState, action: Action): Stepper {
  return engine.apply(state, action);
}

type Zone = 'hand' | 'deck' | 'graveyard' | 'pitch' | 'arsenal' | 'banished' | 'inPlay';

export function idOf(state: BattleState, defId: string, zone: Zone = 'hand'): string {
  const found = state.player[zone].find((c) => c.defId === defId);
  if (!found) throw new Error(`No ${defId} in ${zone}: have ${state.player[zone].map((c) => c.defId).join(',') || '(none)'}`);
  return found.id;
}

export function play(engine: Engine, state: BattleState, defId: string, o: { target?: string; from?: 'hand' | 'arsenal' } = {}): Stepper {
  const from = o.from ?? 'hand';
  return step(engine, state, { type: 'play', cardId: idOf(state, defId, from), from, targetId: o.target });
}

export function pitch(engine: Engine, state: BattleState, defId: string): Stepper {
  return step(engine, state, { type: 'pitch', cardId: idOf(state, defId, 'hand') });
}

export function toggle(engine: Engine, state: BattleState, id: string): Stepper {
  return step(engine, state, { type: 'toggleDefender', id });
}

/** Keep answering prompts with the "do nothing" answer until the player has a real decision again. */
export function passUntil(engine: Engine, state: BattleState, stop: (s: BattleState) => boolean, max = 200): Stepper {
  let events: GameEvent[] = [];
  for (let i = 0; i < max; i++) {
    if (engine.outcome(state) || stop(state)) return { state, events };
    const kind = state.pending?.kind;
    let a: Action;
    if (kind === 'main') a = { type: 'endTurn' };
    else if (kind === 'defend') a = { type: 'confirmDefense' };
    else if (kind === 'arsenal') a = { type: 'skipArsenal' };
    else if (kind === 'reward') a = { type: 'skipReward' };
    else if (kind === 'initiative') a = { type: 'chooseInitiative', initiative: 'player' };
    else throw new Error(`passUntil cannot auto-answer '${kind}'`);
    const r = engine.apply(state, a);
    state = r.state;
    events = events.concat(r.events);
  }
  throw new Error('passUntil: did not reach the stop condition');
}

export const atMain = (s: BattleState) => s.pending?.kind === 'main';
export const atDefend = (s: BattleState) => s.pending?.kind === 'defend';

/** End the player's turn (declining the arsenal) and stop at the next real decision. */
export function endTurn(engine: Engine, state: BattleState): Stepper {
  let r = step(engine, state, { type: 'endTurn' });
  const events = [...r.events];
  if (r.state.pending?.kind === 'arsenal') {
    r = step(engine, r.state, { type: 'skipArsenal' });
    events.push(...r.events);
  }
  return { state: r.state, events };
}

export const defIds = (cards: { defId: string }[]): string[] => cards.map((c) => c.defId);

export function eventsOf<T extends GameEvent['type']>(events: GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
}
