/* =============================================================================
 * battle.ts: the battle state machine.
 *
 * Mental model
 * ------------
 *  - `state.queue` is a STACK of pending effects (end of array = top).
 *  - `state.pending` is the one decision the engine is waiting on (or null).
 *  - `state.phase` is the turn structure (player turn -> enemy turn -> ...).
 *
 * settle() is the only loop. It repeats:
 *    pending?            -> stop and wait for the player's action
 *    effect on the stack -> run the top one
 *    otherwise           -> advance() the phase machine one step
 *
 * Players act through applyAction(): the action is validated against
 * legalActions(), applied to a CLONE of the state, then settle() runs until the
 * next decision. The result is (newState, events). Nothing is mutated in place.
 * ============================================================================= */

import { defenseCandidates, resolveCombat } from './combat';
import {
  apCostOf,
  cardDef,
  decayStatusesAtEndOf,
  destinationAfterPlay,
  drawCards,
  effectsOfCard,
  emit,
  evalCondition,
  findCard,
  findEquipment,
  gainAP,
  gainResources,
  isAlive,
  livingEnemies,
  makeEffectCtx,
  moveCard,
  newId,
  pushEffects,
} from './ops';
import { nextRandom, shuffleInPlace, weightedIndex } from './rng';
import { effectiveIntentId } from './posture';
import { fitProblems } from './slots';
import { expandReward, generateStage, tableStages } from './rewards';
import {
  type EquipmentDef,
  IllegalActionError,
  PLAYER,
  defaultRules,
  type AbilityDef,
  type Action,
  type ApplyOptions,
  type BattleOutcome,
  type BattleSetup,
  type BattleState,
  type CardDef,
  type CardInstance,
  type Ctx,
  type EnemyState,
  type EntityId,
  type EquipmentInstance,
  type GameEvent,
  type Loadout,
  type Pending,
  type PlayRef,
  type ReactionWindow,
  type Registry,
  type RewardOption,
  type Rules,
  type StepResult,
} from './types';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export function validateLoadout(reg: Registry, l: Loadout, rules: Rules): void {
  const errs: string[] = [];
  if (!(l.maxHp > 0)) errs.push('maxHp must be > 0');
  if (!(l.hp > 0) || l.hp > l.maxHp) errs.push('hp must be between 1 and maxHp');
  if (!(l.handSize >= 0)) errs.push('handSize must be >= 0');
  for (const id of l.deck) if (!reg.cards.has(id)) errs.push(`unknown card '${id}' in deck`);
  const worn: EquipmentDef[] = [];
  for (const eq of l.equipment) {
    const def = reg.equipment.get(eq.defId);
    if (!def) {
      errs.push(`unknown equipment '${eq.defId}'`);
      continue;
    }
    if (eq.destroyed) continue;
    worn.push(def);
  }
  errs.push(...fitProblems(worn, rules));
  if (errs.length) throw new Error(`Invalid loadout:\n - ${errs.join('\n - ')}`);
}

