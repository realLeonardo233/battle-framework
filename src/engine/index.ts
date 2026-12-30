/* Public entry point.
 *
 *   const engine = createEngine(myContentPack);
 *   let { state, events } = engine.start({ seed: 1, loadout, enemies: ['goblin_raider'] });
 *   while (!engine.outcome(state)) {
 *     const actions = engine.legalActions(state);          // what can the player do right now?
 *     ({ state, events } = engine.apply(state, actions[0])); // do it; `events` drive animation
 *   }
 */

import { applyAction, createBattle, getOutcome, isLegal, legalActions, validateLoadout } from './battle';
import { applyOutcome, rewardDetail, rewardLabel } from './rewards';
import { createRegistry } from './registry';
import type {
  Action,
  ApplyOptions,
  BattleOutcome,
  BattleSetup,
  Initiative,
  BattleState,
  ContentPack,
  Loadout,
  Registry,
  Rules,
  StepResult,
} from './types';

export interface Engine {
  reg: Registry;
  start(setup: BattleSetup): StepResult;
  legalActions(state: BattleState): Action[];
  isLegal(state: BattleState, action: Action): boolean;
  /** Pure: returns a new state, never mutates the one passed in. Throws IllegalActionError. */
  /** Pure: returns a new state. Pass `{ frames: true }` to also get a board snapshot per event (for step-by-step playback). */
  apply(state: BattleState, action: Action, opts?: ApplyOptions): StepResult;
  /** Null until the battle (including reward selection) is finished. */
  outcome(state: BattleState): BattleOutcome | null;
  /** Fold the outcome back into the run's loadout: HP, equipment wear, chosen reward. */
  applyOutcome(loadout: Loadout, outcome: BattleOutcome): Loadout;
  validateLoadout(loadout: Loadout, rules?: Partial<BattleState['rules']>): void;
  rewardLabel(option: { kind: string; [k: string]: unknown }): string;
  /** Detail lines for a reward option: card text, gear stats, and what a new item would replace. */
  rewardDetail(option: { kind: string; [k: string]: unknown }, equipment?: Loadout['equipment'], rules?: Rules): string[];
}

export function createEngine(...packs: ContentPack[]): Engine {
  const reg = createRegistry(...packs);
  return {
    reg,
    start: (setup) => createBattle(reg, setup),
    legalActions: (s) => legalActions(reg, s),
    isLegal: (s, a) => isLegal(reg, s, a),
    apply: (s, a, o) => applyAction(reg, s, a, o),
    outcome: (s) => getOutcome(s),
    applyOutcome: (l, o) => applyOutcome(reg, l, o),
    validateLoadout: (l, rules) => validateLoadout(reg, l, { ...defaultRulesRef(), ...rules }),
    rewardLabel: (o) => rewardLabel(reg, o),
    rewardDetail: (o, eq, rules) => rewardDetail(reg, o, eq, rules),
  };
}

import { defaultRules } from './types';
function defaultRulesRef() {
  return defaultRules;
}

export * from './types';
export { fx, cond } from './fx';
export { createRegistry, corePack } from './registry';
export { actionKey } from './battle';
export { describeCard, describeEffect, describeEffects, describeEquipment, equipmentLine, describeIntent, describeIntentDef, cardLine, formatEvent } from './describe';
export { intentLadder, effectiveIntentId, guardPoints, intentCost, type LadderRung } from './posture';
export { equipOrReplace } from './rewards';
export { equipPlans, fitProblems, slotLabel } from './slots';
export { makeRng } from './rng';

// Building blocks for custom effect handlers, conditions and reward kinds.
export {
  addStatus, dealDamage, drawCards, emit, gainAP, gainBlock, gainResources, getEntity, heal,
  isAlive, livingEnemies, moveCard, pushEffects, resolveTargets, targetsFor,
} from './ops';
export { randomInt, randomPick } from './rng';
