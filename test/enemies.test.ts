import { describe, expect, it } from 'vitest';
import { atMain, eventsOf, endTurn, passUntil, play, rig, startBattle, testEngine } from './helpers';
import type { BattleState } from '../src/engine';

const engine = testEngine();
const nextTurn = (s: BattleState) => passUntil(engine, endTurn(engine, s).state, atMain);

describe('enemy intents', () => {
  it('shows the first intent before the player acts and updates it after every enemy turn', () => {
    const { state } = startBattle(engine, { enemies: ['cycler'] });
    expect(state.enemies[0]?.intent).toBe('c'); // opening
    const t2 = nextTurn(state).state;
    expect(t2.enemies[0]?.intent).toBe('a'); // first of the cycle
    const t3 = nextTurn(t2).state;
    expect(t3.enemies[0]?.intent).toBe('b');
    const t4 = nextTurn(t3).state;
    expect(t4.enemies[0]?.intent).toBe('a');
    expect(t4.enemies[0]?.intentHistory).toEqual(['c', 'a', 'b', 'a']);
  });

  it('runs the telegraphed intent exactly as shown', () => {
    const { state } = startBattle(engine, { enemies: ['cycler'] });
    const r = endTurn(engine, state);
    expect(eventsOf(r.events, 'enemyActs')[0]).toMatchObject({ enemy: 'e1', intent: 'c' });
    expect(r.state.enemies[0]?.statuses.might).toBe(1); // intent 'c' = gain might
  });

  it('weighted patterns avoid immediate repeats (maxRepeat 1) and never pick zero-weight intents', () => {
    let { state } = startBattle(engine, { enemies: ['weighted'], rules: { maxTurns: 200 }, seed: 7 });
    for (let i = 0; i < 60; i++) state = nextTurn(state).state;
    const h = state.enemies[0]!.intentHistory;
    expect(h.length).toBeGreaterThan(50);
    for (let i = 1; i < h.length; i++) expect(h[i]).not.toBe(h[i - 1]);
    expect(h).not.toContain('never');
    expect(new Set(h)).toEqual(new Set(['a', 'b', 'c']));
  });

  it('custom pickers decide the intent; a picker that lies is caught', () => {
    const { state } = startBattle(engine, { enemies: ['custom'] });
    expect(state.enemies[0]?.intent).toBe('b');
    expect(() => startBattle(engine, { enemies: ['badpicker'] })).toThrow(/unknown intent 'nope'/);
  });

  it('enemy block resets at the start of its own turn instead of piling up', () => {
    let { state } = startBattle(engine, { enemies: ['blocker'] });
    state = nextTurn(state).state;
    expect(state.enemies[0]?.block).toBe(7);
    state = nextTurn(state).state;
    expect(state.enemies[0]?.block).toBe(7);
  });

  it("an enemy's block absorbs the player's damage first", () => {
    let { state } = startBattle(engine, { enemies: ['blocker'] });
    state = nextTurn(state).state; // blocker now has 7 block
    state = rig(state, { hand: ['hit5', 'hit3', 'blank1', 'blank2'] });
    const r = play(engine, state, 'hit3', { target: 'e1' });
    expect(r.state.enemies[0]).toMatchObject({ block: 4, hp: 20 });
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ amount: 3, blocked: 3, hpLost: 0 });
  });
});

describe('several enemies', () => {
  it('killing one leaves the other acting; the last kill wins the battle', () => {
    let { state } = startBattle(engine, { enemies: ['glass', 'hitter'], table: undefined });
    state = rig(state, { hand: ['hit3', 'hit3', 'chain', 'blank1'], enemyHp: [3, 20] });
    let r = play(engine, state, 'chain', { target: 'e1' }); // 1 dmg, go again
    r = play(engine, r.state, 'hit3', { target: 'e1' });
    expect(eventsOf(r.events, 'entityDied').map((e) => e.entity)).toEqual(['e1']);
    expect(r.state.enemies[0]?.dead).toBe(true);
    expect(r.state.enemies[0]?.intent).toBeNull();
    expect(r.state.result).toBeNull();

    const turn = endTurn(engine, r.state);
    const declared = eventsOf(turn.events, 'attackDeclared');
    expect(declared).toHaveLength(1);
    expect(declared[0]?.attacker).toBe('e2'); // only the survivor attacks

    // The survivor's attack is waiting for our defense decision; answer it and reach our next turn.
    const s2 = rig(passUntil(engine, turn.state, atMain).state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'], enemyHp: [0, 2] });
    const win = play(engine, s2, 'hit3', { target: 'e2' });
    expect(win.state.result).toBe('victory');
  });

  it('a dead enemy is not targetable, and area damage skips it', () => {
    let { state } = startBattle(engine, { enemies: ['glass', 'dummy'] });
    state = rig(state, { hand: ['aoe', 'hit3', 'blank1', 'blank1'], enemyHp: [3, 30] });
    const r = play(engine, state, 'aoe');
    expect(r.state.enemies.map((e) => e.dead)).toEqual([true, false]);
    expect(r.state.enemies[1]?.hp).toBe(26);
    expect(engine.legalActions(r.state).filter((a) => a.type === 'play' && a.targetId === 'e1')).toHaveLength(0);
  });

  it('later actions of an enemy that died mid-turn are skipped', () => {
    // The combo enemy attacks then applies Weak. Retaliation kills it after the attack: no Weak is applied.
    let { state } = startBattle(engine, { enemies: ['combo'], equipment: ['thorny'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'], enemyHp: [2] });
    const r = endTurn(engine, state);
    expect(r.state.enemies[0]?.dead).toBe(true);
    expect(r.state.player.statuses.weak).toBeUndefined();
    expect(r.state.result).toBe('victory');
  });
});
