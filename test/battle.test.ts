import { describe, expect, it } from 'vitest';
import { IllegalActionError, makeRng, type Action } from '../src/engine';
import { randomBot, playToEnd } from '../src/ai/bots';
import { createGameEngine, starterLoadout } from '../src/content';
import {
  atMain, defIds, endTurn, eventsOf, idOf, mkLoadout, passUntil, pitch, play, rig, startBattle, step, testEngine,
} from './helpers';

const engine = testEngine();

describe('starting a battle', () => {
  it('draws an opening hand, gives 1 AP and waits for the player', () => {
    const { state, events } = startBattle(engine, { enemies: ['hitter'] });
    expect(state.pending?.kind).toBe('main');
    expect(state.player.hand).toHaveLength(4);
    expect(state.player.deck).toHaveLength(8);
    expect(state.player.ap).toBe(1);
    expect(state.turn).toBe(1);
    expect(state.enemies[0]?.intent).toBe('hit'); // telegraphed from the start
    expect(eventsOf(events, 'battleStart')).toHaveLength(1);
  });

  it('rejects an invalid loadout with a clear message', () => {
    expect(() => startBattle(engine, { deck: ['nope'] })).toThrow(/unknown card 'nope'/);
    expect(() => startBattle(engine, { equipment: ['hammer', 'shield'] })).toThrow(/slot 'weapon' needs 3 but there are only 2/);
    expect(() => startBattle(engine, { enemies: ['nobody'] })).toThrow(/Unknown enemy/);
  });

  it('lets destroyed equipment stop occupying its slots', () => {
    const l = mkLoadout({ equipment: ['hammer'] });
    l.equipment.push({ defId: 'shield', defenseCounters: -3, destroyed: true });
    expect(() => engine.start({ seed: 1, loadout: l, enemies: ['dummy'] })).not.toThrow();
  });
});

describe('purity, determinism and serialisation', () => {
  it('apply() never mutates the state it is given', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'] });
    state = rig(state, { hand: ['hit3', 'blank1', 'guard2', 'blank2'] });
    const before = structuredClone(state);
    play(engine, state, 'hit3', { target: 'e1' });
    expect(state).toEqual(before);
  });

  it('same seed + same actions = same battle; different seed = different battle', () => {
    const game = createGameEngine();
    const run = (seed: number) => {
      const { state } = game.start({ seed, loadout: starterLoadout(), enemies: ['goblin_raider', 'bone_archer'] });
      return playToEnd(game, state, randomBot, makeRng(99));
    };
    const a = run(5);
    const b = run(5);
    expect(a.state).toEqual(b.state);
    expect(a.events).toEqual(b.events);
    expect(run(6).state).not.toEqual(a.state);
  });

  it('states survive a JSON round trip and continue identically', () => {
    const game = createGameEngine();
    let { state } = game.start({ seed: 11, loadout: starterLoadout(), enemies: ['goblin_raider'] });
    const rng = makeRng(3);
    for (let i = 0; i < 25 && !game.outcome(state); i++) {
      const copy = JSON.parse(JSON.stringify(state));
      expect(copy).toEqual(state);
      const action = randomBot(game, state, rng);
      const fromOriginal = game.apply(state, action);
      const fromCopy = game.apply(copy, action);
      expect(fromCopy.state).toEqual(fromOriginal.state);
      expect(fromCopy.events).toEqual(fromOriginal.events);
      state = fromOriginal.state;
    }
  });

  it('refuses illegal actions', () => {
    const { state } = startBattle(engine);
    expect(() => engine.apply(state, { type: 'confirmDefense' })).toThrow(IllegalActionError);
    expect(() => engine.apply(state, { type: 'play', cardId: 'c999' })).toThrow(IllegalActionError);
    expect(engine.isLegal(state, { type: 'endTurn' })).toBe(true);
  });
});

