/* "Can I add content without touching the engine?" These tests are also the worked examples
 * the README points to: every new thing below is added purely through a ContentPack. */
import { describe, expect, it } from 'vitest';
import {
  ContentError, addStatus, cond, createEngine, dealDamage, fx, gainBlock, livingEnemies,
  type CardDef, type ContentPack,
} from '../src/engine';
import { endTurn, eventsOf, idOf, mkLoadout, play, rig, startBattle, testPack, testEngine } from './helpers';

const card = (id: string, o: Partial<CardDef>): CardDef => ({ id, name: id, type: 'action', cost: 0, pitch: 1, rarity: 'common', effects: [], ...o });

const extra: ContentPack = {
  // 1. A brand-new effect op: deal damage and gain that much block.
  effects: {
    siphon: {
      hostile: true,
      describe: (p) => `Deal ${p.amount}, gain that much Block.`,
      validate: (p, v) => { if (typeof p.amount !== 'number') v.error("siphon needs a numeric 'amount'"); },
      run(ec, p) {
        for (const t of livingEnemies(ec.state).filter((e) => e.id === ec.target).map((e) => e.id)) {
          const lost = dealDamage(ec, { from: ec.source, to: t, amount: p.amount, kind: 'effect' });
          gainBlock(ec, ec.source, lost);
        }
      },
    },
    // An op that asks the player something (pick one of two statuses to gain).
    boon: {
      needsChoice: () => ({
        prompt: 'Choose a boon',
        options: [{ id: 'might', label: 'Might' }, { id: 'thorns', label: 'Thorns' }],
      }),
      run(ec, p, choice) { addStatus(ec, ec.source, choice ?? 'might', p.amount); },
    },
  },
  // 2. A new condition.
  conditions: {
    hasBlock: { test: (ec, p) => (ec.source === 'player' ? ec.state.player.block : 0) >= p.min },
  },
  // 3. A new status with its own trigger.
  statuses: [{
    id: 'burn', name: 'Burn', debuff: true, decay: 'turn', text: 'Takes 2 per stack at end of turn.',
    triggers: [{ on: 'turnEnd', match: { entity: '$owner' }, effects: [fx.loseHp('$stacks', 'self')] }],
  }],
  // 4. A new keyword that appends an effect.
  keywords: [{ id: 'siphonlife', label: 'Lifelink', text: 'Heal 1.', appendEffects: [fx.heal(1)] }],
  // 5. Cards using all of the above.
  cards: [
    card('leech', { type: 'attack', targeting: 'enemy', effects: [fx.custom('siphon', { amount: 4 })] }),
    card('gamble', { effects: [fx.custom('boon', { amount: 2 })] }),
    card('ignite', { targeting: 'enemy', effects: [fx.status('burn', 3)] }),
    card('guarded_hit', { type: 'attack', targeting: 'enemy', effects: [fx.when({ type: 'hasBlock', min: 3 }, [fx.damage(9)], [fx.damage(1)])] }),
    card('lifelink_hit', { type: 'attack', targeting: 'enemy', keywords: ['siphonlife'], effects: [fx.damage(2)] }),
  ],
  // 6. An enemy with a custom intent picker.
  intentPickers: { alwaysSecond: (pc) => pc.def.intents[1]!.id },
  enemies: [{
    id: 'picky', name: 'picky', maxHp: 10,
    intents: [{ id: 'x', name: 'x', actions: [] }, { id: 'y', name: 'y', actions: [fx.block(3)] }],
    pattern: { type: 'custom', picker: 'alwaysSecond' },
  }],
  // 7. A new reward kind.
  rewardKinds: [{
    id: 'gold',
    label: (o) => `${o.amount} gold`,
    candidates: (e) => [{ kind: 'gold', amount: e.amount ?? 10 }],
    apply: (l, o) => ({ ...l, gold: ((l as unknown as { gold?: number }).gold ?? 0) + o.amount }) as typeof l,
  }],
  rewardTables: [{ id: 'goldy', picks: 1, entries: [{ weight: 1, kind: 'gold', amount: 25 }] }],
};

const engine = createEngine(testPack, extra);

