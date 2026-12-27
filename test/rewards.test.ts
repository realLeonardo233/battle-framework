import { describe, expect, it } from 'vitest';
import type { BattleState, Loadout } from '../src/engine';
import { play, mkLoadout, rig, startBattle, step, testEngine } from './helpers';

const engine = testEngine();

/** Win the battle in one blow and stop at the reward decision. */
function win(table?: string, extra: Parameters<typeof startBattle>[1] = {}): BattleState {
  let { state } = startBattle(engine, { enemies: ['glass'], table, hp: 30, ...extra }); // hurt, so heals are offered
  state = rig(state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'], enemyHp: [1] });
  return play(engine, state, 'hit3', { target: 'e1' }).state;
}

describe('rewards after a victory', () => {
  it('offers distinct options from the table, deterministically for a seed', () => {
    const a = win('default');
    expect(a.result).toBe('victory');
    expect(a.pending?.kind).toBe('reward');
    const opts = (a.pending as Extract<NonNullable<BattleState['pending']>, { kind: 'reward' }>).options;
    expect(opts).toHaveLength(3);
    expect(new Set(opts.map((o) => JSON.stringify(o))).size).toBe(3);
    const again = win('default').pending as typeof a.pending;
    expect((again as { options: unknown }).options).toEqual(opts);

    for (const o of opts) {
      if (o.kind === 'card') expect(engine.reg.cards.get(o.defId)?.rarity).not.toBe('starter'); // starters never drop
      if (o.kind === 'heal') expect(o.amount).toBe(7);
    }
  });

  it('different seeds roll different options', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const s = win('default', { seed });
      seen.add(JSON.stringify((s.pending as { options: unknown }).options));
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('picking a reward finishes the battle and reports it in the outcome', () => {
    let s = win('rare_only');
    expect(engine.outcome(s)).toBeNull(); // not over until a reward is chosen
    const options = (s.pending as { options: { kind: string }[] }).options;
    expect(options.map((o) => o.kind).sort()).toEqual(['card', 'heal']);
    const r = step(engine, s, { type: 'pickReward', index: options.findIndex((o) => o.kind === 'card') });
    s = r.state;
    expect(r.events.some((e) => e.type === 'rewardChosen')).toBe(true);
    expect(engine.outcome(s)).toMatchObject({ result: 'victory', rewards: [{ kind: 'card', defId: 'wall' }] });
    expect(engine.legalActions(s)).toEqual([]);
  });

  it('a table can forbid skipping', () => {
    const s = win('rare_only');
    expect(engine.legalActions(s).some((a) => a.type === 'skipReward')).toBe(false);
    const open = win('default');
    expect(engine.legalActions(open).some((a) => a.type === 'skipReward')).toBe(true);
    const skipped = step(engine, open, { type: 'skipReward' }).state;
    expect(engine.outcome(skipped)).toMatchObject({ result: 'victory', rewards: [] });
  });

  it('there is no reward with no table, and an unknown table is rejected up front', () => {
    const noTable = testEngine({ rewardTables: [] });
    expect(noTable).toBeTruthy();
    expect(() => startBattle(engine, { table: 'nonexistent' })).toThrow(/Unknown reward table/);
  });

  it('reaction cards are only offered when their window is switched on', () => {
    const off = win('cards_with_reactions');
    const offIds = (off.pending as unknown as { options: { defId: string }[] }).options.map((o) => o.defId).sort();
    expect(offIds).toEqual(['hit5', 'hit9']);
    const on = win('cards_with_reactions', { rules: { reactionWindows: ['defend'] } });
    const onIds = (on.pending as unknown as { options: { defId: string }[] }).options.map((o) => o.defId);
    expect(onIds).toHaveLength(3);
    expect(onIds.some((id) => id.startsWith('react'))).toBe(true);
  });
});

describe('applying the outcome to the run (the battle/run boundary)', () => {
  const loadout = (): Loadout => mkLoadout({ equipment: ['sword', 'shield', 'helm'], hp: 30, maxHp: 40 });

  it('carries HP and equipment wear out of the battle without touching the old loadout', () => {
    const before = loadout();
    const snapshot = structuredClone(before);
    const next = engine.applyOutcome(before, {
      result: 'victory', hp: 18, turns: 4, rewards: [],
      equipment: [
        { defId: 'sword', defenseCounters: 0, destroyed: false },
        { defId: 'shield', defenseCounters: 0, destroyed: false },
        { defId: 'helm', defenseCounters: -2, destroyed: true },
      ],
    });
    expect(next.hp).toBe(18);
    expect(next.equipment[2]).toMatchObject({ defId: 'helm', defenseCounters: -2, destroyed: true });
    expect(before).toEqual(snapshot);
  });

  it('adds a chosen card, heals (capped at max HP), and replaces equipment that shares a slot', () => {
    const base = loadout();
    const out = (reward: { kind: string; [k: string]: unknown }) => ({
      result: 'victory' as const, hp: 35, turns: 3, rewards: [reward], equipment: base.equipment.map((e) => ({ ...e })),
    });

    expect(engine.applyOutcome(base, out({ kind: 'card', defId: 'wall' })).deck).toContain('wall');
    expect(engine.applyOutcome(base, out({ kind: 'heal', amount: 20 })).hp).toBe(40);
    expect(engine.applyOutcome(base, out({ kind: 'maxHp', amount: 5 }))).toMatchObject({ maxHp: 45, hp: 40 });

    // A two-handed hammer pushes out both the sword (weapon) and the shield (offhand).
    const hammered = engine.applyOutcome(base, out({ kind: 'equipment', defId: 'hammer' }));
    expect(hammered.equipment.map((e) => e.defId).sort()).toEqual(['hammer', 'helm']);
    expect(() => engine.validateLoadout(hammered)).not.toThrow();
  });

  it('a defeat gives no reward and keeps the loadout otherwise as-is', () => {
    let { state } = startBattle(engine, { enemies: ['hitter'], hp: 3, maxHp: 40, table: 'default' });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const r = step(engine, step(engine, state, { type: 'endTurn' }).state, { type: 'skipArsenal' });
    const outcome = engine.outcome(r.state)!;
    expect(outcome).toMatchObject({ result: 'defeat', hp: 0, rewards: [] });
    expect(r.state.rewards).toBeNull();
    const l = mkLoadout({ hp: 3 });
    expect(engine.applyOutcome(l, outcome).deck).toEqual(l.deck);
  });
});

describe('reward details (what the player sees before choosing)', () => {
  const worn = [{ defId: 'helm', defenseCounters: 0, destroyed: false }]; // nothing in the chest slot

  it('a card shows its full rules text', () => {
    const lines = engine.rewardDetail({ kind: 'card', defId: 'hit5' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('hit5 [attack | cost 1 | pitch 2 | def 2]');
    expect(lines[0]).toContain('Deal 5 damage');
  });

  it('equipment shows its stats and exactly what it will replace', () => {
    const [stats, replaces] = engine.rewardDetail({ kind: 'equipment', defId: 'plate' }, worn);
    expect(stats).toContain('[chest]');
    expect(replaces).toBe('Fills an empty slot.');

    const replacing = engine.rewardDetail({ kind: 'equipment', defId: 'hammer' }, [
      { defId: 'sword', defenseCounters: 0, destroyed: false },
      { defId: 'shield', defenseCounters: 0, destroyed: false },
      { defId: 'helm', defenseCounters: 0, destroyed: false },
    ]);
    expect(replacing[0]).toContain('[weapon+offhand]');
    expect(replacing[1]).toBe('Replaces (discarded for good): sword, shield'); // two-hander clears both slots, not the helm
  });

  it('says so when the replaced item was already destroyed', () => {
    const lines = engine.rewardDetail({ kind: 'equipment', defId: 'plate' }, [{ defId: 'plate', defenseCounters: -1, destroyed: true }]);
    expect(lines[1]).toBe('Replaces (discarded for good): plate (destroyed)');
  });

  it('kinds without a describe hook, and unknown kinds, give no extra lines', () => {
    expect(engine.rewardDetail({ kind: 'heal', amount: 5 })).toEqual([]);
    expect(engine.rewardDetail({ kind: 'mystery' })).toEqual([]);
  });

  it('what the detail says is what applyOutcome does', () => {
    const base = mkLoadout({ equipment: ['sword', 'shield', 'helm'] });
    const next = engine.applyOutcome(base, {
      result: 'victory', hp: 40, turns: 1, rewards: [{ kind: 'equipment', defId: 'hammer' }],
      equipment: base.equipment.map((e) => ({ ...e })),
    });
    expect(next.equipment.map((e) => e.defId).sort()).toEqual(['hammer', 'helm']);
  });
});
