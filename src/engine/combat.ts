/* =============================================================================
 * combat.ts: enemy attacks and the defend step.
 *
 * An enemy `attack` effect calls declareAttack(), which stores the attack in
 * `state.combat` and (usually) opens a `defend` decision. The player toggles
 * defenders (cards from hand/arsenal, equipment) and confirms; resolveCombat()
 * then spends the defenders, wears equipment down, and deals what gets through.
 *
 * `state.combat` is deliberately separate from the pending decision so that
 * effects (e.g. a defense reaction) can read and modify the attack in flight.
 * That is the seam the reaction/priority layer plugs into.
 * ============================================================================= */

import {
  cardDef,
  dealDamage,
  effectiveDefense,
  emit,
  findCard,
  findEquipment,
  modifiedDealt,
  moveCard,
} from './ops';
import { PLAYER, type CardInstance, type Ctx, type EntityId, type EquipmentInstance } from './types';

export function defenseCandidates(c: Ctx): { cards: CardInstance[]; equipment: EquipmentInstance[] } {
  const { reg, state: s } = c;
  const p = s.player;
  const pool = [...p.hand, ...(s.rules.arsenalCanDefend ? p.arsenal : [])];
  const noCards = s.combat?.maxCardDefenders === 0;
  const cards = noCards ? [] : pool.filter((ci) => (cardDef(reg, ci.defId).defense ?? 0) > 0);
  const equipment = p.equipment.filter((eq) => !eq.destroyed && effectiveDefense(reg, eq) > 0);
  return { cards, equipment };
}

function hasReactionOption(c: Ctx): boolean {
  const { reg, state: s } = c;
  if (!s.rules.reactionWindows.includes('defend')) return false;
  return [...s.player.hand, ...s.player.arsenal].some((ci) => {
    const d = cardDef(reg, ci.defId);
    return d.type === 'reaction' && d.window === 'defend';
  });
}

/** An enemy attack begins. Opens the defend decision unless there is nothing to defend with. */
export function declareAttack(c: Ctx, attackerId: EntityId, amount: number, maxCardDefenders: number | null): void {
  const s = c.state;
  const power = modifiedDealt(c, amount, { from: attackerId, to: PLAYER, kind: 'attack' });
  s.combat = { attackerId, power, maxCardDefenders, bonusDefense: 0, selected: [] };
  emit(c, { type: 'attackDeclared', attacker: attackerId, power });
  const cands = defenseCandidates(c);
  if (cands.cards.length + cands.equipment.length > 0 || hasReactionOption(c)) {
    s.pending = { kind: 'defend', actor: 'player' };
  } else {
    resolveCombat(c);
  }
}

function wearEquipment(c: Ctx, eq: EquipmentInstance): void {
  const def = c.reg.equipment.get(eq.defId);
  const wear = def?.wear ?? 'counter';
  if (wear === 'none') return;
  if (wear === 'breakOnBlock') {
    eq.destroyed = true;
    emit(c, { type: 'equipmentBroken', equipment: eq.id, defId: eq.defId });
    return;
  }
  eq.defenseCounters -= 1;
  emit(c, { type: 'equipmentWorn', equipment: eq.id, defId: eq.defId, defenseCounters: eq.defenseCounters });
  if (effectiveDefense(c.reg, eq) <= 0) {
    eq.destroyed = true;
    emit(c, { type: 'equipmentBroken', equipment: eq.id, defId: eq.defId });
  }
}

/** The defend decision is confirmed: spend defenders, deal the remaining damage. */
export function resolveCombat(c: Ctx): void {
  const { reg, state: s } = c;
  const combat = s.combat;
  if (!combat) return;

  const selected = [...combat.selected];
  const cards = selected.filter((id) => findCard(s, id));
  const equipment = selected.map((id) => findEquipment(s, id)).filter((q): q is EquipmentInstance => !!q);

  let total = combat.bonusDefense;
  for (const id of cards) total += cardDef(reg, (findCard(s, id) as { card: CardInstance }).card.defId).defense ?? 0;
  for (const eq of equipment) total += effectiveDefense(reg, eq);

  emit(c, { type: 'defenseCommitted', cards, equipment: equipment.map((q) => q.id), total });

  for (const id of cards) moveCard(c, id, 'graveyard', 'defend');
  for (const eq of equipment) wearEquipment(c, eq);

  const { attackerId, power } = combat;
  s.combat = null;
  const hpLost = dealDamage(c, {
    from: attackerId,
    to: PLAYER,
    amount: power,
    kind: 'attack',
    skipDealt: true, // already applied when the attack was declared
    reduction: total,
  });
  emit(c, { type: 'attackResolved', attacker: attackerId, power, defense: total, hpLost });
}
