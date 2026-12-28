import { describe, expect, it } from 'vitest';
import { fx, guardPoints, intentLadder, type BattleState, type ContentPack, type EnemyDef, type IntentDef, type PostureDef } from '../src/engine';
import { endTurn, eventsOf, idOf, play, rig, startBattle, step, testEngine } from './helpers';

const idle: IntentDef = { id: 'idle', name: 'Idle', actions: [] };
const hit = (id: string, power: number, cost: number, fallback?: string): IntentDef => ({ id, name: id, actions: [fx.attack(power)], cost, ...(fallback ? { fallback } : {}) });
const mk = (id: string, posture: PostureDef, o: Partial<EnemyDef> = {}): EnemyDef => ({
  id, name: id, maxHp: 100,
  posture,
  intents: [hit('big', 10, Math.min(4, posture.max), 'mid'), hit('mid', 5, Math.min(2, posture.max), 'weak'), hit('weak', 1, 0), idle],
  pattern: { type: 'cycle', order: ['big'] },
  ...o,
});

const pack: ContentPack = {
  enemies: [
    mk('thrifty', { max: 6, absorb: 3, guard: 'thrifty' }),
    mk('greedy', { max: 5, absorb: 2, guard: 'greedy' }),
    mk('never', { max: 3, absorb: 3, guard: 'never' }),
    mk('picky', { max: 6, absorb: 3, guard: 'greedy', minHit: 5 }),
    mk('numb', { max: 4, absorb: 3, guard: 'never', flinch: 0 }),
    mk('fnguard', { max: 6, absorb: 1, guard: (g) => (g.damage > 2 ? 2 : 0) }),
    mk('tiny', { max: 2, absorb: 3, guard: 'never' }),
    mk('guardy', { max: 2, absorb: 3, guard: 'greedy' }),
    mk('recoverer', { max: 2, absorb: 3, guard: 'never', recovery: 'weak' }, { pattern: { type: 'cycle', order: ['big', 'mid'] } }),
    mk('healer', { max: 4, absorb: 3, guard: 'never' }, {
      intents: [{ id: 'mend', name: 'Mend', actions: [fx.gainPosture(2)] }, idle],
      pattern: { type: 'cycle', order: ['mend'] },
    }),
    { id: 'plain', name: 'plain', maxHp: 100, intents: [idle], pattern: { type: 'cycle', order: ['idle'] } },
  ],
  cards: [
    { id: 'zap', name: 'zap', type: 'attack', cost: 0, pitch: 1, targeting: 'enemy', effects: [fx.damage(2, { kind: 'effect' })] },
    { id: 'jolt', name: 'jolt', type: 'action', cost: 0, pitch: 1, targeting: 'enemy', effects: [fx.drainPosture(2)] },
  ],
};
const engine = testEngine(pack);
const E = 'e1';

const fresh = (enemy: string, hand: string[], o: { hp?: number; ap?: number } = {}): BattleState => {
  let { state } = startBattle(engine, { enemies: [enemy], rules: { apPerTurn: 9 } });
  state = rig(state, { hand, ap: o.ap ?? 9, resources: 9 });
  if (o.hp !== undefined) state.enemies[0]!.hp = o.hp;
  return state;
};
const posture = (s: BattleState) => s.enemies[0]!.posture!;
const hitWith = (s: BattleState, card: string) => play(engine, s, card, { target: E });

