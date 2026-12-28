import { describe, expect, it } from 'vitest';
import { actionKey, defaultRules } from '../src/engine';
import { zoneLayout, basePace, damagedEntities, equipmentDefense, planPlayback, playsFor, popupsFor, previewDefense, sortedForPile, activationsFor, canPitch } from '../src/ui/model';
import { idOf, play, rig, startBattle, testEngine } from './helpers';

const engine = testEngine();

describe('ui model: mapping legal actions onto the screen', () => {
  it('playsFor lists one play per target', () => {
    let { state } = startBattle(engine, { enemies: ['dummy', 'dummy'] });
    state = rig(state, { hand: ['hit3', 'aoe', 'hit5'] });
    const legal = engine.legalActions(state);
    expect(playsFor(legal, idOf(state, 'hit3')).map((a) => a.targetId)).toEqual(['e1', 'e2']); // pick a target
    expect(playsFor(legal, idOf(state, 'aoe'))).toHaveLength(1); // no target needed
  });

  it('a card you cannot afford still has a play action while you have cards to pitch', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit5', 'blank3'] });
    expect(playsFor(engine.legalActions(state), idOf(state, 'hit5')).length).toBeGreaterThan(0);
    state = rig(state, { hand: ['hit5'] }); // nothing to pitch
    expect(playsFor(engine.legalActions(state), idOf(state, 'hit5'))).toHaveLength(0);
  });

  it('only cards the engine allows can be pitched during a payment', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit5', 'blank3', 'blank1'] });
    state = play(engine, state, 'hit5', { target: 'e1' }).state;
    const legal = engine.legalActions(state);
    expect(canPitch(legal, idOf(state, 'blank3'))).toBe(true);
    expect(canPitch(legal, 'nope')).toBe(false);
  });

  it('activationsFor finds equipment abilities', () => {
    const { state } = startBattle(engine, { equipment: ['sword'] });
    const sword = state.player.equipment[0]!;
    const abilities = engine.reg.equipment.get('sword')!.abilities ?? [];
    if (abilities.length) expect(activationsFor(engine.legalActions(state), sword.id, 0).length).toBeGreaterThan(0);
  });
});

describe('ui model: previewDefense is exact because it asks the engine', () => {
  const atDefend = (hand: string[]) => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = rig(state, { hand });
    let r = engine.apply(state, { type: 'endTurn' });
    if (r.state.pending?.kind === 'arsenal') r = engine.apply(r.state, { type: 'skipArsenal' });
    return r.state;
  };

  it('matches what confirming really does, for several selections', () => {
    const s0 = atDefend(['guard2', 'guard2', 'blank1', 'blank2']);
    expect(s0.pending?.kind).toBe('defend');
    for (const picks of [0, 1, 2]) {
      let s = s0;
      const guards = s.player.hand.filter((c) => c.defId === 'guard2');
      for (const c of guards.slice(0, picks)) s = engine.apply(s, { type: 'toggleDefender', id: c.id }).state;
      const preview = previewDefense(engine, s)!;
      const real = engine.apply(s, { type: 'confirmDefense' });
      expect(preview.hpLost).toBe(40 - real.state.player.hp);
      expect(preview.defense).toBe(picks * 2);
    }
  });

  it('is null when there is no defend decision, and does not change the state', () => {
    const { state } = startBattle(engine);
    expect(previewDefense(engine, state)).toBeNull();
    const s = atDefend(['guard2', 'blank1']);
    const before = JSON.stringify(s);
    previewDefense(engine, s);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('ui model: playback plan', () => {
  it('your own play is quick, the enemy turn is slow, and the plan only keeps beats worth a pause', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = rig(state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'] });
    const mine = engine.apply(state, { type: 'play', cardId: idOf(state, 'hit3'), targetId: 'e1' }, { frames: true });
    const mineSteps = planPlayback(mine.frames!);
    expect(mineSteps.length).toBeGreaterThan(0);
    expect(Math.max(...mineSteps.map((s) => s.delay))).toBeLessThan(300);

    const atArsenal = engine.apply(rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] }), { type: 'endTurn' }).state;
    const theirs = engine.apply(atArsenal, { type: 'skipArsenal' }, { frames: true });
    const steps = planPlayback(theirs.frames!);
    expect(steps.length).toBeLessThan(theirs.frames!.length); // cardMoved/resource noise is skipped
    expect(Math.max(...steps.map((s) => s.delay))).toBeGreaterThanOrEqual(500);
    // Beats cover the events in order with no gaps and no overlaps.
    let next = 0;
    for (const st of steps) {
      expect(st.from).toBe(next);
      next = st.to + 1;
    }
  });

  it('every paced event type has a sensible delay and unlisted ones are skipped', () => {
    expect(basePace({ type: 'damage', from: 'e1', to: 'player', kind: 'attack', amount: 1, reduced: 0, blocked: 0, guarded: 0, hpLost: 1 })).toBeGreaterThan(0);
    expect(basePace({ type: 'cardMoved', card: 'c1', defId: 'x', from: 'deck', to: 'hand', reason: 'draw' })).toBe(0);
  });
});

