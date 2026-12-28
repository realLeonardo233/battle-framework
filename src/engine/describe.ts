/* Human-readable text: card rules text, equipment, enemy intents, event log lines.
 * Rules text is generated from the effect data, so it can never drift out of
 * sync with what the card actually does. Set `text` on a def to override. */

import { modifiedDealt } from './ops';
import { slotLabel } from './slots';
import {
  PLAYER,
  type BattleState,
  type CardDef,
  type Ctx,
  type DescribeCtx,
  type EffectSpec,
  type EnemyState,
  type EquipmentDef,
  type GameEvent,
  type IntentDef,
  type Registry,
} from './types';

function dctx(reg: Registry, dmg?: (n: number) => number): DescribeCtx {
  return { reg, dmg: dmg ?? ((n) => n) };
}

export function describeEffect(reg: Registry, spec: EffectSpec, dmg?: (n: number) => number): string {
  const h = reg.effects.get(spec.op);
  return h?.describe ? h.describe(spec, dctx(reg, dmg)) : `[${spec.op}]`;
}

export function describeEffects(reg: Registry, specs: EffectSpec[], dmg?: (n: number) => number): string {
  return specs.map((e) => describeEffect(reg, e, dmg)).join(' ');
}

export function describeCard(reg: Registry, def: CardDef): string {
  if (def.text) return def.text;
  const parts: string[] = [];
  if (def.type === 'reaction') parts.push(`Reaction (${def.window}).`);
  const body = describeEffects(reg, def.effects);
  if (body) parts.push(body);
  for (const k of def.keywords ?? []) parts.push(reg.keywords.get(k)?.label ? `${reg.keywords.get(k)?.label}.` : k);
  return parts.join(' ');
}

/** One line: `Strike [attack | cost 1 | pitch 2 | def 2] Deal 4 damage.` */
export function cardLine(reg: Registry, def: CardDef): string {
  const stats = [
    def.type,
    `cost ${def.cost}`,
    `pitch ${def.pitch}`,
    ...(def.defense ? [`def ${def.defense}`] : []),
    ...(def.type !== 'reaction' && def.ap !== undefined && def.ap !== 1 ? [`${def.ap} AP`] : []),
  ].join(' | ');
  return `${def.name} [${stats}] ${describeCard(reg, def)}`.trim();
}

/** Rules text for a piece of equipment. Pass its loadout/instance state to show current (worn) defense. */
export function describeEquipment(
  reg: Registry,
  def: EquipmentDef,
  inst?: { defenseCounters: number; destroyed: boolean },
): string {
  if (inst?.destroyed) return 'DESTROYED: does nothing until a new item replaces it.';
  const parts: string[] = [];
  if (def.defense) {
    const now = Math.max(0, def.defense + (inst?.defenseCounters ?? 0));
    const wear = def.wear ?? 'counter';
    const note = wear === 'counter' ? 'loses 1 each time it defends; destroyed at 0' : wear === 'breakOnBlock' ? 'destroyed after one use' : 'never wears out';
    parts.push(`Defense ${now}${now !== def.defense ? ` (was ${def.defense})` : ''} (${note}).`);
  }
  for (const a of def.abilities ?? []) {
    parts.push(`${a.name} [cost ${a.cost}, ${a.ap} AP${a.perTurn ? `, ${a.perTurn}/turn` : ''}]: ${a.text ?? describeEffects(reg, a.effects)}`);
  }
  for (const t of def.triggers ?? []) parts.push(t.text ?? `When ${t.on}: ${describeEffects(reg, t.effects)}`);
  if (def.text) parts.push(def.text);
  return parts.join(' ');
}

/** One line: `Chain Vest [chest] Defense 2 (...)`. */
export function equipmentLine(
  reg: Registry,
  def: EquipmentDef,
  inst?: { defenseCounters: number; destroyed: boolean },
): string {
  return `${def.name} [${slotLabel(def)}] ${describeEquipment(reg, def, inst)}`.trim();
}

/** What an enemy will do next, with the numbers the player will actually face. */
export function describeIntent(reg: Registry, state: BattleState, enemy: EnemyState): string {
  if (!enemy.intent) return '-';
  const def = reg.enemies.get(enemy.defId);
  const intent = def?.intents.find((i) => i.id === enemy.intent);
  if (!intent) return enemy.intent;
  return describeIntentDef(reg, state, enemy, intent);
}

/** Same for any intent of this enemy (a rung of its ladder). */
export function describeIntentDef(reg: Registry, state: BattleState, enemy: EnemyState, intent: IntentDef): string {
  const c: Ctx = { reg, state, events: [] };
  const dmg = (n: number) => modifiedDealt(c, n, { from: enemy.id, to: PLAYER, kind: 'attack' });
  return `${intent.name}: ${describeEffects(reg, intent.actions, dmg)}`;
}

// ---------------------------------------------------------------------------
// Event log
// ---------------------------------------------------------------------------

