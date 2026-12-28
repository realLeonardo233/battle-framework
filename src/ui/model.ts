/**
 * Pure helpers between the engine and the screen. No React, no DOM: everything here is unit-tested.
 * The UI never decides what is legal. It asks the engine (`legalActions`) and only maps the answers
 * onto things on screen.
 */
import type { Action, BattleState, Engine, EquipmentLoadout, Frame, GameEvent, Registry } from '../engine';

type Play = Extract<Action, { type: 'play' }>;
type Activate = Extract<Action, { type: 'activate' }>;

/** Legal ways to play this card (one per possible target). Empty = not playable right now. */
export function playsFor(legal: Action[], cardId: string): Play[] {
  return legal.filter((a): a is Play => a.type === 'play' && a.cardId === cardId);
}

/** Legal activations of one ability of a piece of equipment. */
export function activationsFor(legal: Action[], equipmentId: string, index: number): Activate[] {
  return legal.filter((a): a is Activate => a.type === 'activate' && a.equipmentId === equipmentId && a.index === index);
}

export const canPitch = (legal: Action[], cardId: string): boolean => legal.some((a) => a.type === 'pitch' && a.cardId === cardId);
export const canToggleDefender = (legal: Action[], id: string): boolean => legal.some((a) => a.type === 'toggleDefender' && a.id === id);
export const canSetArsenal = (legal: Action[], cardId: string): boolean => legal.some((a) => a.type === 'setArsenal' && a.cardId === cardId);
export const has = (legal: Action[], type: Action['type']): boolean => legal.some((a) => a.type === type);

/**
 * What would happen if the player confirmed the current defense right now: asks the engine itself
 * (apply is pure), so it is exact, including Vulnerable, block and every other rule.
 */
export function previewDefense(engine: Engine, state: BattleState): { defense: number; hpLost: number } | null {
  if (state.pending?.kind !== 'defend') return null;
  const ev = engine.apply(state, { type: 'confirmDefense' }).events.find((e) => e.type === 'attackResolved');
  return ev && ev.type === 'attackResolved' ? { defense: ev.defense, hpLost: ev.hpLost } : null;
}

// ---------------------------------------------------------------------------
// Playback: showing an enemy turn one beat at a time
// ---------------------------------------------------------------------------

/** How long to hold the board after an event, in ms at full speed. 0 = not worth a pause. */
export function basePace(e: GameEvent): number {
  switch (e.type) {
    case 'enemyActs': return 700;
    case 'attackDeclared': return 500;
    case 'damage': return 600;
    case 'blockGained': case 'healed': case 'statusChanged': return 380;
    case 'equipmentBroken': case 'entityDied': return 500;
    case 'turnStart': return 450;
    case 'postureBroken': return 700;
    case 'intentSkipped': case 'intentDowngraded': return 500;
    case 'cardPlayed': case 'abilityActivated': return 300;
    default: return 0;
  }
}

export interface Step {
  /** The board to show for this beat (display only: its `pending` is not meaningful). */
  state: BattleState;
  /** The events (indices into the result's events) this beat covers, inclusive. */
  from: number;
  to: number;
  delay: number;
}

/**
 * Pick the beats worth pausing on. Your own plays are quick (35% speed); once the enemy's turn
 * starts everything runs at full length so it is readable.
 */
export function planPlayback(frames: Frame[]): Step[] {
  const steps: Step[] = [];
  let enemyPhase = false;
  let from = 0;
  frames.forEach((f, i) => {
    if (f.event.type === 'turnStart' && f.event.side === 'enemy') enemyPhase = true;
    const base = basePace(f.event);
    if (base > 0) {
      steps.push({ state: f.state, from, to: i, delay: Math.round(base * (enemyPhase ? 1 : 0.35)) });
      from = i + 1;
    }
    if (f.event.type === 'turnStart' && f.event.side === 'player') enemyPhase = false;
  });
  return steps;
}

// ---------------------------------------------------------------------------
// Floating numbers
// ---------------------------------------------------------------------------

export type Tone = 'damage' | 'block' | 'heal' | 'buff' | 'debuff' | 'info';
export interface Popup {
  id: number;
  /** 'player' or an enemy id. */
  target: string;
  text: string;
  tone: Tone;
}

