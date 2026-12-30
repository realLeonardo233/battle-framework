import { describe, expect, it } from 'vitest';
import { fx, type ContentPack, type EnemyDef, type IntentDef } from '../src/engine';
import { endTurn, eventsOf, play, rig, startBattle, step, testEngine } from './helpers';

const idle: IntentDef = { id: 'idle', name: 'Idle', actions: [] };
const opener_def: EnemyDef = {
  id: 'opener', name: 'opener', maxHp: 100,
  posture: { max: 2, absorb: 3, guard: 'never' },
  intents: [{ id: 'big', name: 'big', cost: 2, fallback: 'weak', actions: [fx.attack(10)] }, { id: 'weak', name: 'weak', actions: [fx.attack(1)] }, idle],
  pattern: { type: 'cycle', order: ['big'] },
};
const pack: ContentPack = {
  enemies: [opener_def],
  cards: [{ id: 'jab3', name: 'jab3', type: 'attack', cost: 0, pitch: 1, defense: 1, targeting: 'enemy', effects: [fx.damage(3)] }],
};
const engine = testEngine(pack);
const E = 'e1';

describe('going first', () => {
  const opener = (rules = {}) => {
    const { state } = startBattle(engine, { enemies: ['opener'], rules: { apPerTurn: 9, ...rules }, initiative: 'player' });
    return rig(state, { hand: ['jab3', 'jab3'], ap: 9 });
  };
  const breakIt = (s = opener()) => play(engine, play(engine, s, 'jab3', { target: E }).state, 'jab3', { target: E });

  it('you can break the enemy during your opening turn, but its first move still happens at full strength', () => {
    const b = breakIt();
    expect(b.state.enemies[0]!.posture).toMatchObject({ value: 0, broken: true });
    const r = endTurn(engine, b.state);
    expect(eventsOf(r.events, 'intentSkipped')).toHaveLength(0);
    expect(eventsOf(r.events, 'intentDowngraded')).toHaveLength(0);
    expect(eventsOf(r.events, 'attackDeclared')[0]).toMatchObject({ power: 10 });
    expect(eventsOf(r.events, 'posture').some((e) => e.reason === 'refill' && e.value === 2)).toBe(true);
  });

  it('the reset only covers the first turn: a break on turn 2 skips the intent as usual', () => {
    let s = endTurn(engine, opener()).state;
    s = step(engine, s, { type: 'confirmDefense' }).state;
    expect(s.turn).toBe(2);
    s = rig(s, { hand: ['jab3', 'jab3'], ap: 9 });
    const r = endTurn(engine, breakIt(s).state);
    expect(eventsOf(r.events, 'intentSkipped')).toHaveLength(1);
  });

  it('can be switched off with rules.firstTurnPostureReset', () => {
    const r = endTurn(engine, breakIt(opener({ firstTurnPostureReset: false })).state);
    expect(eventsOf(r.events, 'intentSkipped')).toHaveLength(1);
  });
});

describe('going second', () => {
  const second = () => startBattle(engine, { enemies: ['opener'], rules: { apPerTurn: 9 }, initiative: 'enemy', handSize: 4, deck: Array(12).fill('guard2') });

  it('opens with the enemy attacking while you hold your opening hand', () => {
    const { state, events } = second();
    expect(state.turn).toBe(1);
    expect(state.player.hand).toHaveLength(4);
    expect(state.pending).toMatchObject({ kind: 'defend' });
    expect(eventsOf(events, 'turnStart').map((e) => e.side)).toEqual(['enemy']);
  });

  it('defending uses cards, then you draw back up to hand size and take turn 1', () => {
    let { state } = second();
    const first = state.player.hand[0]!.id;
    state = step(engine, state, { type: 'toggleDefender', id: first }).state;
    const r = step(engine, state, { type: 'confirmDefense' });
    expect(r.state.pending).toMatchObject({ kind: 'main' });
    expect(r.state.turn).toBe(1); // the opening enemy turn does not use up a turn number
    expect(r.state.player.hand).toHaveLength(4);
    expect(eventsOf(r.events, 'turnStart').map((e) => e.side)).toEqual(['player']);
    expect(r.state.enemies[0]!.posture).toMatchObject({ value: 2, broken: false });
  });

  it('the next enemy turn is turn 1 of the second round', () => {
    let { state } = second();
    state = step(engine, state, { type: 'confirmDefense' }).state;
    expect(state.pending).toMatchObject({ kind: 'main' });
    const r = step(engine, endTurn(engine, state).state, { type: 'confirmDefense' });
    expect(r.state.turn).toBe(2);
  });
});

describe('choosing after the battle starts', () => {
  const asked = () => startBattle(engine, { enemies: ['opener'], rules: { apPerTurn: 9 }, initiative: 'choose', handSize: 4, deck: Array(12).fill('guard2') });

  it('waits before drawing anything, with the enemy intent already visible', () => {
    const { state } = asked();
    expect(state.pending).toMatchObject({ kind: 'initiative' });
    expect(state.player.hand).toHaveLength(0);
    expect(state.player.deck).toHaveLength(12);
    expect(state.enemies[0]!.intent).toBe('big');
    expect(engine.legalActions(state).map((a) => JSON.stringify(a)).sort()).toEqual([
      '{"type":"chooseInitiative","initiative":"enemy"}',
      '{"type":"chooseInitiative","initiative":"player"}',
    ]);
  });

  it('going first draws the hand and starts your turn', () => {
    const r = step(engine, asked().state, { type: 'chooseInitiative', initiative: 'player' });
    expect(r.state.player.hand).toHaveLength(4);
    expect(r.state.pending).toMatchObject({ kind: 'main' });
    expect(eventsOf(r.events, 'cardMoved')).toHaveLength(4);
  });

  it('going second draws the hand, then the enemy opens', () => {
    const r = step(engine, asked().state, { type: 'chooseInitiative', initiative: 'enemy' });
    expect(r.state.player.hand).toHaveLength(4);
    expect(r.state.pending).toMatchObject({ kind: 'defend' });
  });

  it('gives the same hand as choosing up front (same seed)', () => {
    const a = step(engine, asked().state, { type: 'chooseInitiative', initiative: 'player' }).state;
    const b = startBattle(engine, { enemies: ['opener'], rules: { apPerTurn: 9 }, initiative: 'player', handSize: 4, deck: Array(12).fill('guard2') }).state;
    expect(a.player.hand.map((c) => c.defId)).toEqual(b.player.hand.map((c) => c.defId));
    expect(a.player.hand.map((c) => c.id)).toEqual(b.player.hand.map((c) => c.id));
  });
});
