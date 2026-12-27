import { describe, expect, it } from 'vitest';
import { defIds, endTurn, idOf, passUntil, atMain, pitch, play, rig, startBattle, step, testEngine } from './helpers';

const engine = testEngine();

describe('arsenal', () => {
  it('asks at end of turn when there is a free slot and a card to put there', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit3', 'blank1', 'blank2', 'blank3'] });
    const r = step(engine, state, { type: 'endTurn' });
    expect(r.state.pending?.kind).toBe('arsenal');
    const kinds = engine.legalActions(r.state).map((a) => a.type);
    expect(kinds.filter((k) => k === 'setArsenal')).toHaveLength(4);
    expect(kinds).toContain('skipArsenal');
  });

  it('keeps the chosen card between turns and out of the hand', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['hit3', 'blank1', 'blank2', 'blank3'], deck: ['blank1', 'blank1', 'blank1'] });
    let r = step(engine, state, { type: 'endTurn' });
    r = step(engine, r.state, { type: 'setArsenal', cardId: idOf(r.state, 'hit3') });
    const next = passUntil(engine, r.state, atMain).state;
    expect(defIds(next.player.arsenal)).toEqual(['hit3']);
    expect(defIds(next.player.hand)).not.toContain('hit3');
    expect(next.player.hand).toHaveLength(4); // drew a replacement
  });

  it('does not ask when the arsenal is full, or the hand is empty', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'], arsenal: ['hit3'] });
    expect(step(engine, state, { type: 'endTurn' }).state.pending?.kind).toBe('main'); // straight through to next turn

    state = rig(state, { hand: [], arsenal: [], deck: [] });
    expect(step(engine, state, { type: 'endTurn' }).state.pending?.kind).not.toBe('arsenal');
  });

  it('can be played from the arsenal, paying with cards from hand', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['blank3', 'blank1'], arsenal: ['hit5'] });
    const id = idOf(state, 'hit5', 'arsenal');
    expect(engine.isLegal(state, { type: 'play', cardId: id, from: 'arsenal', targetId: 'e1' })).toBe(true);
    expect(engine.isLegal(state, { type: 'play', cardId: id, from: 'hand', targetId: 'e1' })).toBe(false);

    let r = play(engine, state, 'hit5', { from: 'arsenal', target: 'e1' });
    expect(r.state.pending?.kind).toBe('pay'); // cost 1, nothing floating
    r = pitch(engine, r.state, 'blank3');
    expect(r.state.enemies[0]?.hp).toBe(25);
    expect(r.state.player.arsenal).toHaveLength(0);
    expect(defIds(r.state.player.graveyard)).toEqual(['hit5']);
  });

  it('respects a larger arsenal size', () => {
    let { state } = startBattle(engine, { rules: { arsenalSize: 2 } });
    state = rig(state, { hand: ['hit3', 'blank1', 'blank2', 'blank3'], arsenal: ['hit5'] });
    const r = step(engine, state, { type: 'endTurn' });
    expect(r.state.pending?.kind).toBe('arsenal'); // 1 of 2 used
  });

  it('turns the whole thing off with arsenalSize 0', () => {
    let { state } = startBattle(engine, { rules: { arsenalSize: 0 } });
    state = rig(state, { hand: ['hit3', 'blank1', 'blank2', 'blank3'] });
    expect(endTurn(engine, state).state.pending?.kind).toBe('main');
    expect(step(engine, state, { type: 'endTurn' }).state.pending?.kind).toBe('main');
  });
});