describe('flinch and guarding', () => {
  it('every damaging hit drains at least 1 Posture, even when the enemy does not guard', () => {
    let s = fresh('never', ['hit3', 'hit3']);
    const r = hitWith(s, 'hit3');
    expect(posture(r.state).value).toBe(2);
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ hpLost: 3, guarded: 0 });
    s = hitWith(r.state, 'hit3').state;
    expect(posture(s).value).toBe(1);
  });

  it('a guarding enemy spends points, each absorbing `absorb` damage', () => {
    const r = hitWith(fresh('greedy', ['hit3']), 'hit3'); // 3 damage, absorb 2 per point: 2 points cover it
    expect(posture(r.state).value).toBe(3);
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ amount: 3, guarded: 3, hpLost: 0 });
    expect(eventsOf(r.events, 'posture')[0]).toMatchObject({ delta: -2, reason: 'hit', guarded: 3 });
  });

  it('flinch is the minimum, not an extra: guarding 1 point still drains 1 in total', () => {
    const s = fresh('greedy', ['hit3']);
    s.enemies[0]!.posture!.value = 5;
    const small = guardPoints(engine.reg.enemies.get('greedy')!.posture!, { posture: 5, hp: 100, keep: 0, damage: 2 });
    expect(small).toBe(1);
    const r = hitWith(rig(s, { hand: ['chain'] }), 'chain'); // 1 damage -> 1 point
    expect(posture(r.state).value).toBe(4);
  });

  it('thrifty never spends below what its best move needs, then trades down as it loses Posture', () => {
    // max 6, planned 'big' costs 4: it may spend only 2, so a 9 hit is only partly guarded
    let r = hitWith(fresh('thrifty', ['hit9', 'hit3', 'hit3']), 'hit9');
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ guarded: 6, hpLost: 3 });
    expect(posture(r.state).value).toBe(4);
    // exactly at its cost: no spare Posture, so just the flinch
    r = hitWith(r.state, 'hit3');
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ guarded: 0, hpLost: 3 });
    expect(posture(r.state).value).toBe(3); // now only 'mid' (2) is affordable, so 1 point is spare
    r = hitWith(r.state, 'hit3');
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ guarded: 3, hpLost: 0 });
    expect(posture(r.state).value).toBe(2);
  });

  it('there is no survival instinct: a guard policy is followed even when the hit would kill', () => {
    const r = hitWith(fresh('thrifty', ['hit5'], { hp: 4 }), 'hit5'); // spare Posture is 2
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ guarded: 5, hpLost: 0 }); // 2 points x 3 absorb covers the 5
    const dead = hitWith(fresh('thrifty', ['hit9'], { hp: 4 }), 'hit9'); // 9 damage: only 6 absorbed, 3 gets through
    expect(eventsOf(dead.events, 'damage')[0]).toMatchObject({ guarded: 6, hpLost: 3 });
    expect(dead.state.enemies[0]!.dead).toBe(false);
    const never = hitWith(fresh('never', ['hit5'], { hp: 4 }), 'hit5');
    expect(never.state.enemies[0]!.dead).toBe(true);
  });

  it('minHit: small hits are shrugged off without guarding', () => {
    expect(eventsOf(hitWith(fresh('picky', ['hit3']), 'hit3').events, 'damage')[0]).toMatchObject({ guarded: 0, hpLost: 3 });
    expect(eventsOf(hitWith(fresh('picky', ['hit5']), 'hit5').events, 'damage')[0]).toMatchObject({ guarded: 5, hpLost: 0 });

  });

  it('a function guard decides the points', () => {
    const r = hitWith(fresh('fnguard', ['hit3']), 'hit3');
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ guarded: 2, hpLost: 1 });
    expect(posture(r.state).value).toBe(4);
  });

  it('flinch can be set to 0 for an enemy that cannot be shaken', () => {
    const r = hitWith(fresh('numb', ['hit3']), 'hit3');
    expect(posture(r.state).value).toBe(4);
  });

  it('block is used first, and a fully blocked hit still flinches', () => {
    const s = fresh('greedy', ['hit3']);
    s.enemies[0]!.block = 10;
    const r = hitWith(s, 'hit3');
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ blocked: 3, guarded: 0, hpLost: 0 });
    expect(posture(r.state).value).toBe(4);
  });

  it('only direct attacks shake an enemy: effect damage (poison and the like) does not', () => {
    const r = hitWith(fresh('never', ['zap']), 'zap');
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ kind: 'effect', hpLost: 2 });
    expect(posture(r.state).value).toBe(3);
  });

  it('every enemy hit by an area attack flinches on its own', () => {
    let { state } = startBattle(engine, { enemies: ['never', 'greedy'], rules: { apPerTurn: 9 } });
    state = rig(state, { hand: ['aoe'], ap: 9 });
    const r = play(engine, state, 'aoe');
    expect(r.state.enemies.map((e) => e.posture!.value)).toEqual([2, 3]); // never: -1; greedy: 4 dmg = 2 points
  });

  it('enemies without a PostureDef are untouched', () => {
    const r = hitWith(fresh('plain', ['hit3']), 'hit3');
    expect(r.state.enemies[0]!.posture).toBeNull();
    expect(eventsOf(r.events, 'posture')).toHaveLength(0);
  });
});

