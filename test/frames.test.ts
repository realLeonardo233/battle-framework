import { describe, expect, it } from 'vitest';
import { eventsOf, rig, startBattle, testEngine } from './helpers';

const engine = testEngine();

describe('frames (step-by-step playback data)', () => {
  it('are off by default', () => {
    const { state } = startBattle(engine);
    expect(engine.apply(state, { type: 'endTurn' }).frames).toBeUndefined();
  });

  it('give one board snapshot per event, in order', () => {
    const { state } = startBattle(engine, { enemies: ['hitter'] });
    const s = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const r = engine.apply(s, { type: 'endTurn' }, { frames: true });
    expect(r.frames).toHaveLength(r.events.length);
    r.frames!.forEach((f, i) => expect(f.event).toBe(r.events[i]));
  });

  it('do not change the result: same state and events with or without them', () => {
    const { state } = startBattle(engine, { enemies: ['hitter'], seed: 11 });
    const s = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const plain = engine.apply(s, { type: 'endTurn' });
    const framed = engine.apply(s, { type: 'endTurn' }, { frames: true });
    expect(framed.state).toEqual(plain.state);
    expect(framed.events).toEqual(plain.events);
  });

  it('show the board as it was at that moment: HP only drops when the damage event arrives', () => {
    const { state } = startBattle(engine, { enemies: ['hitter'] });
    const s = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const atArsenal = engine.apply(s, { type: 'endTurn' }).state; // blanks => asks about the arsenal first
    const { frames, state: end } = engine.apply(atArsenal, { type: 'skipArsenal' }, { frames: true }); // the enemy turn
    const dmg = frames!.findIndex((f) => f.event.type === 'damage' && f.event.to === 'player');
    expect(dmg).toBeGreaterThan(0);
    expect(frames![dmg - 1]!.state.player.hp).toBe(40); // just before the hit
    expect(frames![dmg]!.state.player.hp).toBe(34); // at the hit (6 damage)
    expect(frames![frames!.length - 1]!.state.player.hp).toBe(end.player.hp);
  });

  it('also record events that come from effects and triggers, not just the top level', () => {
    const { state } = startBattle(engine, { enemies: ['dummy'] });
    const s = rig(state, { hand: ['hit3', 'blank1'] });
    const r = engine.apply(s, { type: 'play', cardId: s.player.hand[0]!.id, targetId: 'e1' }, { frames: true });
    expect(eventsOf(r.events, 'damage')).toHaveLength(1);
    expect(r.frames).toHaveLength(r.events.length); // the damage event came from inside an effect
  });

  it('frames are plain JSON and independent copies (mutating one does not touch the result)', () => {
    const { state } = startBattle(engine);
    const r = engine.apply(state, { type: 'endTurn' }, { frames: true });
    const copy = JSON.parse(JSON.stringify(r.frames));
    expect(copy).toEqual(r.frames);
    r.frames![0]!.state.player.hp = 1;
    expect(r.state.player.hp).not.toBe(1);
  });
});
