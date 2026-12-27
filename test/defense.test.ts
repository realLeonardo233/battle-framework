import { describe, expect, it } from 'vitest';
import { describeIntent, type Action, type BattleState } from '../src/engine';
import {
  atDefend, atMain, defIds, endTurn, eventsOf, idOf, passUntil, rig, startBattle, step, testEngine, toggle,
} from './helpers';

const engine = testEngine();

/** Start, rig the hand, end the turn, and stop at the defend decision. */
function toDefend(opts: Parameters<typeof startBattle>[1], hand: string[], tweak?: (s: BattleState) => void) {
  let { state } = startBattle(engine, opts);
  state = rig(state, { hand });
  if (tweak) {
    state = structuredClone(state);
    tweak(state);
  }
  const r = passUntil(engine, endTurn(engine, state).state, atDefend);
  expect(r.state.pending?.kind).toBe('defend');
  return r.state;
}

const toggles = (s: BattleState) => engine.legalActions(s).filter((a) => a.type === 'toggleDefender');

describe('the defend step', () => {
  it('resolves automatically when nothing can defend', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = rig(state, { hand: ['blank1', 'blank2', 'blank3', 'blank1'] }); // no defense values, no equipment
    const r = endTurn(engine, state); // the whole enemy turn runs inside this one step
    expect(r.state.pending?.kind).toBe('main');
    expect(r.state.player.hp).toBe(34);
    expect(eventsOf(r.events, 'attackDeclared')[0]?.power).toBe(6);
  });

  it('only cards with a defense value are offered, and defending uses them up', () => {
    let s = toDefend({ enemies: ['hitter'] }, ['guard2', 'guard3', 'blank1', 'blank1']);
    expect(toggles(s)).toHaveLength(2);
    s = toggle(engine, s, idOf(s, 'guard3')).state;
    expect(s.combat?.selected).toEqual([idOf(s, 'guard3')]);
    const r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(37); // 6 - 3
    expect(defIds(r.state.player.graveyard)).toEqual(['guard3']);
    expect(defIds(r.state.player.hand)).toContain('guard2');
    expect(eventsOf(r.events, 'defenseCommitted')[0]?.total).toBe(3);
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ reduced: 3, hpLost: 3 });
  });

  it('stacks defenders, and toggling again deselects', () => {
    let s = toDefend({ enemies: ['hitter'] }, ['guard2', 'guard3', 'blank1', 'blank1']);
    s = toggle(engine, s, idOf(s, 'guard2')).state;
    s = toggle(engine, s, idOf(s, 'guard3')).state;
    expect(step(engine, s, { type: 'confirmDefense' }).state.player.hp).toBe(39); // 6 - 5

    s = toggle(engine, s, idOf(s, 'guard3')).state; // deselect
    expect(s.combat?.selected).toHaveLength(1);
  });

  it('confirming with nobody selected takes the full hit', () => {
    const s = toDefend({ enemies: ['hitter'] }, ['guard2', 'blank1', 'blank1', 'blank1']);
    const r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(34);
    expect(defIds(r.state.player.hand)).toContain('guard2');
  });

  it('defense beyond the attack power is simply wasted', () => {
    let s = toDefend({ enemies: ['hitter'] }, ['guard3', 'guard3', 'guard3', 'blank1']);
    for (const t of toggles(s)) s = step(engine, s, t as Action).state;
    const r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(40);
  });

  it('rejects toggling something that cannot defend', () => {
    const s = toDefend({ enemies: ['hitter'] }, ['guard2', 'blank1', 'blank1', 'blank1']);
    expect(engine.isLegal(s, { type: 'toggleDefender', id: idOf(s, 'blank1') })).toBe(false);
  });

  it('cards in the arsenal can defend unless the rule is off', () => {
    const run = (arsenalCanDefend: boolean) => {
      let { state } = startBattle(engine, { enemies: ['hitter'], rules: { arsenalCanDefend } });
      state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'], arsenal: ['guard3'] });
      return passUntil(engine, endTurn(engine, state).state, (s) => atDefend(s) || atMain(s)).state;
    };
    expect(run(true).pending?.kind).toBe('defend');
    expect(run(false).player.hp).toBe(34); // nothing offered: hit went straight through
  });
});