describe('playing cards', () => {
  it('a free attack hits, spends AP, and goes to the graveyard', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'] });
    const r = play(engine, state, 'hit3', { target: 'e1' });
    expect(r.state.enemies[0]?.hp).toBe(27);
    expect(r.state.player.ap).toBe(0);
    expect(defIds(r.state.player.graveyard)).toEqual(['hit3']);
    expect(r.state.pending?.kind).toBe('main');
    expect(eventsOf(r.events, 'cardPlayed')[0]).toMatchObject({ defId: 'hit3', target: 'e1' });
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ from: 'player', to: 'e1', amount: 3, hpLost: 3 });
  });

  it('a card with an enemy target is offered once per living enemy', () => {
    let { state } = startBattle(engine, { enemies: ['dummy', 'dummy', 'glass'] });
    state = rig(state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'], enemyHp: [30, 30, 0] });
    state.enemies[2]!.dead = true;
    const hitId = idOf(state, 'hit3');
    const plays = engine.legalActions(state).filter((a) => a.type === 'play' && a.cardId === hitId);
    expect(plays.map((a) => (a as Extract<Action, { type: 'play' }>).targetId)).toEqual(['e1', 'e2']);
  });

  it('pays costs by pitching cards, and extra resources float until end of turn', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['tax1', 'hit5', 'blank3', 'blank2'] });

    let r = play(engine, state, 'tax1'); // cost 1, goes again
    expect(r.state.pending?.kind).toBe('pay');
    expect(engine.legalActions(r.state).map((a) => a.type).sort()).toEqual(['cancel', 'pitch', 'pitch', 'pitch']);

    r = pitch(engine, r.state, 'blank3'); // +3 resources, pay 1, 2 left over
    expect(r.state.pending?.kind).toBe('main');
    expect(r.state.player.resources).toBe(2);
    expect(r.state.player.ap).toBe(1); // goAgain refunded the AP
    expect(defIds(r.state.player.pitch)).toEqual(['blank3']);

    r = play(engine, r.state, 'hit5', { target: 'e1' }); // cost 1, paid from the float: no prompt
    expect(r.state.pending?.kind).toBe('main');
    expect(r.state.player.resources).toBe(1);
    expect(r.state.enemies[0]?.hp).toBe(25);

    const next = endTurn(engine, r.state);
    expect(passUntil(engine, next.state, atMain).state.player.resources).toBe(0); // float is lost
  });

  it('can cancel a payment before pitching, but not after', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit9', 'blank1', 'blank1', 'blank3'] });
    let r = play(engine, state, 'hit9', { target: 'e1' }); // cost 2
    const cancelled = step(engine, r.state, { type: 'cancel' });
    expect(cancelled.state.pending?.kind).toBe('main');
    expect(defIds(cancelled.state.player.hand)).toEqual(['hit9', 'blank1', 'blank1', 'blank3']);

    r = pitch(engine, r.state, 'blank1'); // 1 < 2: still paying
    expect(r.state.pending?.kind).toBe('pay');
    expect(engine.legalActions(r.state).some((a) => a.type === 'cancel')).toBe(false);
    r = pitch(engine, r.state, 'blank1');
    expect(r.state.enemies[0]?.hp).toBe(21);
  });

  it('does not offer cards the player cannot afford', () => {
    let { state } = startBattle(engine);
    const canPlayHit9 = (s: typeof state) => {
      const id = idOf(s, 'hit9');
      return engine.legalActions(s).some((a) => a.type === 'play' && a.cardId === id);
    };
    state = rig(state, { hand: ['hit9', 'blank1'] }); // needs 2, can pitch only 1
    expect(canPlayHit9(state)).toBe(false);
    state = rig(state, { hand: ['hit9', 'blank1', 'blank1'] });
    expect(canPlayHit9(state)).toBe(true);
  });

  it('action points limit plays, and go again refunds them', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit3', 'hit3', 'chain', 'blank1'] });
    let r = play(engine, state, 'hit3', { target: 'e1' });
    expect(engine.legalActions(r.state).some((a) => a.type === 'play')).toBe(false); // no AP left

    r = play(engine, state, 'chain', { target: 'e1' }); // goAgain
    expect(r.state.player.ap).toBe(1);
    r = play(engine, r.state, 'hit3', { target: 'e1' });
    expect(r.state.enemies[0]?.hp).toBe(26); // 1 + 3
    expect(r.state.player.ap).toBe(0);
  });

  it('exhaust banishes the card instead of discarding it', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['burnout', 'blank1', 'blank1', 'blank1'] });
    const r = play(engine, state, 'burnout');
    expect(defIds(r.state.player.banished)).toEqual(['burnout']);
    expect(r.state.player.graveyard).toHaveLength(0);
  });

  it('area damage hits every living enemy', () => {
    let { state } = startBattle(engine, { enemies: ['dummy', 'dummy'] });
    state = rig(state, { hand: ['aoe', 'blank1', 'blank1', 'blank1'] });
    const r = play(engine, state, 'aoe');
    expect(r.state.enemies.map((e) => e.hp)).toEqual([26, 26]);
  });

  it('conditional effects branch on the live state', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['exec', 'exec', 'blank1', 'blank1'], enemyHp: [30] });
    expect(play(engine, state, 'exec', { target: 'e1' }).state.enemies[0]?.hp).toBe(29);
    state = rig(state, { enemyHp: [14] }); // below 50% of 30
    expect(play(engine, state, 'exec', { target: 'e1' }).state.enemies[0]?.hp).toBe(4);
  });
});