describe('ui model: floating numbers and display helpers', () => {
  const { state } = startBattle(engine, { enemies: ['hitter'] });

  it('damage shows HP lost, or Blocked when nothing got through', () => {
    const base = { type: 'damage' as const, from: 'e1', to: 'player', kind: 'attack' as const, amount: 6, reduced: 0, blocked: 0, guarded: 0 };
    expect(popupsFor(engine.reg, state, { ...base, hpLost: 4 })).toEqual([{ target: 'player', text: '-4', tone: 'damage' }]);
    expect(popupsFor(engine.reg, state, { ...base, hpLost: 0 })).toEqual([{ target: 'player', text: 'Blocked', tone: 'block' }]);
  });

  it('statuses are named and coloured by whether they are debuffs; decay is silent', () => {
    const weak = popupsFor(engine.reg, state, { type: 'statusChanged', entity: 'player', status: 'weak', delta: 1, stacks: 1 });
    expect(weak[0]).toMatchObject({ text: '+1 Weak', tone: 'debuff' });
    expect(popupsFor(engine.reg, state, { type: 'statusChanged', entity: 'player', status: 'weak', delta: -1, stacks: 0 })).toEqual([]);
  });

  it('an enemy acting announces its intent by name', () => {
    const e = state.enemies[0]!;
    const intent = engine.reg.enemies.get(e.defId)!.intents[0]!;
    expect(popupsFor(engine.reg, state, { type: 'enemyActs', enemy: e.id, intent: intent.id })).toEqual([{ target: e.id, text: intent.name, tone: 'info' }]);
  });

  it('damagedEntities lists who actually lost HP', () => {
    expect(damagedEntities([
      { type: 'damage', from: 'e1', to: 'player', kind: 'attack', amount: 5, reduced: 0, blocked: 5, guarded: 0, hpLost: 0 },
      { type: 'damage', from: 'player', to: 'e1', kind: 'attack', amount: 5, reduced: 0, blocked: 0, guarded: 0, hpLost: 5 },
    ])).toEqual(['e1']);
  });

  it('pile viewers sort by name so the draw order is not revealed', () => {
    const cards = [{ id: 'c1', defId: 'sw3' }, { id: 'c2', defId: 'hit3' }, { id: 'c3', defId: 'sw1' }];
    const sorted = sortedForPile(engine.reg, cards).map((c) => c.defId);
    expect(sorted[0]).toBe('hit3');
    expect(sorted.indexOf('sw1')).toBeLessThan(sorted.indexOf('sw3')); // same name: pitch order
  });

  it('equipmentDefense matches wear', () => {
    expect(equipmentDefense(engine.reg, 'helm', 0)).toBe(2);
    expect(equipmentDefense(engine.reg, 'helm', -1)).toBe(1);
    expect(equipmentDefense(engine.reg, 'helm', -9)).toBe(0);
  });

  it('actionKey is stable (used to match what the UI clicks against what the engine lists)', () => {
    expect(actionKey({ type: 'pitch', cardId: 'c1' })).toBe(actionKey({ type: 'pitch', cardId: 'c1' }));
  });
});

describe('ui model: equipment zone layout', () => {
  const worn = (...ids: string[]) => ids.map((defId) => ({ defId, defenseCounters: 0, destroyed: false }));
  const where = (ids: string[]) => zoneLayout(engine.reg, defaultRules.slots, worn(...ids)).filter((c) => c.zone === 'weapon').map((c) => (c.item ? `${c.item.defId}${c.linked ? '*' : ''}` : '-'));

  it('puts one-handers into the two weapon zones in order', () => {
    expect(where([])).toEqual(['-', '-']);
    expect(where(['sword'])).toEqual(['sword', '-']);
    expect(where(['sword', 'shield'])).toEqual(['sword', 'shield']);
  });
  it('a two-hander fills both weapon zones, the second marked as linked', () => {
    expect(where(['hammer'])).toEqual(['hammer', 'hammer*']);
  });
  it('body zones get their own item, empty zones stay empty, and the cell remembers its loadout index', () => {
    const cells = zoneLayout(engine.reg, defaultRules.slots, worn('helm', 'plate'));
    const by = (z: string) => cells.find((c) => c.zone === z)!;
    expect([by('head').item?.defId, by('chest').item?.defId, by('legs').item]).toEqual(['helm', 'plate', null]);
    expect(by('chest').index).toBe(1);
  });
});
