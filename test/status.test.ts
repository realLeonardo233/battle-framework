import { describe, expect, it } from 'vitest';
import { atMain, endTurn, eventsOf, passUntil, play, rig, startBattle, testEngine } from './helpers';
import { describeEquipment, formatEvent, type BattleState } from '../src/engine';

const engine = testEngine();
const withStatus = (s: BattleState, who: 'player' | 'e1', status: string, n: number): BattleState => {
  const c = structuredClone(s);
  (who === 'player' ? c.player : c.enemies[0]!).statuses[status] = n;
  return c;
};
const nextTurn = (s: BattleState) => passUntil(engine, endTurn(engine, s).state, atMain).state;

describe('damage modifiers', () => {
  it('Vulnerable: +50% damage taken (rounded down), and it counts down', () => {
    let { state } = startBattle(engine);
    state = rig(withStatus(state, 'e1', 'vulnerable', 1), { hand: ['hit3', 'hit5', 'blank1', 'blank1'] });
    expect(play(engine, state, 'hit3', { target: 'e1' }).state.enemies[0]?.hp).toBe(26); // floor(4.5) = 4
    // Ticks at the end of the player's turn (the opponent's turn end for the enemy).
    expect(nextTurn(state).enemies[0]?.statuses.vulnerable).toBeUndefined();
  });

  it('Vulnerable with 2 stacks lasts into the following turn', () => {
    let { state } = startBattle(engine);
    state = rig(withStatus(state, 'e1', 'vulnerable', 2), { hand: ['hit3', 'blank1', 'blank1', 'blank1'] });
    const t2 = nextTurn(state);
    expect(t2.enemies[0]?.statuses.vulnerable).toBe(1);
  });

  it('Might adds to attacks but not to effect damage; Weak multiplies everything the owner deals', () => {
    let { state } = startBattle(engine);
    state = rig(withStatus(state, 'player', 'might', 2), { hand: ['hit3', 'blank1', 'blank1', 'blank1'] });
    expect(play(engine, state, 'hit3', { target: 'e1' }).state.enemies[0]?.hp).toBe(25); // 3 + 2

    state = rig(withStatus(state, 'player', 'weak', 1), { hand: ['hit3', 'blank1', 'blank1', 'blank1'] });
    state.player.statuses = { weak: 1 };
    expect(play(engine, state, 'hit3', { target: 'e1' }).state.enemies[0]?.hp).toBe(28); // floor(3 * .75) = 2
  });

  it('modifiers combine in a fixed order: (base + adds) * multipliers', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'] });
    state = withStatus(withStatus(state, 'player', 'might', 3), 'e1', 'vulnerable', 1);
    expect(play(engine, state, 'hit3', { target: 'e1' }).state.enemies[0]?.hp).toBe(21); // (3+3) * 1.5 = 9
  });
});

describe('triggers from statuses', () => {
  it('Poison hurts at end of the owner\'s turn, ignores block, then counts down', () => {
    let { state } = startBattle(engine, { enemies: ['blocker'] });
    state = rig(state, { hand: ['poisoner', 'blank1', 'blank1', 'blank1'] });
    state = play(engine, state, 'poisoner', { target: 'e1' }).state; // poison 3
    state = nextTurn(state); // blocker has 7 block but poison pierces it
    expect(state.enemies[0]?.hp).toBe(17);
    expect(state.enemies[0]?.statuses.poison).toBe(2);
    state = nextTurn(state);
    expect(state.enemies[0]?.hp).toBe(15);
    state = nextTurn(state);
    expect(state.enemies[0]?.hp).toBe(14);
    expect(state.enemies[0]?.statuses.poison).toBeUndefined();
  });

  it('Poison on the player can finish them', () => {
    let { state } = startBattle(engine);
    state = withStatus(rig(state, { hp: 2 }), 'player', 'poison', 3);
    const r = endTurn(engine, state);
    expect(r.state.result).toBe('defeat');
    expect(r.state.player.hp).toBe(0);
  });

  it('Thorns reflect damage to the attacker, and do not chain forever', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = rig(state, { hand: ['thornup', 'blank1', 'blank1', 'blank1'] });
    state = play(engine, state, 'thornup').state;
    const r = endTurn(engine, state);
    expect(r.state.enemies[0]?.hp).toBe(17); // 20 - 3
    expect(r.state.player.hp).toBe(34);
  });

  it('Thorns are not boosted by Might (effect damage), and still work when the hit is fully blocked', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    state = withStatus(withStatus(state, 'player', 'thorns', 2), 'player', 'might', 5);
    state.player.block = 99;
    const r = endTurn(engine, state);
    expect(r.state.player.hp).toBe(40);
    expect(r.state.enemies[0]?.hp).toBe(18);
  });
});

describe('triggers from equipment', () => {
  it('fires at the start of every player turn and does not stack across turns', () => {
    const { state } = startBattle(engine, { equipment: ['pulse'] });
    expect(state.player.block).toBe(3); // already fired at the start of turn 1
    expect(nextTurn(state).player.block).toBe(3); // block resets, trigger refills it
  });

  it('events carry what a UI needs to animate', () => {
    let { state } = startBattle(engine, { equipment: ['pulse'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const r = endTurn(engine, state);
    const evs = r.events.map((e) => e.type);
    expect(evs.indexOf('turnEnd')).toBeLessThan(evs.indexOf('turnStart'));
    expect(eventsOf(r.events, 'blockGained')[0]).toMatchObject({ entity: 'player', amount: 3 });
  });
});

describe('equipment text', () => {
  it('wear messages report the new defense, not a confusing running total', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'], equipment: ['helm'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    state = passUntil(engine, endTurn(engine, state).state, (s) => s.pending?.kind === 'defend').state;
    const id = state.player.equipment[0]!.id;
    const r = engine.apply(engine.apply(state, { type: 'toggleDefender', id }).state, { type: 'confirmDefense' });
    const worn = eventsOf(r.events, 'equipmentWorn')[0]!;
    expect(formatEvent(engine.reg, r.state, worn)).toBe('  helm wears down (defense now 1)');
  });

  it('worn and destroyed gear describe their current state', () => {
    const def = engine.reg.equipment.get('helm')!;
    expect(describeEquipment(engine.reg, def)).toContain('Defense 2');
    expect(describeEquipment(engine.reg, def, { defenseCounters: -1, destroyed: false })).toContain('Defense 1 (was 2)');
    expect(describeEquipment(engine.reg, def, { defenseCounters: -2, destroyed: true })).toMatch(/^DESTROYED/);
  });
});
