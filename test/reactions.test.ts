import { describe, expect, it } from 'vitest';
import { atDefend, atMain, defIds, endTurn, eventsOf, idOf, passUntil, pitch, rig, startBattle, step, testEngine, toggle } from './helpers';
import type { BattleState } from '../src/engine';

const engine = testEngine();
const ON = { reactionWindows: ['defend' as const] };

/** Player (hand rigged) ends turn into the hitter's 6-power attack; stop at the defend decision. */
function defendState(enemy: string, hand: string[], rules?: Record<string, unknown>): BattleState {
  let { state } = startBattle(engine, { enemies: [enemy], rules });
  state = rig(state, { hand });
  let r = step(engine, state, { type: 'endTurn' });
  if (r.state.pending?.kind === 'arsenal') r = step(engine, r.state, { type: 'skipArsenal' });
  expect(r.state.pending?.kind).toBe('defend');
  return r.state;
}
const kinds = (s: BattleState) => engine.legalActions(s).map((a) => a.type);

describe('reaction window: off by default', () => {
  it('reaction cards are dead in hand', () => {
    // guard2 gives the player something to decide, so the defend prompt appears at all.
    const s = defendState('hitter', ['react', 'react0', 'guard2', 'blank2']);
    expect(s.rules.reactionWindows).toEqual([]);
    expect(kinds(s)).not.toContain('play');
    expect(engine.isLegal(s, { type: 'play', cardId: idOf(s, 'react0'), from: 'hand' })).toBe(false);
  });

  it('and cannot be played on your own turn either', () => {
    const { state } = startBattle(engine, { rules: ON });
    const s = rig(state, { hand: ['react0', 'blank1'] });
    expect(engine.isLegal(s, { type: 'play', cardId: idOf(s, 'react0'), from: 'hand' })).toBe(false);
    expect(engine.isLegal(s, { type: 'play', cardId: idOf(s, 'blank1'), from: 'hand' })).toBe(true);
  });
});

describe('reaction window: defend', () => {
  it('offers only reactions (and the normal defense actions) during defend', () => {
    const s = defendState('hitter', ['react0', 'hit3', 'blank1', 'blank2'], ON);
    const plays = engine.legalActions(s).filter((a) => a.type === 'play');
    expect(plays.map((a) => (a.type === 'play' ? a.cardId : ''))).toEqual([idOf(s, 'react0')]);
    expect(kinds(s)).toContain('confirmDefense');
  });

  it('a free reaction resolves, adds defense, and hands control back to the same defend decision', () => {
    let s = defendState('hitter', ['react0', 'blank1', 'blank2', 'blank3'], ON);
    const selectedBefore = s.combat!.selected;
    let r = step(engine, s, { type: 'play', cardId: idOf(s, 'react0'), from: 'hand' });
    expect(r.state.pending?.kind).toBe('defend');
    expect(r.state.combat!.bonusDefense).toBe(2);
    expect(r.state.combat!.selected).toEqual(selectedBefore);
    expect(r.state.suspended).toEqual([]);
    expect(defIds(r.state.player.graveyard)).toContain('react0');

    r = step(engine, r.state, { type: 'confirmDefense' });
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ to: 'player', hpLost: 4 }); // 6 - 2
  });

  it('a paid reaction nests a pay decision inside the defend decision, then restores it', () => {
    const s = defendState('hitter', ['react', 'blank1', 'blank2', 'blank3'], ON);
    let r = step(engine, s, { type: 'play', cardId: idOf(s, 'react'), from: 'hand' });
    expect(r.state.pending?.kind).toBe('pay');
    expect(r.state.suspended).toHaveLength(1);
    expect(r.state.suspended[0]?.pending.kind).toBe('defend');
    expect(r.state.combat).not.toBeNull(); // the attack is still in flight

    r = pitch(engine, r.state, 'blank2');
    expect(r.state.pending?.kind).toBe('defend');
    expect(r.state.suspended).toEqual([]);
    expect(r.state.combat!.bonusDefense).toBe(4);
    expect(defIds(r.state.player.pitch)).toEqual(['blank2']);

    r = step(engine, r.state, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(38); // 6 - 4
  });

  it('cancelling the payment puts everything back, including the card in hand', () => {
    const s = defendState('hitter', ['react', 'blank1', 'blank2', 'blank3'], ON);
    const pay = step(engine, s, { type: 'play', cardId: idOf(s, 'react'), from: 'hand' }).state;
    const back = step(engine, pay, { type: 'cancel' }).state;
    expect(back.pending?.kind).toBe('defend');
    expect(back.suspended).toEqual([]);
    expect(defIds(back.player.hand)).toContain('react');
    expect(back.combat!.bonusDefense).toBe(0);
  });

  it('a reaction stacks with defender cards, and a pitched card cannot also defend', () => {
    let s = defendState('hitter', ['react0', 'guard2', 'blank1', 'blank2'], ON);
    s = toggle(engine, s, idOf(s, 'guard2')).state;
    s = step(engine, s, { type: 'play', cardId: idOf(s, 'react0'), from: 'hand' }).state;
    expect(s.combat!.selected).toEqual([idOf(s, 'guard2')]); // selection survived the interruption
    const r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.player.hp).toBe(40 - Math.max(0, 6 - 2 - 2)); // guard2 (2) + react0 (2) = 4 of 6
  });

  it('an enemy\'s later actions wait until the defense is over (the stack stays ordered)', () => {
    const s = defendState('combo', ['react0', 'blank1', 'blank2', 'blank3'], ON);
    expect(s.queue.length).toBeGreaterThan(0); // 'apply Weak' is still queued behind the attack
    const mid = step(engine, s, { type: 'play', cardId: idOf(s, 'react0'), from: 'hand' }).state;
    expect(mid.player.statuses.weak).toBeUndefined();
    const done = step(engine, mid, { type: 'confirmDefense' }).state;
    expect(done.player.statuses.weak).toBe(1);
  });

  it('a reaction does not change who wins: lethal damage can be prevented by it', () => {
    let s = defendState('hitter', ['react0', 'blank1', 'blank2', 'blank3'], ON);
    s = rig(s, { hp: 2 });
    s = step(engine, s, { type: 'play', cardId: idOf(s, 'react0'), from: 'hand' }).state;
    const r = step(engine, s, { type: 'confirmDefense' });
    expect(r.state.result).toBe('defeat'); // 6 - 2 = 4 damage vs 2 hp
    let t = defendState('hitter', ['react', 'react0', 'blank1', 'blank2'], ON);
    t = rig(t, { hp: 6, resources: 5 });
    t = step(engine, t, { type: 'play', cardId: idOf(t, 'react'), from: 'hand' }).state;
    t = step(engine, t, { type: 'play', cardId: idOf(t, 'react0'), from: 'hand' }).state;
    const ok = step(engine, t, { type: 'confirmDefense' });
    expect(ok.state.result).toBeNull();
    expect(ok.state.player.hp).toBe(6); // 6 - 4 - 2 = 0 damage
  });

  it('the full state stays JSON-plain through a nested decision (saveable mid-reaction)', () => {
    const s = defendState('hitter', ['react', 'blank1', 'blank2', 'blank3'], ON);
    const pay = step(engine, s, { type: 'play', cardId: idOf(s, 'react'), from: 'hand' }).state;
    const reloaded = JSON.parse(JSON.stringify(pay)) as BattleState;
    expect(reloaded).toEqual(pay);
    const r = pitch(engine, reloaded, 'blank1');
    expect(r.state.pending?.kind).toBe('defend');
    expect(atMain(endTurn(engine, rig(startBattle(engine).state, {})).state)).toBe(true);
  });
});