export function createBattle(reg: Registry, setup: BattleSetup): StepResult {
  const rules: Rules = { ...defaultRules, ...setup.rules };
  validateLoadout(reg, setup.loadout, rules);
  const rewardTable = setup.rewardTable ?? 'default';
  if (setup.rewardTable && !reg.rewardTables.has(setup.rewardTable)) throw new Error(`Unknown reward table '${setup.rewardTable}'`);

  const l = setup.loadout;
  const state: BattleState = {
    version: 1,
    seed: setup.seed,
    rng: setup.seed | 0,
    nextId: 1,
    turn: 1,
    phase: 'start',
    initiative: setup.initiative === 'choose' ? null : (setup.initiative ?? 'player'),
    opening: false,
    enemyIdx: 0,
    rules,
    rewardTable,
    player: {
      id: PLAYER,
      hp: l.hp,
      maxHp: l.maxHp,
      block: 0,
      statuses: {},
      deck: [],
      hand: [],
      graveyard: [],
      pitch: [],
      arsenal: [],
      banished: [],
      inPlay: [],
      equipment: [],
      ap: 0,
      resources: 0,
      handSize: l.handSize,
      turn: { cardsPlayed: 0, attacksPlayed: 0, abilityUses: {} },
    },
    enemies: [],
    queue: [],
    pending: null,
    suspended: [],
    combat: null,
    result: null,
    endReason: null,
    rewards: null,
  };

  state.player.deck = shuffleInPlace(
    state,
    l.deck.map((defId): CardInstance => ({ id: newId(state, 'c'), defId })),
  );
  state.player.equipment = l.equipment.map(
    (e): EquipmentInstance => ({ id: newId(state, 'q'), defId: e.defId, defenseCounters: e.defenseCounters, destroyed: e.destroyed }),
  );
  setup.enemies.forEach((spawn, i) => {
    const o = typeof spawn === 'string' ? { defId: spawn } : spawn;
    const def = reg.enemies.get(o.defId);
    if (!def) throw new Error(`Unknown enemy '${o.defId}'`);
    const maxHp = (o as { maxHp?: number }).maxHp ?? def.maxHp;
    state.enemies.push({
      id: `e${i + 1}`,
      defId: def.id,
      name: def.name,
      hp: maxHp,
      maxHp,
      block: 0,
      statuses: { ...(def.statuses ?? {}), ...((o as { statuses?: Record<string, number> }).statuses ?? {}) },
      dead: false,
      intent: null,
      intentHistory: [],
      posture: def.posture ? { value: def.posture.max, max: def.posture.max, broken: false } : null,
    });
  });

  const c: Ctx = { reg, state, events: [] };
  settle(c);
  return { state: c.state, events: c.events };
}

// ---------------------------------------------------------------------------
// Legal actions
// ---------------------------------------------------------------------------

export function actionKey(a: Action): string {
  switch (a.type) {
    case 'play': return `play:${a.cardId}:${a.from ?? 'hand'}:${a.targetId ?? ''}`;
    case 'activate': return `activate:${a.equipmentId}:${a.index}:${a.targetId ?? ''}`;
    case 'pitch': return `pitch:${a.cardId}`;
    case 'toggleDefender': return `toggle:${a.id}`;
    case 'setArsenal': return `arsenal:${a.cardId}`;
    case 'choose': return `choose:${a.optionId}`;
    case 'chooseInitiative': return `initiative:${a.initiative}`;
    case 'pickReward': return `reward:${a.index}`;
    default: return a.type;
  }
}

function pitchableTotal(c: Ctx, excludeId?: string): number {
  let sum = 0;
  for (const ci of c.state.player.hand) {
    if (ci.id !== excludeId) sum += cardDef(c.reg, ci.defId).pitch;
  }
  return sum;
}

function canAfford(c: Ctx, cost: number, excludeId?: string): boolean {
  return c.state.player.resources + pitchableTotal(c, excludeId) >= cost;
}

function canPlayCard(c: Ctx, card: CardInstance, def: CardDef, window: ReactionWindow | null): boolean {
  const { state: s } = c;
  if (def.type === 'reaction') {
    if (!window || def.window !== window || !s.rules.reactionWindows.includes(window)) return false;
  } else if (window) {
    return false; // inside a reaction window only reactions may be played
  }
  if (s.player.ap < apCostOf(def)) return false;
  if (!canAfford(c, def.cost, card.id)) return false;
  if (def.targeting === 'enemy' && livingEnemies(s).length === 0) return false;
  if (def.playable && !evalCondition(c, def.playable, { source: PLAYER })) return false;
  return true;
}