describe('the ladder', () => {
  it('shows the planned intent and everything below it, marking what it can afford and what it would do now', () => {
    let s = fresh('thrifty', []);
    const rungs = () => intentLadder(engine.reg, s.enemies[0]!).map((r) => `${r.intent.id}${r.current ? '*' : ''}${r.affordable ? '' : '!'}`);
    expect(rungs()).toEqual(['big*', 'mid', 'weak']);
    s.enemies[0]!.posture!.value = 3;
    expect(rungs()).toEqual(['big!', 'mid*', 'weak']);
    s.enemies[0]!.posture!.value = 1;
    expect(rungs()).toEqual(['big!', 'mid!', 'weak*']);
  });

  it('an enemy with too little Posture falls back to the rung it can pay for', () => {
    let s = fresh('never', ['hit3', 'hit3']); // never: max 3, 'big' costs 3, 'mid' costs 2
    expect(intentLadder(engine.reg, s.enemies[0]!).find((r) => r.current)?.intent.id).toBe('big'); // affordable at full
    s = hitWith(hitWith(s, 'hit3').state, 'hit3').state; // posture 1
    const r = endTurn(engine, s);
    expect(eventsOf(r.events, 'intentDowngraded')).toEqual([{ type: 'intentDowngraded', enemy: E, from: 'big', to: 'weak' }]);
    expect(eventsOf(r.events, 'attackDeclared')[0]).toMatchObject({ power: 1 });
  });

  it('a full-Posture enemy does its planned move', () => {
    const r = endTurn(engine, fresh('thrifty', ['blank1']));
    expect(eventsOf(r.events, 'intentDowngraded')).toHaveLength(0);
    expect(eventsOf(r.events, 'attackDeclared')[0]).toMatchObject({ power: 10 });
  });

  it('Posture refills at the end of the enemy turn', () => {
    let s = fresh('thrifty', ['hit3', 'hit3']);
    s = hitWith(s, 'hit3').state;
    expect(posture(s).value).toBeLessThan(6);
    s = endTurn(engine, s).state; // (blocked here by an empty hand: just take the hit)
    if (s.pending?.kind === 'defend') s = step(engine, s, { type: 'confirmDefense' }).state;
    expect(posture(s).value).toBe(6);
  });
});

describe('breaking', () => {
  const breakIt = (enemy: string, hand: string[]) => {
    let s = fresh(enemy, hand);
    const events: ReturnType<typeof hitWith>['events'] = [];
    for (const c of hand) {
      const r = hitWith(s, c);
      s = r.state;
      events.push(...r.events);
    }
    return { s, events };
  };

  it('reaching 0 breaks the enemy at once and the rest of the turn is unguarded', () => {
    const { s, events } = breakIt('tiny', ['hit3', 'hit3', 'hit3']);
    expect(eventsOf(events, 'postureBroken')).toEqual([{ type: 'postureBroken', entity: E }]);
    expect(posture(s)).toMatchObject({ value: 0, broken: true });
    expect(eventsOf(events, 'posture')).toHaveLength(2); // the third hit has nothing left to drain
  });

  it('a broken enemy loses its intent but the turn still happens, and the cycle moves on', () => {
    const { s } = breakIt('tiny', ['hit3', 'hit3']);
    const before = s.enemies[0]!.intentHistory.length;
    const r = endTurn(engine, s);
    expect(eventsOf(r.events, 'intentSkipped')).toEqual([{ type: 'intentSkipped', enemy: E, intent: 'big' }]);
    expect(eventsOf(r.events, 'enemyActs')).toHaveLength(0);
    expect(eventsOf(r.events, 'attackDeclared')).toHaveLength(0);
    expect(eventsOf(r.events, 'turnStart').map((e) => e.side)).toContain('enemy');
    expect(eventsOf(r.events, 'turnEnd').some((e) => e.entity === E)).toBe(true);
    expect(r.state.enemies[0]!.intentHistory.length).toBe(before + 1); // the next intent was picked as usual
    expect(r.state.player.hp).toBe(r.state.player.maxHp);
  });

  it("the enemy's own block still expires on its skipped turn", () => {
    const { s } = breakIt('tiny', ['hit3', 'hit3']);
    s.enemies[0]!.block = 8;
    expect(endTurn(engine, s).state.enemies[0]!.block).toBe(0);
  });

  it('after a break Posture refills to max but is locked for the player turn', () => {
    const { s } = breakIt('tiny', ['hit3', 'hit3']);
    const r = endTurn(engine, s);
    expect(posture(r.state)).toMatchObject({ value: 2, max: 2, locked: true, broken: false });
    expect(eventsOf(r.events, 'posture').at(-1)).toMatchObject({ reason: 'recover', value: 2 });
  });

  it('while locked, hits neither drain nor get guarded, and drainPosture does nothing', () => {
    let { s } = breakIt('guardy', ['hit3', 'hit3']);
    s = endTurn(engine, s).state;
    s = rig(s, { hand: ['hit5', 'jolt'], ap: 9, resources: 9 });
    const r = hitWith(s, 'hit5');
    expect(eventsOf(r.events, 'damage')[0]).toMatchObject({ guarded: 0, hpLost: 5 });
    expect(eventsOf(r.events, 'posture')).toHaveLength(0);
    const j = play(engine, r.state, 'jolt', { target: E });
    expect(posture(j.state)).toMatchObject({ value: 2, broken: false });
  });

  it('the lock lifts when the enemy turn begins, and the next refill is normal', () => {
    let { s } = breakIt('tiny', ['hit3', 'hit3']);
    s = endTurn(engine, s).state;
    expect(posture(s).locked).toBe(true);
    const r = endTurn(engine, s);
    expect(posture(r.state)).toMatchObject({ locked: false, value: 2 });
    expect(eventsOf(r.events, 'intentSkipped')).toHaveLength(0);
  });

  it("the first move after a break is the enemy's recovery intent, and the pattern carries on", () => {
    let { s } = breakIt('recoverer', ['hit3', 'hit3']);
    const hist = s.enemies[0]!.intentHistory.length;
    s = endTurn(engine, s).state;
    expect(s.enemies[0]!.intent).toBe('weak');
    expect(s.enemies[0]!.intentHistory.length).toBe(hist); // the recovery move is not part of the cycle
    const r = endTurn(engine, s);
    expect(eventsOf(r.events, 'enemyActs')[0]).toMatchObject({ intent: 'weak' });
    expect(r.state.enemies[0]!.intent).toBe('mid'); // the broken 'big' was lost, the cycle moved on
  });

  it('breaking it again is possible once the lock is over', () => {
    let { s } = breakIt('tiny', ['hit3', 'hit3']);
    s = endTurn(engine, s).state;
    s = endTurn(engine, s).state; // recovery turn passes
    s = rig(s, { hand: ['hit3', 'hit3'], ap: 9 });
    s = hitWith(hitWith(s, 'hit3').state, 'hit3').state;
    expect(posture(s)).toMatchObject({ value: 0, broken: true });
  });

  it('a break that is not completed leaves nothing behind', () => {
    const s = fresh('thrifty', ['hit3']);
    const r = endTurn(engine, hitWith(s, 'hit3').state);
    expect(posture(r.state)).toMatchObject({ broken: false, locked: false });
  });
});

