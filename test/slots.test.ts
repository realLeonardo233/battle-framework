import { describe, expect, it } from 'vitest';
import { fx, type RewardOption, type BattleState, type ContentPack, type EquipmentDef } from '../src/engine';
import { equipPlans, slotLabel } from '../src/engine';
import { defaultRules } from '../src/engine';
import { endTurn, mkLoadout, play, rig, startBattle, step, testEngine } from './helpers';

// Two weapon zones; one-handers fill one, a two-hander fills both, 'offhand' gear is capped at one.
const extra: ContentPack = {
  equipment: [
    { id: 'dagger', name: 'dagger', slots: ['weapon'], rarity: 'rare',
      abilities: [{ name: 'Stab', cost: 0, ap: 1, targeting: 'enemy', perTurn: 1, effects: [fx.damage(1)] }] },
    { id: 'buckler', name: 'buckler', slots: ['weapon'], subtype: 'offhand', defense: 1, rarity: 'common' },
  ] satisfies EquipmentDef[],
  rewardTables: [{ id: 'gear', picks: 2, allowSkip: true, entries: [{ weight: 1, kind: 'equipment', ids: ['dagger', 'shield'] }] }],
};
const engine = testEngine(extra);
const reg = engine.reg;
const worn = (...ids: string[]) => ids.map((defId) => ({ defId, defenseCounters: 0, destroyed: false }));
const def = (id: string) => reg.equipment.get(id)!;

describe('two weapon zones', () => {
  it('defaults: two weapon zones, one offhand', () => {
    expect(defaultRules.slots.filter((s) => s === 'weapon')).toHaveLength(2);
    expect(defaultRules.subtypeLimits).toEqual({ offhand: 1 });
  });

  it('allows two one-handers, or a one-hander and an offhand item', () => {
    expect(() => engine.validateLoadout(mkLoadout({ equipment: ['sword', 'dagger'] }))).not.toThrow();
    expect(() => engine.validateLoadout(mkLoadout({ equipment: ['sword', 'shield'] }))).not.toThrow();
  });

  it('rejects a third item in the weapon zones, a two-hander plus anything, and two offhand items', () => {
    expect(() => engine.validateLoadout(mkLoadout({ equipment: ['sword', 'dagger', 'shield'] }))).toThrow(/slot 'weapon' needs 3/);
    expect(() => engine.validateLoadout(mkLoadout({ equipment: ['hammer', 'sword'] }))).toThrow(/slot 'weapon' needs 3/);
    expect(() => engine.validateLoadout(mkLoadout({ equipment: ['shield', 'buckler'] }))).toThrow(/at most 1 'offhand'/);
  });

  it('each weapon has its own once-per-turn ability', () => {
    let { state } = startBattle(engine, { equipment: ['sword', 'dagger'], enemies: ['dummy'] });
    state = rig(state, { hand: ['blank1', 'blank1', 'blank1', 'blank1'] });
    const acts = () => engine.legalActions(state).filter((a) => a.type === 'activate');
    expect(acts()).toHaveLength(2);
    const first = acts()[0]!;
    state = step(engine, state, first).state;
    expect(acts()).toHaveLength(0); // 1 AP spent
    state = rig(state, { ap: 2 });
    const left = acts();
    expect(left).toHaveLength(1); // the other weapon is still available, the used one is not
    expect(JSON.stringify(left[0])).not.toBe(JSON.stringify(first));
  });

  it('labels zones and subtypes', () => {
    expect(slotLabel(def('sword'))).toBe('weapon');
    expect(slotLabel(def('hammer'))).toBe('weapon x2');
    expect(slotLabel(def('shield'))).toBe('weapon (offhand)');
  });
});