function playActions(c: Ctx, window: ReactionWindow | null): Action[] {
  const { reg, state: s } = c;
  const out: Action[] = [];
  for (const from of ['hand', 'arsenal'] as const) {
    for (const card of s.player[from]) {
      const def = cardDef(reg, card.defId);
      if (!canPlayCard(c, card, def, window)) continue;
      if (def.targeting === 'enemy') {
        for (const e of livingEnemies(s)) out.push({ type: 'play', cardId: card.id, from, targetId: e.id });
      } else {
        out.push({ type: 'play', cardId: card.id, from });
      }
    }
  }
  return out;
}

function abilityActions(c: Ctx): Action[] {
  const { reg, state: s } = c;
  const out: Action[] = [];
  for (const eq of s.player.equipment) {
    if (eq.destroyed) continue;
    const def = reg.equipment.get(eq.defId);
    def?.abilities?.forEach((ab, index) => {
      if (s.player.ap < ab.ap) return;
      if (ab.perTurn !== undefined && (s.player.turn.abilityUses[`${eq.id}:${index}`] ?? 0) >= ab.perTurn) return;
      if (!canAfford(c, ab.cost)) return;
      if (ab.targeting === 'enemy' && livingEnemies(s).length === 0) return;
      if (ab.playable && !evalCondition(c, ab.playable, { source: PLAYER })) return;
      if (ab.targeting === 'enemy') {
        for (const e of livingEnemies(s)) out.push({ type: 'activate', equipmentId: eq.id, index, targetId: e.id });
      } else {
        out.push({ type: 'activate', equipmentId: eq.id, index });
      }
    });
  }
  return out;
}

export function legalActions(reg: Registry, s: BattleState): Action[] {
  const p = s.pending;
  if (!p || s.phase === 'done') return [];
  const c: Ctx = { reg, state: s, events: [] };
  switch (p.kind) {
    case 'main':
      return [...playActions(c, null), ...abilityActions(c), { type: 'endTurn' }];

    case 'pay': {
      const out: Action[] = [];
      for (const ci of s.player.hand) {
        if (ci.id === (p.play.kind === 'card' ? p.play.cardId : '')) continue;
        if (cardDef(reg, ci.defId).pitch > 0) out.push({ type: 'pitch', cardId: ci.id });
      }
      if (!p.pitched) out.push({ type: 'cancel' });
      return out;
    }

    case 'defend': {
      const out: Action[] = [];
      const combat = s.combat;
      if (combat) {
        const cands = defenseCandidates(c);
        const selected = new Set(combat.selected);
        const cardIds = new Set(cands.cards.map((x) => x.id));
        const selectedCards = combat.selected.filter((id) => cardIds.has(id)).length;
        for (const ci of cands.cards) {
          const on = selected.has(ci.id);
          const full = combat.maxCardDefenders !== null && selectedCards >= combat.maxCardDefenders;
          if (on || !full) out.push({ type: 'toggleDefender', id: ci.id });
        }
        for (const eq of cands.equipment) out.push({ type: 'toggleDefender', id: eq.id });
      }
      if (s.rules.reactionWindows.includes('defend')) out.push(...playActions(c, 'defend'));
      out.push({ type: 'confirmDefense' });
      return out;
    }

    case 'initiative':
      return [{ type: 'chooseInitiative', initiative: 'player' }, { type: 'chooseInitiative', initiative: 'enemy' }];

    case 'arsenal':
      return [...s.player.hand.map((ci): Action => ({ type: 'setArsenal', cardId: ci.id })), { type: 'skipArsenal' }];

    case 'choose':
      return p.request.options.map((o): Action => ({ type: 'choose', optionId: o.id }));

    case 'reward': {
      const out: Action[] = p.options.map((_, index): Action => ({ type: 'pickReward', index }));
      if (p.allowSkip) out.push({ type: 'skipReward' });
      if (p.back) out.push({ type: 'cancel' }); // back out of a follow-up screen
      return out;
    }
  }
}

// ---------------------------------------------------------------------------
// Applying actions
// ---------------------------------------------------------------------------

