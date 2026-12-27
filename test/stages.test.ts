import { describe, expect, it } from 'vitest';
import { ContentError, createEngine, type BattleState, type Loadout } from '../src/engine';
import { endTurn, mkLoadout, play, rig, startBattle, step, testEngine, testPack } from './helpers';

const engine = testEngine();
type RewardPending = Extract<NonNullable<BattleState['pending']>, { kind: 'reward' }>;
const pend = (s: BattleState) => s.pending as RewardPending;
const kinds = (s: BattleState) => pend(s).options.map((o) => o.kind);

/** Win in one blow (hurt: 30/40 HP) with a known deck, stopping at the first reward screen. */
function win(table: string, o: { hp?: number; deck?: string[] } = {}): BattleState {
  let { state } = startBattle(engine, { enemies: ['glass'], table, hp: o.hp ?? 30 });
  state = rig(state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'], deck: o.deck ?? ['sw2', 'sw3', 'blank1'], enemyHp: [1] });
  return play(engine, state, 'hit3', { target: 'e1' }).state;
}
const pick = (s: BattleState, i: number) => step(engine, s, { type: 'pickReward', index: i });

describe('reward stages', () => {
  it('shows screens in order, and numbers them', () => {
    let s = win('two_stage');
    expect(pend(s)).toMatchObject({ stage: 0, stages: 2, back: null });
    expect(pend(s).options).toEqual([{ kind: 'card', defId: 'sw2' }]);
    const r = pick(s, 0);
    expect(r.events.map((e) => e.type)).toEqual(['rewardChosen', 'rewardOffered']);
    s = r.state;
    expect(pend(s)).toMatchObject({ stage: 1, stages: 2 });
    expect(kinds(s)).toEqual(['heal', 'retune']);
    expect(engine.outcome(s)).toBeNull(); // not finished until the last screen
  });

  it('the last pick finishes the battle; the outcome lists every pick in order', () => {
    let s = pick(win('two_stage'), 0).state;
    s = pick(s, 0).state; // heal
    const out = engine.outcome(s)!;
    expect(out.rewards).toEqual([{ kind: 'card', defId: 'sw2' }, { kind: 'heal', amount: 10 }]);
    const next = engine.applyOutcome(mkLoadout({ hp: 30 }), out);
    expect(next.deck).toContain('sw2');
    expect(next.hp).toBe(40);
  });

  it('skipping a screen moves on; a no-skip screen has no skip action', () => {
    let s = win('two_stage');
    expect(engine.legalActions(s).some((a) => a.type === 'skipReward')).toBe(true);
    s = step(engine, s, { type: 'skipReward' }).state;
    expect(pend(s).stage).toBe(1);
    expect(engine.legalActions(s).some((a) => a.type === 'skipReward')).toBe(false);
    expect(() => step(engine, s, { type: 'skipReward' })).toThrow();
    expect(engine.outcome(pick(s, 0).state)!.rewards).toHaveLength(1); // only the stage-2 pick
  });

  it('later screens see earlier picks: a card just won can be retuned right away', () => {
    let s = win('two_stage', { deck: ['blank1'] }); // nothing retunable in the deck...
    expect(kinds(pick(s, 0).state)).toEqual(['heal', 'retune']); // ...until sw2 is picked on screen 1
    s = step(engine, s, { type: 'skipReward' }).state;
    expect(kinds(s)).toEqual(['heal']); // skipped the card: still nothing to retune
  });

  it('a screen with nothing to offer is skipped silently, and the battle ends if none are left', () => {
    const full = win('heal_max', { hp: 40 });
    expect(full.pending).toBeNull();
    expect(engine.outcome(full)).toMatchObject({ result: 'victory', rewards: [] });
  });

  it('is deterministic and saveable at every screen', () => {
    const a = win('two_stage');
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    expect(pick(a, 0).state).toEqual(pick(JSON.parse(JSON.stringify(a)), 0).state);
  });
});

describe('heal rewards', () => {
  it('percentOfMax: 25% of max HP, rounded up, never more than you are missing', () => {
    expect(pend(win('heal_max', { hp: 20 })).options).toEqual([{ kind: 'heal', amount: 10 }]);
    expect(pend(win('heal_max', { hp: 36 })).options).toEqual([{ kind: 'heal', amount: 4 }]);
  });

  it('percentOfLost: a share of the missing HP', () => {
    expect(pend(win('heal_lost', { hp: 20 })).options).toEqual([{ kind: 'heal', amount: 10 }]); // half of 20
    expect(pend(win('heal_lost', { hp: 31 })).options).toEqual([{ kind: 'heal', amount: 5 }]); // ceil(4.5)
  });

  it('the label says what you will actually get', () => {
    expect(engine.rewardLabel({ kind: 'heal', amount: 4 })).toBe('Heal 4 HP');
  });
});

describe('retune reward', () => {
  const toRetune = (deck?: string[]) => {
    const s = pick(win('two_stage', { deck }), 0).state;
    return pick(s, kinds(s).indexOf('retune'));
  };

  it('opens a screen of concrete moves: each card in the deck, one pitch step either way', () => {
    const r = toRetune(['sw2', 'sw3', 'blank1']); // deck also gains the sw2 won on screen 1
    const s = r.state;
    expect(pend(s).back).not.toBeNull();
    expect(pend(s).stage).toBe(1);
    expect(pend(s).options).toEqual([
      // sorted by card name then pitch; sw2 appears once even though the deck has two
      { kind: 'retune', from: 'sw2', to: 'sw1' },
      { kind: 'retune', from: 'sw2', to: 'sw3' },
      { kind: 'retune', from: 'sw3', to: 'sw2' },
    ]);
    expect(engine.legalActions(s).some((a) => a.type === 'cancel')).toBe(true);
    expect(engine.legalActions(s).some((a) => a.type === 'skipReward')).toBe(false);
  });

  it('Back returns to the previous screen unchanged', () => {
    const before = pick(win('two_stage'), 0).state;
    const drilled = pick(before, kinds(before).indexOf('retune')).state;
    const back = step(engine, drilled, { type: 'cancel' }).state;
    expect(back.pending).toEqual(before.pending);
  });

  it('picking a move changes exactly one copy of the card, and nothing else', () => {
    const r = toRetune(['sw2', 'sw3', 'blank1']);
    const done = pick(r.state, 0).state; // sw2 -> sw1
    const out = engine.outcome(done)!;
    expect(out.rewards).toEqual([{ kind: 'card', defId: 'sw2' }, { kind: 'retune', from: 'sw2', to: 'sw1' }]);

    const loadout: Loadout = mkLoadout({ deck: ['sw2', 'sw2', 'blank1'] });
    const next = engine.applyOutcome(loadout, out);
    expect([...next.deck].sort()).toEqual(['blank1', 'sw1', 'sw2', 'sw2']); // 2 old + 1 new card, then one sw2 -> sw1
    expect(loadout.deck).toEqual(['sw2', 'sw2', 'blank1']); // input untouched
  });

  it('a move only goes one step: pitch 1 and 3 are not neighbours', () => {
    const s = toRetune(['sw1', 'sw3']).state;
    const moves = pend(s).options.map((o) => `${o.from}>${o.to}`);
    expect(moves).not.toContain('sw1>sw3');
    expect(moves).not.toContain('sw3>sw1');
  });

  it('the follow-up screen cannot open another follow-up, and cards without a family are ignored', () => {
    const s = toRetune(['blank1', 'hit3']).state; // only the sw2 won on screen 1 is retunable
    expect(pend(s).options.every((o) => o.from === 'sw2')).toBe(true);
    const done = pick(s, 0).state;
    expect(done.pending).toBeNull();
  });

  it('works while a nested screen is saved and restored', () => {
    const s = toRetune().state;
    const reloaded = JSON.parse(JSON.stringify(s)) as BattleState;
    expect(step(engine, reloaded, { type: 'cancel' }).state.pending).toMatchObject({ back: null });
    expect(engine.outcome(pick(reloaded, 0).state)).not.toBeNull();
  });

  it('cards played, discarded or banished this battle still count as part of the deck', () => {
    let { state } = startBattle(engine, { enemies: ['glass'], table: 'two_stage', hp: 30 });
    state = rig(state, { hand: ['sw2', 'blank1'], deck: ['blank1'], enemyHp: [1], graveyard: ['sw3'] });
    state = play(engine, state, 'sw2', { target: 'e1' }).state; // sw2 is now in the graveyard, not the deck
    const s = pick(state, 0).state;
    const s2 = pick(s, kinds(s).indexOf('retune')).state;
    expect(pend(s2).options.map((o) => o.from)).toEqual(expect.arrayContaining(['sw2', 'sw3']));
  });
});

describe('reward table validation', () => {
  const bad = (table: object) => () => createEngine(testPack, { rewardTables: [table as never] });

  it('rejects mixing stages with the single-screen shorthand', () => {
    expect(bad({ id: 'x', picks: 1, entries: [{ weight: 1, kind: 'heal' }], stages: [{ picks: 1, entries: [{ weight: 1, kind: 'heal' }] }] })).toThrow(ContentError);
  });
  it('rejects empty stages, a missing pick count, and bad percentages', () => {
    expect(bad({ id: 'x', stages: [] })).toThrow(/at least one stage/);
    expect(bad({ id: 'x', stages: [{ entries: [{ weight: 1, kind: 'heal' }] }] })).toThrow(/picks must be/);
    expect(bad({ id: 'x', stages: [{ fixed: true, entries: [{ weight: 1, kind: 'heal', percentOfMax: 25 }] }] })).toThrow(/percentOfMax must be a number in \(0, 1\]/);
  });
  it('a fixed stage does not need a pick count', () => {
    expect(bad({ id: 'x', stages: [{ fixed: true, entries: [{ weight: 1, kind: 'heal' }] }] })).not.toThrow();
  });
});

describe('a defeat never reaches the reward screens', () => {
  it('and reports no rewards', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'], hp: 3, table: 'two_stage' });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const r = endTurn(engine, state).state;
    expect(engine.outcome(r)).toMatchObject({ result: 'defeat', rewards: [] });
  });
});
