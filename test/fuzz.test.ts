/* Property/fuzz tests on the REAL content: bots play every encounter and we check
 * invariants after every single action. Anything that breaks here is an engine bug. */
import { describe, expect, it } from 'vitest';
import { actionKey, makeRng, type Action, type BattleState } from '../src/engine';
import { createGameEngine, encounters, starterLoadout } from '../src/content';
import { greedyBot, playToEnd, randomBot, type Bot } from '../src/ai/bots';

const engine = createGameEngine();
const ZONES = ['deck', 'hand', 'graveyard', 'pitch', 'arsenal', 'banished', 'inPlay'] as const;

function checkInvariants(s: BattleState, deckSize: number, label: string): void {
  const ids = ZONES.flatMap((z) => s.player[z].map((c) => c.id));
  expect(ids.length, `${label}: card conservation`).toBe(deckSize);
  expect(new Set(ids).size, `${label}: unique card ids`).toBe(ids.length);
  expect(s.player.hp, `${label}: hp`).toBeGreaterThanOrEqual(0);
  expect(s.player.hp, `${label}: hp max`).toBeLessThanOrEqual(s.player.maxHp);
  for (const v of [s.player.ap, s.player.resources, s.player.block]) expect(v, label).toBeGreaterThanOrEqual(0);
  expect(s.player.arsenal.length, `${label}: arsenal size`).toBeLessThanOrEqual(s.rules.arsenalSize);
  for (const e of s.enemies) {
    expect(e.hp, label).toBeGreaterThanOrEqual(0);
    expect(e.hp, label).toBeLessThanOrEqual(e.maxHp);
    expect(e.block, label).toBeGreaterThanOrEqual(0);
    if (e.posture) {
      expect(e.posture.value, `${label}: posture`).toBeGreaterThanOrEqual(0);
      expect(e.posture.value, `${label}: posture cap`).toBeLessThanOrEqual(e.posture.max * (e.posture.boosted ? 8 : 1));
      if (e.posture.broken) expect(e.posture.value, `${label}: broken means empty`).toBe(0);
    }
    if (e.dead) expect(e.hp, label).toBe(0);
    for (const n of Object.values(e.statuses)) expect(n, label).toBeGreaterThan(0);
  }
  for (const n of Object.values(s.player.statuses)) expect(n, label).toBeGreaterThan(0);
  expect(s.suspended.length, label).toBeLessThanOrEqual(2);
  if (s.phase === 'done') expect(s.pending, label).toBeNull();
}

const bots: [string, Bot][] = [['random', randomBot], ['greedy', greedyBot]];

describe('fuzz: bots play every encounter', () => {
  for (const reactions of [false, true]) {
    for (const [botName, bot] of bots) {
      for (const [encId, enc] of Object.entries(encounters)) {
        it(`${botName} bot, ${encId}, reactions ${reactions ? 'on' : 'off'}`, () => {
          for (let seed = 1; seed <= 12; seed++) {
            const loadout = starterLoadout();
            if (reactions) loadout.deck.push('parry_2', 'parry_2');
            const setup = {
              seed, loadout, enemies: enc.enemies.map((defId) => ({ defId })), rewardTable: enc.rewardTable,
              rules: reactions ? { reactionWindows: ['defend' as const] } : undefined,
            };
            const start = engine.start(setup as never);
            const deckSize = loadout.deck.length;
            const tag = `seed ${seed}`;
            checkInvariants(start.state, deckSize, tag);

            const run = playToEnd(engine, start.state, bot, makeRng(seed * 7919), (action, events, state) => {
              checkInvariants(state, deckSize, `${tag} after ${action.type}`);
              for (const e of events) expect(typeof e.type).toBe('string');
              // State must survive a save/load at every single step.
              expect(JSON.parse(JSON.stringify(state))).toEqual(state);
            });

            expect(run.outcome, tag).not.toBeNull();
            // Replaying the same seed + same bot gives the identical battle.
            const again = playToEnd(engine, engine.start(setup as never).state, bot, makeRng(seed * 7919));
            expect(again.state).toEqual(run.state);
            expect(again.events).toEqual(run.events);
          }
        }, 30_000);
      }
    }
  }
});

describe('fuzz: the legal-action list is exactly what the engine accepts', () => {
  it('every listed action applies without mutating the input; a sample of unlisted ones throws', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const loadout = starterLoadout();
      loadout.deck.push('parry_2');
      const enc = encounters.ambush!;
      let state = engine.start({
        seed, loadout, enemies: enc.enemies.map((defId) => ({ defId })), rewardTable: enc.rewardTable,
        rules: { reactionWindows: ['defend'] },
      } as never).state;
      const rng = makeRng(seed);
      let guard = 0;
      while (!engine.outcome(state) && guard++ < 400) {
        const legal = engine.legalActions(state);
        expect(legal.length).toBeGreaterThan(0); // never stuck
        expect(new Set(legal.map(actionKey)).size).toBe(legal.length); // no duplicates
        const frozen = JSON.stringify(state);
        for (const a of legal) {
          expect(engine.isLegal(state, a)).toBe(true);
          expect(() => engine.apply(state, a)).not.toThrow();
        }
        expect(JSON.stringify(state)).toBe(frozen); // apply is pure

        const bogus: Action[] = [
          { type: 'pitch', cardId: 'nope' }, { type: 'choose', optionId: 'nope' },
          { type: 'pickReward', index: 99 }, { type: 'play', cardId: 'nope', targetId: 'e1' },
        ];
        for (const a of bogus) if (!legal.some((l) => actionKey(l) === actionKey(a))) expect(() => engine.apply(state, a)).toThrow();

        state = engine.apply(state, legal[Math.floor(rng() * legal.length)]!).state;
      }
      expect(engine.outcome(state)).not.toBeNull();
    }
  });

  it('nothing can be done after the battle ends', () => {
    const enc = encounters.dummy!;
    const start = engine.start({ seed: 1, loadout: starterLoadout(), enemies: enc.enemies.map((defId) => ({ defId })), rewardTable: enc.rewardTable } as never);
    const run = playToEnd(engine, start.state, greedyBot, makeRng(1));
    expect(engine.legalActions(run.state)).toEqual([]);
    expect(() => engine.apply(run.state, { type: 'endTurn' })).toThrow();
  });
});

describe('fuzz: the whole run loop (battle -> outcome -> next battle)', () => {
  it('HP and rewards carry from one battle to the next', () => {
    let loadout = starterLoadout();
    const deck0 = loadout.deck.length;
    let wins = 0;
    for (const id of ['dummy', 'goblin', 'goblin', 'dummy']) {
      const enc = encounters[id]!;
      engine.validateLoadout(loadout);
      const start = engine.start({ seed: 5 + wins, loadout, enemies: enc.enemies.map((defId) => ({ defId })), rewardTable: enc.rewardTable } as never);
      const run = playToEnd(engine, start.state, greedyBot, makeRng(3));
      const out = run.outcome!;
      if (out.result !== 'victory') break;
      wins++;
      const next = engine.applyOutcome(loadout, out);
      const healed = out.rewards.filter((r) => r.kind === 'heal').reduce((n, r) => n + (r.amount as number), 0);
      expect(next.hp).toBe(Math.min(next.maxHp, out.hp + healed));
      expect(next.deck.length).toBe(loadout.deck.length + out.rewards.filter((r) => r.kind === 'card').length);
      loadout = next;
    }
    expect(wins).toBeGreaterThanOrEqual(3);
    expect(loadout.deck.length).toBeGreaterThanOrEqual(deck0);
  });
});