export function isLegal(reg: Registry, s: BattleState, a: Action): boolean {
  const key = actionKey(a);
  return legalActions(reg, s).some((x) => actionKey(x) === key);
}

export function applyAction(reg: Registry, state: BattleState, action: Action, opts: ApplyOptions = {}): StepResult {
  if (state.phase === 'done') throw new IllegalActionError('The battle is over.');
  if (!isLegal(reg, state, action)) {
    throw new IllegalActionError(`Illegal action ${JSON.stringify(action)} while waiting for '${state.pending?.kind}'.`);
  }
  const c: Ctx = { reg, state: structuredClone(state), events: [], ...(opts.frames ? { frames: [] } : {}) };
  perform(c, action);
  settle(c);
  return { state: c.state, events: c.events, ...(c.frames ? { frames: c.frames } : {}) };
}

function perform(c: Ctx, a: Action): void {
  const s = c.state;
  switch (a.type) {
    case 'play':
      startPlay(c, { kind: 'card', cardId: a.cardId, from: a.from ?? 'hand' }, a.targetId);
      return;
    case 'activate':
      startPlay(c, { kind: 'ability', equipmentId: a.equipmentId, index: a.index }, a.targetId);
      return;
    case 'endTurn':
      s.pending = null;
      s.phase = 'playerTurnEnd';
      return;

    case 'pitch': {
      const pend = s.pending as Extract<Pending, { kind: 'pay' }>;
      const def = cardDef(c.reg, (findCard(s, a.cardId) as { card: CardInstance }).card.defId);
      moveCard(c, a.cardId, 'pitch', 'pitch');
      gainResources(c, def.pitch);
      if (s.player.resources >= pend.cost) {
        s.pending = null;
        commitPlay(c, pend.play, pend.targetId, pend.cost);
      } else {
        pend.pitched = true;
      }
      return;
    }
    case 'cancel':
      if (s.pending?.kind === 'reward' && s.pending.back) {
        const { back } = s.pending;
        s.pending = { ...s.pending, options: back.options, allowSkip: back.allowSkip, back: null };
        emit(c, { type: 'rewardOffered', options: back.options, stage: s.pending.stage });
        return;
      }
      // The interrupted decision (if any) is restored by settle().
      s.pending = null;
      return;

    case 'toggleDefender': {
      const sel = (s.combat as NonNullable<typeof s.combat>).selected;
      const i = sel.indexOf(a.id);
      if (i >= 0) sel.splice(i, 1);
      else sel.push(a.id);
      return;
    }
    case 'confirmDefense':
      s.pending = null;
      resolveCombat(c);
      return;

    case 'setArsenal':
      s.pending = null;
      moveCard(c, a.cardId, 'arsenal', 'arsenal');
      s.phase = 'playerCleanup';
      return;
    case 'chooseInitiative':
      s.initiative = a.initiative;
      s.pending = null;
      return;
    case 'skipArsenal':
      s.pending = null;
      s.phase = 'playerCleanup';
      return;

    case 'choose': {
      const top = s.queue[s.queue.length - 1];
      if (!top || top.kind !== 'effect') throw new Error('choose: no effect is waiting for a choice');
      top.choice = a.optionId;
      s.pending = null;
      return;
    }

    case 'pickReward': {
      const pend = s.pending as Extract<Pending, { kind: 'reward' }>;
      const option = pend.options[a.index] as RewardOption;
      // Some options open a follow-up screen (retune -> which card?). Only one level deep.
      const follow = pend.back === null ? expandReward(c, option, rewardsChosen(s)) : [];
      if (follow.length) {
        s.pending = { ...pend, options: follow, allowSkip: false, back: { options: pend.options, allowSkip: pend.allowSkip } };
        emit(c, { type: 'rewardOffered', options: follow, stage: pend.stage });
        return;
      }
      rewardsChosen(s).push(option);
      emit(c, { type: 'rewardChosen', option, stage: pend.stage });
      openRewardStage(c, pend.stage + 1);
      return;
    }
    case 'skipReward': {
      const pend = s.pending as Extract<Pending, { kind: 'reward' }>;
      emit(c, { type: 'rewardChosen', option: null, stage: pend.stage });
      openRewardStage(c, pend.stage + 1);
      return;
    }
  }
}