describe('the turn cycle', () => {
  it('sends pitched cards to the bottom of the deck in order, then draws back up to hand size', () => {
    let { state } = startBattle(engine);
    state = rig(state, {
      hand: ['hit5', 'blank3', 'blank2', 'blank1'],
      deck: ['draw2', 'blank1', 'blank2', 'blank3', 'hit3'],
    });
    state = pitch(engine, play(engine, state, 'hit5', { target: 'e1' }).state, 'blank3').state;
    const next = passUntil(engine, endTurn(engine, state).state, atMain).state;
    expect(next.turn).toBe(2);
    expect(defIds(next.player.hand)).toEqual(['blank2', 'blank1', 'draw2', 'blank1']);
    expect(defIds(next.player.deck)).toEqual(['blank2', 'blank3', 'hit3', 'blank3']); // pitched blank3 went underneath
    expect(next.player.pitch).toHaveLength(0);
    expect(next.player.ap).toBe(1);
  });

  it('keeps unplayed cards in hand between turns', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit3', 'blank1', 'blank2', 'blank3'] });
    const next = passUntil(engine, endTurn(engine, state).state, atMain).state;
    expect(defIds(next.player.hand).slice(0, 4)).toEqual(['hit3', 'blank1', 'blank2', 'blank3']);
  });

  it('shuffles the graveyard into the deck when the deck runs out', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['draw2', 'blank1', 'blank1', 'blank1'], deck: ['blank2'], graveyard: ['hit3', 'hit3', 'hit3'] });
    const r = play(engine, state, 'draw2');
    expect(eventsOf(r.events, 'shuffled')).toHaveLength(1);
    expect(r.state.player.hand).toHaveLength(5); // 3 left + 2 drawn
    expect(r.state.player.deck).toHaveLength(2);
    expect(r.state.player.graveyard).toHaveLength(1); // draw2 itself, after resolving
  });

  it('does not reshuffle when that rule is off', () => {
    let { state } = startBattle(engine, { rules: { reshuffleGraveyard: false } });
    state = rig(state, { hand: ['draw2', 'blank1'], deck: ['blank2'], graveyard: ['hit3', 'hit3'] });
    const r = play(engine, state, 'draw2');
    expect(r.state.player.hand).toHaveLength(2);
    expect(r.state.player.deck).toHaveLength(0);
  });

  it('loses the battle at the turn limit', () => {
    let { state } = startBattle(engine, { rules: { maxTurns: 2 } });
    state = passUntil(engine, state, () => false, 50).state;
    expect(engine.outcome(state)).toMatchObject({ result: 'defeat', reason: 'timeout' });
  });
});

describe('weapons (equipment abilities)', () => {
  it('activates once per turn, spends AP, and resets next turn', () => {
    let { state } = startBattle(engine, { equipment: ['sword'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const slash = engine.legalActions(state).find((a) => a.type === 'activate');
    expect(slash).toBeTruthy();
    let r = step(engine, state, slash as Action);
    expect(r.state.enemies[0]?.hp).toBe(28);
    expect(r.state.player.ap).toBe(0);
    expect(engine.legalActions(r.state).some((a) => a.type === 'activate')).toBe(false);
    expect(eventsOf(r.events, 'abilityActivated')).toHaveLength(1);

    r = { state: passUntil(engine, endTurn(engine, r.state).state, atMain).state, events: [] };
    expect(engine.legalActions(r.state).some((a) => a.type === 'activate')).toBe(true);
  });

  it('a destroyed weapon cannot be used', () => {
    const l = mkLoadout({ equipment: [] });
    l.equipment.push({ defId: 'sword', defenseCounters: 0, destroyed: true });
    const { state } = engine.start({ seed: 1, loadout: l, enemies: ['dummy'] });
    expect(engine.legalActions(state).some((a) => a.type === 'activate')).toBe(false);
  });

  it('idOf helper finds cards by definition', () => {
    const { state } = startBattle(engine);
    expect(() => idOf(state, 'definitely-not-here')).toThrow();
  });
});