describe('posture effects', () => {
  it('drainPosture knocks Posture off, and can break an enemy by itself', () => {
    let s = fresh('tiny', ['jolt']);
    const r = play(engine, s, 'jolt', { target: E });
    expect(posture(r.state)).toMatchObject({ value: 0, broken: true });
    expect(eventsOf(r.events, 'posture')[0]).toMatchObject({ reason: 'drain', delta: -2 });
  });

  it('an intent can give Posture back to its enemy (capped at max)', () => {
    let s = fresh('healer', ['hit3', 'hit3']);
    s = hitWith(hitWith(s, 'hit3').state, 'hit3').state; // 4 -> 2
    const r = endTurn(engine, s);
    expect(eventsOf(r.events, 'posture').find((e) => e.reason === 'regain')).toMatchObject({ delta: 2, value: 4 });
  });
});

describe('definitions are validated', () => {
  const bad = (e: EnemyDef) => () => testEngine({ enemies: [e] });
  it('rejects cost without a fallback, a looping ladder, a ladder that never reaches 0, an unknown fallback', () => {
    expect(bad(mk('x', { max: 3, absorb: 1, guard: 'never' }, { intents: [hit('a', 1, 2), idle] }))).toThrow(/needs a 'fallback'/);
    expect(bad(mk('x', { max: 3, absorb: 1, guard: 'never' }, { intents: [hit('a', 1, 2, 'b'), hit('b', 1, 1, 'a')], pattern: { type: 'cycle', order: ['a'] } }))).toThrow(/loops/);
    expect(bad(mk('x', { max: 3, absorb: 1, guard: 'never' }, { intents: [hit('a', 1, 2, 'b'), hit('b', 1, 1)], pattern: { type: 'cycle', order: ['a'] } }))).toThrow(/cost 0/);
    expect(bad(mk('x', { max: 3, absorb: 1, guard: 'never' }, { intents: [hit('a', 1, 1, 'zzz'), idle], pattern: { type: 'cycle', order: ['a'] } }))).toThrow(/unknown intent 'zzz'/);
  });
  it('rejects costs on an enemy with no Posture, and costs beyond anything it could have', () => {
    expect(bad({ id: 'x', name: 'x', maxHp: 5, intents: [hit('a', 1, 1, 'i'), { ...idle, id: 'i' }], pattern: { type: 'cycle', order: ['a'] } })).toThrow(/only work on an enemy with 'posture'/);
    expect(bad(mk('x', { max: 2, absorb: 1, guard: 'never' }, { intents: [hit('a', 1, 9, 'i'), { ...idle, id: 'i' }], pattern: { type: 'cycle', order: ['a'] } }))).toThrow(/more than the enemy can ever have/);
  });
  it('rejects bad posture numbers', () => {
    expect(bad(mk('x', { max: 0, absorb: 1, guard: 'never' }))).toThrow(/posture.max/);
    expect(bad(mk('x', { max: 3, absorb: 0, guard: 'never' }))).toThrow(/posture.absorb/);
    expect(bad(mk('x', { max: 3, absorb: 1, guard: 'sometimes' as never }))).toThrow(/posture.guard/);
  });
});

void idOf;