const rewardsChosen = (s: BattleState): RewardOption[] => (s.rewards ??= { stage: 0, chosen: [] }).chosen;

/** Show the next reward screen that has anything to offer, or finish the battle. */
function openRewardStage(c: Ctx, from: number): void {
  const { reg, state: s } = c;
  const table = reg.rewardTables.get(s.rewardTable);
  const stages = table ? tableStages(table) : [];
  const chosen = rewardsChosen(s);
  for (let i = from; i < stages.length; i++) {
    const stage = stages[i] as (typeof stages)[number];
    const options = generateStage(c, stage, chosen);
    if (!options.length) continue; // nothing sensible to offer on this screen (e.g. healing at full HP)
    s.rewards = { stage: i, chosen };
    s.pending = { kind: 'reward', actor: 'player', options, allowSkip: stage.allowSkip ?? true, stage: i, stages: stages.length, back: null };
    emit(c, { type: 'rewardOffered', options, stage: i });
    return;
  }
  s.pending = null;
  s.phase = 'done';
}

// ---------------------------------------------------------------------------
// Playing cards and abilities
// ---------------------------------------------------------------------------

function playCost(c: Ctx, play: PlayRef): number {
  if (play.kind === 'card') {
    const found = findCard(c.state, play.cardId) as { card: CardInstance };
    return cardDef(c.reg, found.card.defId).cost;
  }
  const eq = findEquipment(c.state, play.equipmentId) as EquipmentInstance;
  return abilityOf(c.reg, eq, play.index).cost;
}

function abilityOf(reg: Registry, eq: EquipmentInstance, index: number): AbilityDef {
  const ab = reg.equipment.get(eq.defId)?.abilities?.[index];
  if (!ab) throw new Error(`Equipment ${eq.id} has no ability #${index}`);
  return ab;
}

function startPlay(c: Ctx, play: PlayRef, targetId?: EntityId): void {
  const s = c.state;
  const prev = s.pending as Pending;
  const cost = playCost(c, play);
  s.pending = null;
  // A reaction played inside another decision interrupts it; settle() restores it afterwards.
  if (prev.kind !== 'main') s.suspended.push({ pending: prev, depth: s.queue.length });
  if (s.player.resources >= cost) commitPlay(c, play, targetId, cost);
  else s.pending = { kind: 'pay', actor: 'player', play, targetId, cost, pitched: false };
}

function commitPlay(c: Ctx, play: PlayRef, targetId: EntityId | undefined, cost: number): void {
  const { reg, state: s } = c;
  const p = s.player;
  if (cost > 0) {
    p.resources -= cost;
    emit(c, { type: 'resourcesChanged', delta: -cost, total: p.resources });
  }

  if (play.kind === 'card') {
    const def = cardDef(reg, (findCard(s, play.cardId) as { card: CardInstance }).card.defId);
    const ap = apCostOf(def);
    if (ap > 0) {
      p.ap -= ap;
      emit(c, { type: 'apChanged', delta: -ap, total: p.ap });
    }
    moveCard(c, play.cardId, 'inPlay', 'play');
    p.turn.cardsPlayed++;
    if (def.type === 'attack') p.turn.attacksPlayed++;
    s.queue.push({ kind: 'finishPlay', cardId: play.cardId });
    pushEffects(c, effectsOfCard(reg, def), {
      source: PLAYER,
      target: targetId,
      origin: { kind: 'card', id: play.cardId, defId: def.id },
    });
    // Emitted last so "when you play..." triggers land on top and resolve first.
    emit(c, { type: 'cardPlayed', card: play.cardId, defId: def.id, cardType: def.type, from: play.from, target: targetId });
    return;
  }

  const eq = findEquipment(s, play.equipmentId) as EquipmentInstance;
  const ab = abilityOf(reg, eq, play.index);
  if (ab.ap > 0) {
    p.ap -= ab.ap;
    emit(c, { type: 'apChanged', delta: -ab.ap, total: p.ap });
  }
  const key = `${eq.id}:${play.index}`;
  p.turn.abilityUses[key] = (p.turn.abilityUses[key] ?? 0) + 1;
  pushEffects(c, ab.effects, { source: PLAYER, target: targetId, origin: { kind: 'ability', id: eq.id, defId: eq.defId } });
  emit(c, { type: 'abilityActivated', equipment: eq.id, defId: eq.defId, index: play.index, target: targetId });
}

