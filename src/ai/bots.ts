/* Two tiny bots. They only ever call engine.legalActions(), exactly like a human UI would,
 * which is also how a future practice-mode opponent or an MCTS player would work.
 *
 *  randomBot  uniformly random legal actions (best for fuzzing: reaches odd states)
 *  greedyBot  simple heuristics: free/go-again plays first, defends only as much as needed
 */

import { cardDef, findCard, findEquipment, effectiveDefense } from '../engine/ops';
import type { Action, BattleOutcome, BattleState, Engine, GameEvent } from '../engine';

export type Bot = (engine: Engine, state: BattleState, rng: () => number) => Action;

const pick = <T>(xs: T[], rng: () => number): T => xs[Math.floor(rng() * xs.length)] as T;

export const randomBot: Bot = (engine, state, rng) => {
  const acts = engine.legalActions(state);
  switch (state.pending?.kind) {
    case 'main': {
      const moves = acts.filter((a) => a.type !== 'endTurn');
      if (moves.length === 0 || rng() < 0.12) return { type: 'endTurn' };
      return pick(moves, rng);
    }
    case 'defend': {
      if (rng() < 0.4) return { type: 'confirmDefense' };
      return pick(acts.filter((a) => a.type !== 'confirmDefense'), rng) ?? { type: 'confirmDefense' };
    }
    default:
      return pick(acts, rng);
  }
};

export const greedyBot: Bot = (engine, state, rng) => {
  const { reg } = engine;
  const acts = engine.legalActions(state);
  const p = state.player;

  const utility = (cardId: string): number => {
    const found = findCard(state, cardId);
    if (!found) return 0;
    const d = cardDef(reg, found.card.defId);
    return (d.defense ?? 0) + (d.type === 'attack' ? 2 : 1) + d.cost * 0.5;
  };

  switch (state.pending?.kind) {
    case 'main': {
      const incoming = state.enemies.some((e) => !e.dead && /attack/i.test(JSON.stringify(reg.enemies.get(e.defId)?.intents.find((i) => i.id === e.intent)?.actions)));
      let best: Action | null = null;
      let bestScore = 0;
      for (const a of acts) {
        let score = 0;
        if (a.type === 'play') {
          const d = cardDef(reg, (findCard(state, a.cardId) as NonNullable<ReturnType<typeof findCard>>).card.defId);
          if (d.type === 'reaction') continue;
          const dmg = d.effects.reduce((n, e) => n + (e.op === 'damage' && typeof e.amount === 'number' ? e.amount * (e.to === 'allEnemies' ? Math.max(1, state.enemies.filter((x) => !x.dead).length) : 1) : 0), 0);
          score = 1 + (d.type === 'attack' ? 2 : 0) + (d.keywords?.includes('goAgain') ? 3 : 0) + dmg * 0.35 - d.cost * 0.6;
          if (d.effects.some((e) => e.op === 'block')) score += incoming ? 1.5 : -1;
          if (a.targetId) {
            const t = state.enemies.find((e) => e.id === a.targetId);
            if (t) score += (1 - t.hp / t.maxHp) * 0.5; // finish weak targets
          }
        } else if (a.type === 'activate') {
          const q = findEquipment(state, a.equipmentId);
          const ab = q && reg.equipment.get(q.defId)?.abilities?.[a.index];
          const dmg = (ab?.effects ?? []).reduce((n, e) => n + (e.op === 'damage' && typeof e.amount === 'number' ? e.amount : 0), 0);
          score = 1.5 + dmg * 0.35 - (ab?.cost ?? 0) * 0.6;
        } else continue;
        if (score > bestScore) {
          bestScore = score;
          best = a;
        }
      }
      return best ?? { type: 'endTurn' };
    }

    case 'pay': {
      const pitches = acts.filter((a): a is Extract<Action, { type: 'pitch' }> => a.type === 'pitch');
      pitches.sort((a, b) => utility(a.cardId) - utility(b.cardId));
      return pitches[0] ?? acts[0]!;
    }

    case 'defend': {
      const combat = state.combat!;
      const defOf = (id: string): number => {
        const c = findCard(state, id);
        if (c) return cardDef(reg, c.card.defId).defense ?? 0;
        const q = findEquipment(state, id);
        return q ? effectiveDefense(reg, q) : 0;
      };
      const total = combat.bonusDefense + combat.selected.reduce((n, id) => n + defOf(id), 0);
      if (total >= combat.power) return { type: 'confirmDefense' };
      const toggles = acts.filter((a): a is Extract<Action, { type: 'toggleDefender' }> => a.type === 'toggleDefender' && !combat.selected.includes(a.id));
      // Cards first (they recycle), then equipment; biggest defense first.
      toggles.sort((a, b) => Number(!!findEquipment(state, a.id)) - Number(!!findEquipment(state, b.id)) || defOf(b.id) - defOf(a.id));
      return toggles[0] ?? { type: 'confirmDefense' };
    }

    case 'arsenal': {
      const sets = acts.filter((a): a is Extract<Action, { type: 'setArsenal' }> => a.type === 'setArsenal');
      if (sets.length === 0 || p.hand.length < 2) return { type: 'skipArsenal' };
      sets.sort((a, b) => utility(b.cardId) - utility(a.cardId));
      return sets[0] as Action;
    }

    case 'initiative':
      return { type: 'chooseInitiative', initiative: 'player' };

    case 'reward':
      return acts.find((a) => a.type === 'pickReward') ?? { type: 'skipReward' };

    default:
      return pick(acts, rng);
  }
};

export interface RunResult {
  state: BattleState;
  events: GameEvent[];
  steps: number;
  outcome: BattleOutcome | null;
}

/** Drive a battle to completion with a bot. `onStep` sees every action and its events. */
export function playToEnd(
  engine: Engine,
  start: BattleState,
  bot: Bot,
  rng: () => number,
  onStep?: (action: Action, events: GameEvent[], state: BattleState) => void,
  maxSteps = 5000,
): RunResult {
  let state = start;
  const all: GameEvent[] = [];
  let steps = 0;
  while (!engine.outcome(state)) {
    if (steps++ >= maxSteps) throw new Error(`playToEnd: exceeded ${maxSteps} steps (bot stuck?)`);
    const action = bot(engine, state, rng);
    const r = engine.apply(state, action);
    state = r.state;
    all.push(...r.events);
    onStep?.(action, r.events, state);
  }
  return { state, events: all, steps, outcome: engine.outcome(state) };
}