describe('equipment as defenders', () => {
  it("'counter' wear: -1 defense per block, destroyed at 0", () => {
    let s = toDefend({ enemies: ['hitter'], equipment: ['helm'] }, ['blank1', 'blank1', 'blank1', 'blank1']);
    const helm = s.player.equipment[0]!;
    s = toggle(engine, s, helm.id).state;
    let r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(36); // 6 - 2
    expect(r.state.player.equipment[0]).toMatchObject({ defenseCounters: -1, destroyed: false });
    expect(eventsOf(r.events, 'equipmentWorn')).toHaveLength(1);

    s = passUntil(engine, r.state, atDefend).state; // next attack: helm now defends for 1
    s = toggle(engine, s, helm.id).state;
    r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(31); // 36 -> 6-1 = 5 more
    expect(r.state.player.equipment[0]).toMatchObject({ defenseCounters: -2, destroyed: true });
    expect(eventsOf(r.events, 'equipmentBroken')).toHaveLength(1);

    // A destroyed helm is no longer offered, so the next hit just lands.
    const after = passUntil(engine, r.state, (st) => atDefend(st) || atMain(st) && st.turn > r.state.turn);
    expect(after.state.pending?.kind).toBe('main');
    expect(after.state.player.hp).toBe(25);
  });

  it("'breakOnBlock' is destroyed after one block; 'none' never wears", () => {
    let s = toDefend({ enemies: ['hitter'], equipment: ['plate', 'shield'] }, ['blank1', 'blank1', 'blank1', 'blank1']);
    const [plate, shield] = s.player.equipment;
    s = toggle(engine, s, plate!.id).state;
    s = toggle(engine, s, shield!.id).state;
    const r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(38); // 6 - (1 + 3) = 2 damage
    expect(r.state.player.equipment[0]).toMatchObject({ defId: 'plate', destroyed: true });
    expect(r.state.player.equipment[1]).toMatchObject({ defId: 'shield', defenseCounters: 0, destroyed: false });
    expect(eventsOf(r.events, 'equipmentWorn')).toHaveLength(0); // neither used counters
  });

  it('equipment defenders are not limited by maxCardDefenders', () => {
    let s = toDefend({ enemies: ['dominator'], equipment: ['helm'] }, ['guard3', 'guard3', 'guard2', 'blank1']);
    const guard3 = s.player.hand.filter((c) => c.defId === 'guard3');
    s = toggle(engine, s, guard3[0]!.id).state;
    // A second CARD defender is refused, but the helm is fine.
    expect(engine.isLegal(s, { type: 'toggleDefender', id: guard3[1]!.id })).toBe(false);
    expect(engine.isLegal(s, { type: 'toggleDefender', id: idOf(s, 'guard2') })).toBe(false);
    s = toggle(engine, s, s.player.equipment[0]!.id).state;
    expect(step(engine, s, { type: 'confirmDefense' }).state.player.hp).toBe(37); // 8 - (3 card + 2 helm) = 3 damage
  });

  it('a multi-hit attack opens one defend decision per hit', () => {
    let s = toDefend({ enemies: ['multi'] }, ['guard3', 'guard2', 'blank1', 'blank1']);
    s = toggle(engine, s, idOf(s, 'guard3')).state;
    let r = step(engine, s, { type: 'confirmDefense' }); // hit 1: 3 - 3 = 0
    expect(r.state.pending?.kind).toBe('defend'); // hit 2 is waiting
    expect(r.state.player.hp).toBe(40);
    s = toggle(engine, r.state, idOf(r.state, 'guard2')).state;
    r = step(engine, s, { type: 'confirmDefense' }); // hit 2: 3 - 2 = 1
    expect(r.state.player.hp).toBe(39);
  });

  it('retaliation equipment hits back (trigger from an event, aimed at the attacker)', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'], equipment: ['thorny'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const r = endTurn(engine, state);
    expect(r.state.player.hp).toBe(34);
    expect(r.state.enemies[0]?.hp).toBe(18);
    expect(eventsOf(r.events, 'damage').some((d) => d.from === 'player' && d.to === 'e1' && d.kind === 'effect')).toBe(true);
  });
});

describe('modifiers around an attack', () => {
  it('Weak on the attacker lowers the telegraphed and the real damage', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = structuredClone(state);
    state.enemies[0]!.statuses.weak = 1;
    expect(describeIntent(engine.reg, state, state.enemies[0]!)).toContain('Attack for 4'); // floor(6 * .75)
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    expect(passUntil(engine, endTurn(engine, state).state, atMain).state.player.hp).toBe(36);
  });

  it('Vulnerable on the player applies after defense (and survives until the enemy has attacked)', () => {
    let s = toDefend({ enemies: ['hitter'] }, ['guard2', 'blank1', 'blank1', 'blank1'], (st) => {
      st.player.statuses.vulnerable = 1;
    });
    expect(s.player.statuses.vulnerable).toBe(1); // still there when the enemy attacks
    s = toggle(engine, s, idOf(s, 'guard2')).state;
    const r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(34); // (6 - 2) * 1.5 = 6
    expect(r.state.player.statuses.vulnerable).toBeUndefined(); // ticked at the end of the enemy's turn
  });

  it('block soaks up what defense did not', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    state = structuredClone(state);
    state.player.block = 4;
    const r = endTurn(engine, state);
    expect(r.state.player.hp).toBe(38); // 6 - 4 block
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ amount: 6, blocked: 4, hpLost: 2 });
    expect(r.state.player.block).toBe(0); // fresh turn, block resets
  });
});