// ---------------------------------------------------------------------------
// The settle loop
// ---------------------------------------------------------------------------

function endBattle(c: Ctx, result: 'victory' | 'defeat', reason?: string): void {
  const s = c.state;
  s.result = result;
  s.endReason = reason ?? null;
  s.queue = [];
  s.pending = null;
  s.suspended = [];
  s.combat = null;
  s.phase = result === 'victory' ? 'victory' : 'done';
  emit(c, { type: 'battleEnd', result, reason });
}

function checkEnd(c: Ctx): void {
  const s = c.state;
  if (s.result) return;
  if (s.player.hp <= 0) endBattle(c, 'defeat');
  else if (s.enemies.every((e) => e.dead || e.hp <= 0)) endBattle(c, 'victory');
}

// A function (not an inline comparison) so TypeScript does not narrow `phase` across mutations.
const isDone = (s: BattleState): boolean => s.phase === 'done';

function settle(c: Ctx): void {
  const s = c.state;
  for (let guard = 0; guard < 20000; guard++) {
    if (isDone(s)) return;
    checkEnd(c);
    if (isDone(s)) return;
    if (s.pending) return;
    const susp = s.suspended[s.suspended.length - 1];
    if (susp && s.queue.length <= susp.depth) {
      s.pending = susp.pending;
      s.suspended.pop();
      return;
    }
    if (s.queue.length > 0) {
      runTop(c);
      continue;
    }
    advance(c);
  }
  throw new Error('settle(): runaway loop. An effect or trigger is probably re-triggering itself.');
}

function runTop(c: Ctx): void {
  const { reg, state: s } = c;
  const item = s.queue.pop();
  if (!item) return;

  if (item.kind === 'finishPlay') {
    const found = findCard(s, item.cardId);
    if (found && found.zone === 'inPlay') {
      const dest = destinationAfterPlay(reg, cardDef(reg, found.card.defId));
      moveCard(c, item.cardId, dest, dest === 'banished' ? 'exhaust' : 'resolve');
    }
    return;
  }

  // Leftover actions of an enemy that died earlier this turn.
  if (item.origin.kind === 'intent' && item.source !== PLAYER && !isAlive(s, item.source)) return;

  const handler = reg.effects.get(item.effect.op);
  if (!handler) throw new Error(`Unknown effect op '${item.effect.op}'`);
  const ec = makeEffectCtx(c, item);
  if (item.choice === undefined && handler.needsChoice) {
    const req = handler.needsChoice(ec, item.effect);
    if (req && req.options.length > 0) {
      s.queue.push(item); // stays on top until the player answers
      s.pending = { kind: 'choose', actor: 'player', request: req };
      return;
    }
  }
  handler.run(ec, item.effect, item.choice);
}

// ---------------------------------------------------------------------------
// Phase machine: one step per call, only when the stack is empty
// ---------------------------------------------------------------------------