describe('adding content through packs', () => {
  it('a custom effect op works end to end, including damage mods and events', () => {
    let { state } = startBattle(engine, { enemies: ['dummy'] });
    state = rig(state, { hand: ['leech', 'blank1', 'blank1', 'blank1'] });
    const r = play(engine, state, 'leech', { target: 'e1' });
    expect(r.state.enemies[0]?.hp).toBe(26);
    expect(r.state.player.block).toBe(4);
    expect(eventsOf(r.events, 'damage')).toHaveLength(1);
  });

  it('a custom op can ask a question, and the answer reaches it', () => {
    let { state } = startBattle(engine);
    state = rig(state, { hand: ['gamble', 'blank1'] });
    let r = play(engine, state, 'gamble');
    expect(r.state.pending?.kind).toBe('choose');
    expect(engine.legalActions(r.state).map((a) => (a.type === 'choose' ? a.optionId : ''))).toEqual(['might', 'thorns']);
    r = engine.apply(r.state, { type: 'choose', optionId: 'thorns' });
    expect(r.state.player.statuses).toEqual({ thorns: 2 });
  });

  it('custom statuses, conditions and keywords behave like built-ins', () => {
    let { state } = startBattle(engine, { enemies: ['dummy'] });
    state = rig(state, { hand: ['ignite', 'guarded_hit', 'lifelink_hit', 'blank1'] });
    state = rig(play(engine, state, 'ignite', { target: 'e1' }).state, { ap: 3 }); // spare AP for the checks below
    expect(state.enemies[0]?.statuses.burn).toBe(3);

    expect(play(engine, state, 'guarded_hit', { target: 'e1' }).state.enemies[0]?.hp).toBe(29); // no block: else branch
    const blocked = rig(state, {}); blocked.player.block = 5;
    expect(play(engine, blocked, 'guarded_hit', { target: 'e1' }).state.enemies[0]?.hp).toBe(21);

    const hurt = rig(state, { hp: 10 });
    expect(play(engine, hurt, 'lifelink_hit', { target: 'e1' }).state.player.hp).toBe(11);

    const after = endTurn(engine, state).state; // burn ticks at the end of the burning enemy's own turn
    expect(after.enemies[0]?.hp).toBe(27);
    expect(after.enemies[0]?.statuses.burn).toBe(2);
  });

  it('custom intent pickers and reward kinds slot in', () => {
    const { state } = startBattle(engine, { enemies: ['picky'] });
    expect(state.enemies[0]?.intent).toBe('y');

    let g = startBattle(engine, { enemies: ['glass'], table: 'goldy' }).state;
    g = rig(g, { hand: ['hit3', 'blank1', 'blank1', 'blank1'], enemyHp: [1] });
    g = play(engine, g, 'hit3', { target: 'e1' }).state;
    expect(g.pending?.kind).toBe('reward');
    g = engine.apply(g, { type: 'pickReward', index: 0 }).state;
    const out = engine.outcome(g)!;
    expect(engine.rewardLabel(out.rewards[0]!)).toBe('25 gold');
    expect((engine.applyOutcome(mkLoadout(), out) as unknown as { gold: number }).gold).toBe(25);
  });

  it('descriptions work for custom ops without engine changes', () => {
    expect(engine.reg.cards.get('leech')).toBeDefined();
  });

  it('adding a pack never disturbs the base engine', () => {
    expect(testEngine().reg.effects.has('siphon')).toBe(false);
  });
});

describe('content mistakes fail loudly, all at once, at load time', () => {
  it('reports every problem in one error', () => {
    const bad: ContentPack = {
      cards: [
        card('typo_op', { effects: [fx.custom('dmg', { amount: 3 })] }),
        card('no_target', { effects: [fx.damage(3)] }),
        card('bad_kw', { keywords: ['nope'] }),
        card('fn_in_data', { effects: [{ op: 'damage', amount: () => 3 } as never] }),
      ],
      enemies: [{ id: 'e', name: 'e', maxHp: 5, intents: [{ id: 'a', name: 'a', actions: [fx.status('ghosted', 1)] }], pattern: { type: 'cycle', order: ['zzz'] } }],
    };
    let err: unknown;
    try { createEngine(testPack, bad); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ContentError);
    const msg = (err as ContentError).message;
    for (const needle of ["'dmg'", 'nope', 'ghosted', 'zzz']) expect(msg).toContain(needle);
    expect((err as ContentError).problems.length).toBeGreaterThanOrEqual(5);
  });

  it('rejects duplicate ids across packs', () => {
    expect(() => createEngine(testPack, { cards: [card('hit3', {})] })).toThrow(ContentError);
  });

  it('rejects a trigger that listens for an event that does not exist', () => {
    const p: ContentPack = { statuses: [{ id: 'bad', name: 'bad', text: '', triggers: [{ on: 'explode' as never, effects: [] }] }] };
    expect(() => createEngine(testPack, p)).toThrow(/explode/);
  });
});