/** What to float over which entity for an event. */
export function popupsFor(reg: Registry, state: BattleState, e: GameEvent): Omit<Popup, 'id'>[] {
  switch (e.type) {
    case 'damage':
      if (e.hpLost > 0) return [{ target: e.to, text: `-${e.hpLost}`, tone: 'damage' }];
      return e.amount > 0 ? [{ target: e.to, text: 'Blocked', tone: 'block' }] : [];
    case 'posture': {
      if (e.reason === 'hit') return e.guarded ? [{ target: e.entity, text: `Guard −${-e.delta}`, tone: 'block' as Tone }] : [];
      if (e.reason === 'regain' && e.delta > 0) return [{ target: e.entity, text: `+${e.delta} Posture`, tone: 'buff' as Tone }];
      if (e.reason === 'drain') return [{ target: e.entity, text: `${e.delta} Posture`, tone: 'debuff' as Tone }];
      return [];
    }
    case 'postureBroken':
      return [{ target: e.entity, text: 'BROKEN!', tone: 'debuff' }];
    case 'intentSkipped':
      return [{ target: e.enemy, text: 'Off balance', tone: 'info' }];
    case 'intentDowngraded':
      return [{ target: e.enemy, text: 'Weakened move', tone: 'info' }];
    case 'healed':
      return e.amount > 0 ? [{ target: e.entity, text: `+${e.amount}`, tone: 'heal' }] : [];
    case 'blockGained':
      return e.amount > 0 ? [{ target: e.entity, text: `+${e.amount} Block`, tone: 'block' }] : [];
    case 'statusChanged': {
      if (e.delta <= 0) return [];
      const def = reg.statuses.get(e.status);
      return [{ target: e.entity, text: `+${e.delta} ${def?.name ?? e.status}`, tone: def?.debuff ? 'debuff' : 'buff' }];
    }
    case 'equipmentBroken':
      return [{ target: 'player', text: `${reg.equipment.get(e.defId)?.name ?? 'Armor'} broke`, tone: 'debuff' }];
    case 'entityDied':
      return [{ target: e.entity, text: 'Defeated', tone: 'info' }];
    case 'enemyActs': {
      const enemy = state.enemies.find((x) => x.id === e.enemy);
      const name = enemy && reg.enemies.get(enemy.defId)?.intents.find((i) => i.id === e.intent)?.name;
      return name ? [{ target: e.enemy, text: name, tone: 'info' }] : [];
    }
    default:
      return [];
  }
}

/** Which entities took real damage in these events (for the hit flash). */
export function damagedEntities(events: GameEvent[]): string[] {
  return events.flatMap((e) => (e.type === 'damage' && e.hpLost > 0 ? [e.to] : []));
}

// ---------------------------------------------------------------------------
// Small display helpers
// ---------------------------------------------------------------------------

/** The cards in a zone, grouped for a pile viewer: name order, so the deck's real order is not revealed. */
export function sortedForPile(reg: Registry, ids: { id: string; defId: string }[]): { id: string; defId: string }[] {
  return [...ids].sort((a, b) => {
    const x = reg.cards.get(a.defId);
    const y = reg.cards.get(b.defId);
    return (x?.name ?? a.defId).localeCompare(y?.name ?? b.defId) || (x?.pitch ?? 0) - (y?.pitch ?? 0);
  });
}

/** Current defense of a piece of equipment (matches the engine: base + wear, never below 0). */
export function equipmentDefense(reg: Registry, defId: string, defenseCounters: number): number {
  return Math.max(0, (reg.equipment.get(defId)?.defense ?? 0) + defenseCounters);
}

// ---------------------------------------------------------------------------
// Equipment zones (paper-doll layout)
// ---------------------------------------------------------------------------

export interface ZoneCell {
  /** Zone name, e.g. 'weapon'. */
  zone: string;
  /** Which of the zones with this name this is (0 = first weapon zone). */
  n: number;
  /** The item filling this zone, if any. */
  item: EquipmentLoadout | null;
  /** True when this zone is only the second half of a multi-zone item (a two-hander) shown elsewhere. */
  linked: boolean;
  /** Index into the loadout's equipment list, for editing. */
  index: number | null;
}

/**
 * Lay worn equipment out over the rule set's zones: each item takes the first free zone of every name
 * it lists, so a two-hander fills both weapon zones (the second is `linked` to the first).
 * Items that fit nowhere (an invalid loadout) are simply not shown.
 */
export function zoneLayout(reg: Registry, zones: string[], worn: EquipmentLoadout[]): ZoneCell[] {
  const seen = new Map<string, number>();
  const cells: ZoneCell[] = zones.map((zone) => {
    const n = seen.get(zone) ?? 0;
    seen.set(zone, n + 1);
    return { zone, n, item: null, linked: false, index: null };
  });
  worn.forEach((item, index) => {
    const def = reg.equipment.get(item.defId);
    if (!def) return;
    let first = true;
    for (const slot of def.slots) {
      const cell = cells.find((c) => c.zone === slot && c.item === null);
      if (!cell) continue;
      cell.item = item;
      cell.index = index;
      cell.linked = !first;
      first = false;
    }
  });
  return cells;
}
