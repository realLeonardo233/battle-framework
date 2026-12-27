import { describe, expect, it } from 'vitest';
import { IllegalActionError } from '../src/engine';
import { defIds, idOf, play, rig, startBattle, step, testEngine } from './helpers';

const engine = testEngine();

describe('effects that ask the player a question', () => {
  it('pauses mid-card, offers exactly the hand, then continues the effect list', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['discard1', 'hit3', 'hit5', 'blank1'], deck: ['blank2', 'blank3'] });
    let r = play(engine, state, 'discard1');
    expect(r.state.pending?.kind).toBe('choose');
    const options = engine.legalActions(r.state);
    expect(options.every((a) => a.type === 'choose')).toBe(true);
    expect(options).toHaveLength(3); // hit3, hit5, blank1 (discard1 itself is being played)
    expect(r.state.player.hand).toHaveLength(3); // the draw has NOT happened yet

    r = step(engine, r.state, { type: 'choose', optionId: idOf(r.state, 'hit5') });
    expect(r.state.pending?.kind).toBe('main');
    expect(defIds(r.state.player.graveyard).sort()).toEqual(['discard1', 'hit5']);
    expect(defIds(r.state.player.hand)).toEqual(['hit3', 'blank1', 'blank2']); // then drew 1
  });

  it('count 2 asks twice', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['discard2', 'hit3', 'hit5', 'blank1'] });
    let r = play(engine, state, 'discard2');
    r = step(engine, r.state, { type: 'choose', optionId: idOf(r.state, 'hit3') });
    expect(r.state.pending?.kind).toBe('choose');
    expect(engine.legalActions(r.state)).toHaveLength(2);
    r = step(engine, r.state, { type: 'choose', optionId: idOf(r.state, 'blank1') });
    expect(r.state.pending?.kind).toBe('main');
    expect(defIds(r.state.player.hand)).toEqual(['hit5']);
  });

  it('random discard does not ask', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['rdiscard', 'hit3', 'hit5', 'blank1'] });
    const r = play(engine, state, 'rdiscard');
    expect(r.state.pending?.kind).toBe('main');
    expect(r.state.player.hand).toHaveLength(2);
  });

  it('does not ask when there is nothing to choose', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['discard1'], deck: ['blank2'] });
    const r = play(engine, state, 'discard1');
    expect(r.state.pending?.kind).toBe('main');
    expect(defIds(r.state.player.hand)).toEqual(['blank2']);
  });

  it('rejects an answer that is not one of the options', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['discard1', 'hit3'] });
    const r = play(engine, state, 'discard1');
    expect(() => step(engine, r.state, { type: 'choose', optionId: 'c9999' })).toThrow(IllegalActionError);
  });
});