function advance(c: Ctx): void {
  const { reg, state: s } = c;
  const p = s.player;

  switch (s.phase) {
    case 'start': {
      emit(c, { type: 'battleStart' });
      for (const e of s.enemies) setIntent(c, e);
      s.phase = 'opening';
      return;
    }

    case 'opening': {
      // With initiative 'choose' the hand is not drawn until the player has decided.
      if (s.initiative === null) {
        s.pending = { kind: 'initiative', actor: 'player' };
        return;
      }
      drawCards(c, p.handSize);
      if (s.initiative === 'enemy') {
        s.opening = true;
        s.phase = 'enemyTurnStart';
      } else {
        s.phase = 'playerTurnStart';
      }
      return;
    }

    case 'playerTurnStart': {
      p.block = 0;
      p.ap = 0;
      p.resources = 0;
      p.turn = { cardsPlayed: 0, attacksPlayed: 0, abilityUses: {} };
      gainAP(c, s.rules.apPerTurn);
      emit(c, { type: 'turnStart', side: 'player', turn: s.turn });
      s.phase = 'playerMain';
      return;
    }

    case 'playerMain':
      s.pending = { kind: 'main', actor: 'player' };
      return;

    case 'playerTurnEnd':
      emit(c, { type: 'turnEnd', entity: PLAYER });
      s.phase = 'playerArsenal';
      return;

    case 'playerArsenal':
      if (p.arsenal.length < s.rules.arsenalSize && p.hand.length > 0) {
        s.pending = { kind: 'arsenal', actor: 'player' };
      } else {
        s.phase = 'playerCleanup';
      }
      return;

    case 'playerCleanup': {
      decayStatusesAtEndOf(c, 'player');
      const ids = p.pitch.map((x) => x.id);
      if (s.rules.pitchOrder === 'random') shuffleInPlace(s, ids);
      for (const id of ids) moveCard(c, id, 'deck', 'cleanup', { bottom: true });
      const missing = p.handSize - p.hand.length;
      if (missing > 0) drawCards(c, missing);
      if (p.resources !== 0) {
        const lost = p.resources;
        p.resources = 0;
        emit(c, { type: 'resourcesChanged', delta: -lost, total: 0 });
      }
      s.phase = 'enemyTurnStart';
      return;
    }

    case 'enemyTurnStart':
      s.enemyIdx = 0;
      emit(c, { type: 'turnStart', side: 'enemy', turn: s.turn });
      // The player's opening turn cannot cancel the enemy's first move: Posture is back to full.
      if (s.initiative === 'player' && s.turn === 1 && s.rules.firstTurnPostureReset) {
        for (const e of s.enemies) if (!e.dead) refillPosture(c, e);
      }
      s.phase = 'enemyAct';
      return;

    case 'enemyAct': {
      while (s.enemyIdx < s.enemies.length && (s.enemies[s.enemyIdx] as EnemyState).dead) s.enemyIdx++;
      const e = s.enemies[s.enemyIdx];
      if (!e) {
        s.phase = 'enemyTurnEnd';
        return;
      }
      s.enemyIdx++;
      e.block = 0;
      const def = reg.enemies.get(e.defId);
      const planned = def?.intents.find((i) => i.id === e.intent);
      if (!def || !planned) return;
      // Broken: the intent is lost. Everything else about the turn (block expiry, statuses) still happens.
      if (e.posture?.broken) {
        emit(c, { type: 'intentSkipped', enemy: e.id, intent: planned.id });
        return;
      }
      const intent = def.intents.find((i) => i.id === effectiveIntentId(def, e)) ?? planned;
      if (intent.id !== planned.id) emit(c, { type: 'intentDowngraded', enemy: e.id, from: planned.id, to: intent.id });
      emit(c, { type: 'enemyActs', enemy: e.id, intent: intent.id });
      pushEffects(c, intent.actions, { source: e.id, origin: { kind: 'intent', id: e.id, defId: intent.id } });
      return;
    }

    case 'enemyTurnEnd':
      for (const e of s.enemies) if (!e.dead) emit(c, { type: 'turnEnd', entity: e.id });
      s.phase = 'enemyCleanup';
      return;

    case 'enemyCleanup': {
      decayStatusesAtEndOf(c, 'enemy');
      for (const e of s.enemies) {
        if (e.dead) continue;
        refillPosture(c, e);
        setIntent(c, e);
      }
      if (s.opening) {
        // The enemy opened: the player now draws back up to hand size and takes turn 1.
        s.opening = false;
        const missing = p.handSize - p.hand.length;
        if (missing > 0) drawCards(c, missing);
      } else {
        s.turn++;
      }
      if (s.turn > s.rules.maxTurns) {
        endBattle(c, 'defeat', 'timeout');
        return;
      }
      s.phase = 'playerTurnStart';
      return;
    }

    case 'victory': {
      s.rewards = { stage: 0, chosen: [] };
      openRewardStage(c, 0);
      return;
    }

    case 'done':
      return;
  }
}