export function formatEvent(reg: Registry, state: BattleState, e: GameEvent): string | null {
  const name = (id: string) => (id === PLAYER ? 'You' : state.enemies.find((x) => x.id === id)?.name ?? id);
  const card = (defId: string) => reg.cards.get(defId)?.name ?? defId;
  const eq = (defId: string) => reg.equipment.get(defId)?.name ?? defId;
  const st = (id: string) => reg.statuses.get(id)?.name ?? id;

  switch (e.type) {
    case 'battleStart': return 'Battle begins.';
    case 'turnStart': return e.side === 'player' ? `-- Turn ${e.turn}: your turn --` : `-- Turn ${e.turn}: enemy turn --`;
    case 'cardMoved':
      switch (e.reason) {
        case 'draw': return `  draw ${card(e.defId)}`;
        case 'pitch': return `  pitch ${card(e.defId)}`;
        case 'discard': return `  discard ${card(e.defId)}`;
        case 'defend': return `  ${card(e.defId)} defends`;
        case 'arsenal': return `  ${card(e.defId)} -> arsenal`;
        case 'exhaust': return `  ${card(e.defId)} is exhausted`;
        default: return null;
      }
    case 'shuffled': return '  (graveyard shuffled into the deck)';
    case 'cardPlayed': return `You play ${card(e.defId)}${e.target ? ` on ${name(e.target)}` : ''}`;
    case 'abilityActivated': return `You use ${eq(e.defId)}${e.target ? ` on ${name(e.target)}` : ''}`;
    case 'resourcesChanged': return null;
    case 'apChanged': return null;
    case 'damage': {
      const parts = [`${name(e.from)} -> ${name(e.to)}: ${e.hpLost} damage`];
      const notes: string[] = [];
      if (e.reduced) notes.push(`${e.reduced} defended`);
      if (e.blocked) notes.push(`${e.blocked} blocked`);
      if (e.guarded) notes.push(`${e.guarded} guarded`);
      return `  ${parts[0]}${notes.length ? ` (${notes.join(', ')})` : ''}`;
    }
    case 'blockGained': return `  ${name(e.entity)} gain${e.entity === PLAYER ? '' : 's'} ${e.amount} block`;
    case 'healed': return `  ${name(e.entity)} heal${e.entity === PLAYER ? '' : 's'} ${e.amount}`;
    case 'statusChanged': return `  ${name(e.entity)}: ${st(e.status)} ${e.delta > 0 ? '+' : ''}${e.delta} (now ${e.stacks})`;
    case 'posture': {
      if (e.reason === 'refill' || e.reason === 'rescale') return null;
      const who = name(e.entity);
      const what: Record<string, string> = { hit: e.guarded ? `${who} guards (absorbs ${e.guarded}) and loses Posture` : `${who} is shaken, loses Posture`, regain: `${who} regains Posture`, drain: `${who} loses Posture`, recover: `${who} steadies itself: Posture surges` };
      return `  ${what[e.reason] ?? `${who} Posture`} (${e.delta > 0 ? '+' : ''}${e.delta}, now ${e.value})`;
    }
    case 'postureBroken': return `  ${name(e.entity)} is BROKEN! Its next move is lost.`;
    case 'intentSkipped': return `${name(e.enemy)} is off balance and does nothing.`;
    case 'intentDowngraded': {
      const ed = reg.enemies.get(state.enemies.find((x) => x.id === e.enemy)?.defId ?? '');
      const n = (id: string) => ed?.intents.find((i) => i.id === id)?.name ?? id;
      return `  ${name(e.enemy)} lacks the Posture for ${n(e.from)}, uses ${n(e.to)} instead`;
    }
    case 'enemyActs': return `${name(e.enemy)} uses ${reg.enemies.get(state.enemies.find((x) => x.id === e.enemy)?.defId ?? '')?.intents.find((i) => i.id === e.intent)?.name ?? e.intent}`;
    case 'attackDeclared': return `  ${name(e.attacker)} attacks for ${e.power}`;
    case 'defenseCommitted': return e.total > 0 ? `  you defend with ${e.total} total defense` : null;
    case 'attackResolved': return null;
    case 'equipmentWorn': {
      const base = reg.equipment.get(e.defId)?.defense ?? 0;
      return `  ${eq(e.defId)} wears down (defense now ${Math.max(0, base + e.defenseCounters)})`;
    }
    case 'equipmentBroken': return `  ${eq(e.defId)} is destroyed!`;
    case 'entityDied': return `  ${name(e.entity)} ${e.entity === PLAYER ? 'are' : 'is'} defeated`;
    case 'rewardOffered': return null; // the prompt itself shows the options
    case 'rewardChosen': return e.option ? `Reward taken: ${reg.rewardKinds.get(e.option.kind)?.label(e.option, reg) ?? e.option.kind}` : 'Reward skipped.';
    case 'battleEnd': return e.result === 'victory' ? '*** VICTORY ***' : `*** DEFEAT${e.reason ? ` (${e.reason})` : ''} ***`;
    default: return null;
  }
}