describe('what an item replaces', () => {
  const plans = (id: string, ...have: string[]) => equipPlans(reg, defaultRules, worn(...have), def(id));

  it('fits into a free zone without replacing anything', () => {
    expect(plans('dagger', 'sword')).toEqual([[]]);
    expect(plans('dagger')).toEqual([[]]);
  });
  it('a third one-hander makes you choose which of the two goes', () => {
    expect(plans('dagger', 'sword', 'shield').sort()).toEqual([['shield'], ['sword']]);
  });
  it('a second offhand item can only displace the first one', () => {
    expect(plans('buckler', 'sword', 'shield')).toEqual([['shield']]);
    expect(plans('buckler', 'shield')).toEqual([['shield']]);
  });
  it('a two-hander clears both zones, not the other slots', () => {
    expect(plans('hammer', 'sword', 'shield', 'helm')).toEqual([['sword', 'shield']]);
  });
  it('identical items are one choice, not two', () => {
    expect(plans('shield', 'sword', 'sword')).toEqual([['sword']]);
  });
  it('a destroyed item still takes up its zone until replaced', () => {
    const l = [...worn('sword'), { defId: 'dagger', defenseCounters: 0, destroyed: true }];
    expect(equipPlans(reg, defaultRules, l, def('shield'))).toHaveLength(2);
  });
  it('an item that can never fit offers nothing', () => {
    const one = { ...defaultRules, slots: ['head', 'chest', 'arms', 'legs', 'weapon'] };
    expect(equipPlans(reg, one, [], def('hammer'))).toEqual([]);
  });

  it('applyOutcome honours the chosen drop; default picks a workable plan', () => {
    const base = mkLoadout({ equipment: ['sword', 'shield', 'helm'] });
    const out = (reward: RewardOption) => ({ result: 'victory' as const, hp: 40, turns: 1, rewards: [reward], equipment: base.equipment.map((e) => ({ ...e })) });
    const keepSword = engine.applyOutcome(base, out({ kind: 'equipment', defId: 'dagger', drop: ['shield'] }));
    expect(keepSword.equipment.map((e) => e.defId).sort()).toEqual(['dagger', 'helm', 'sword']);
    const auto = engine.applyOutcome(base, out({ kind: 'equipment', defId: 'dagger' }));
    expect(() => engine.validateLoadout(auto)).not.toThrow();
    expect(auto.equipment.map((e) => e.defId)).toContain('dagger');
  });

  it('details: free zone, forced replacement, or your choice', () => {
    const lines = (id: string, ...have: string[]) => engine.rewardDetail({ kind: 'equipment', defId: id }, worn(...have)).slice(1);
    expect(lines('dagger', 'sword')).toEqual(['Fills an empty slot.']);
    expect(lines('buckler', 'shield')).toEqual(['Replaces (discarded for good): shield']);
    expect(lines('dagger', 'sword', 'shield')).toEqual(['You choose what it replaces.']);
  });
});

describe('equipment reward flow', () => {
  function win(equipment: string[]): BattleState {
    let { state } = startBattle(engine, { enemies: ['glass'], table: 'gear', equipment });
    state = rig(state, { hand: ['hit3', 'blank1', 'blank1', 'blank1'], enemyHp: [1] });
    return play(engine, state, 'hit3', { target: 'e1' }).state;
  }
  const rawOptions = (s: BattleState) => (s.pending as Extract<NonNullable<BattleState['pending']>, { kind: 'reward' }>).options;
  // Generation order is random; look at them by name.
  const options = (s: BattleState) => [...rawOptions(s)].sort((a, b) => String(a.defId).localeCompare(String(b.defId)) || String(a.drop).localeCompare(String(b.drop)));

  it('no choice needed: the option already says what it replaces and picking it finishes', () => {
    const s = win(['sword']); // a free weapon zone for both offered items
    expect(options(s)).toEqual([{ kind: 'equipment', defId: 'dagger', drop: [] }, { kind: 'equipment', defId: 'shield', drop: [] }]);
    const done = step(engine, s, { type: 'pickReward', index: rawOptions(s).findIndex((o) => o.defId === 'dagger') }).state;
    expect(engine.outcome(done)!.rewards).toEqual([{ kind: 'equipment', defId: 'dagger', drop: [] }]);
  });

  it('a real choice opens a follow-up screen, with Back', () => {
    const s = win(['sword', 'dagger']); // both zones full
    const pickShield = rawOptions(s).findIndex((o) => o.defId === 'shield');
    const drilled = step(engine, s, { type: 'pickReward', index: pickShield }).state;
    expect(options(drilled)).toEqual([
      { kind: 'equipment', defId: 'shield', drop: ['dagger'] },
      { kind: 'equipment', defId: 'shield', drop: ['sword'] },
    ]);
    expect(engine.rewardLabel(options(drilled)[0]!)).toBe('Equip: shield (replacing dagger)');
    const back = step(engine, drilled, { type: 'cancel' }).state;
    expect(rawOptions(back)).toEqual(rawOptions(s));
    const finished = step(engine, drilled, { type: 'pickReward', index: rawOptions(drilled).findIndex((o) => o.drop[0] === 'sword') }).state;
    const out = engine.outcome(finished)!;
    const next = engine.applyOutcome(mkLoadout({ equipment: ['sword', 'dagger'] }), out);
    expect(next.equipment.map((e) => e.defId).sort()).toEqual(['dagger', 'shield']);
    expect(() => engine.validateLoadout(next)).not.toThrow();
  });
});
void endTurn;