// ---------------------------------------------------------------------------
// Enemy intents
// ---------------------------------------------------------------------------

function pickIntent(c: Ctx, e: EnemyState): string {
  const { reg, state: s } = c;
  const def = reg.enemies.get(e.defId);
  if (!def) throw new Error(`Unknown enemy def ${e.defId}`);
  const hist = e.intentHistory;
  const opening = def.opening ?? [];
  if (hist.length < opening.length) return opening[hist.length] as string;

  const pat = def.pattern;
  switch (pat.type) {
    case 'cycle':
      return pat.order[(hist.length - opening.length) % pat.order.length] as string;

    case 'weighted': {
      const max = pat.maxRepeat ?? 2;
      let ids = Object.keys(pat.weights).filter((id) => (pat.weights[id] as number) > 0);
      const last = hist.slice(-max);
      if (last.length === max && last.every((x) => x === last[0])) {
        const filtered = ids.filter((id) => id !== last[0]);
        if (filtered.length) ids = filtered;
      }
      return ids[weightedIndex(s, ids.map((id) => pat.weights[id] as number))] as string;
    }

    case 'custom': {
      const picker = reg.intentPickers.get(pat.picker);
      if (!picker) throw new Error(`Unknown intent picker '${pat.picker}'`);
      const id = picker({ state: s, enemy: e, def, random: () => nextRandom(s) });
      if (!def.intents.some((i) => i.id === id)) throw new Error(`Picker '${pat.picker}' returned unknown intent '${id}'`);
      return id;
    }
  }
}

/** End of the enemy's turn: Posture back to full, and a break is over (it cost the enemy that turn's intent). */
function refillPosture(c: Ctx, e: EnemyState): void {
  const p = e.posture;
  if (!p) return;
  const delta = p.max - p.value;
  p.broken = false;
  p.value = p.max;
  if (delta !== 0) emit(c, { type: 'posture', entity: e.id, delta, value: p.max, max: p.max, reason: 'refill' });
}

function setIntent(c: Ctx, e: EnemyState): void {
  const id = pickIntent(c, e);
  e.intent = id;
  e.intentHistory.push(id);
  emit(c, { type: 'intentSet', enemy: e.id, intent: id });
}

// ---------------------------------------------------------------------------
// Outcome
// ---------------------------------------------------------------------------

export function getOutcome(s: BattleState): BattleOutcome | null {
  if (s.phase !== 'done' || !s.result) return null;
  return {
    result: s.result,
    reason: s.endReason ?? undefined,
    hp: s.player.hp,
    equipment: s.player.equipment.map((q) => ({ defId: q.defId, defenseCounters: q.defenseCounters, destroyed: q.destroyed })),
    rewards: s.rewards?.chosen ?? [],
    turns: s.turn,
  };
}

export type { GameEvent };
