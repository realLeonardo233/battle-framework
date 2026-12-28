/* =============================================================================
 * ops.ts: the engine's primitive operations.
 *
 * Everything that changes the battle goes through one of these. Each op mutates
 * the working state AND emits events. `emit` also fires triggers, which push
 * effects on the stack, so any op can cause reactions without special casing.
 * ============================================================================= */

import { effectiveIntentId, flinchOf, guardPoints, intentCost } from './posture';
import { nextRandom, randomPick, shuffleInPlace } from './rng';
import {
  PLAYER,
  type CardDef,
  type CardInstance,
  type ConditionSpec,
  type Ctx,
  type DamageInfo,
  type DamageKind,
  type DamageMod,
  type EffectCtx,
  type EffectSpec,
  type EntityBase,
  type EntityId,
  type EnemyState,
  type EquipmentInstance,
  type GameEvent,
  type InstanceId,
  type MoveReason,
  type Origin,
  type PlayerState,
  type PostureReason,
  type Side,
  type QueueItem,
  type Registry,
  type TargetSel,
  type TriggerSpec,
  type ZoneName,
  type BattleState,
} from './types';

// ---------------------------------------------------------------------------
// Lookup helpers
// ---------------------------------------------------------------------------

export function newId(s: BattleState, prefix: string): InstanceId {
  return `${prefix}${s.nextId++}`;
}

export function isPlayer(id: EntityId): boolean {
  return id === PLAYER;
}

export function getEntity(s: BattleState, id: EntityId): PlayerState | EnemyState {
  if (id === PLAYER) return s.player;
  const e = s.enemies.find((x) => x.id === id);
  if (!e) throw new Error(`Unknown entity ${id}`);
  return e;
}

export function isAlive(s: BattleState, id: EntityId): boolean {
  if (id === PLAYER) return s.player.hp > 0;
  const e = s.enemies.find((x) => x.id === id);
  return !!e && !e.dead && e.hp > 0;
}

export function livingEnemies(s: BattleState): EnemyState[] {
  return s.enemies.filter((e) => !e.dead && e.hp > 0);
}

export const CARD_ZONES: ZoneName[] = ['hand', 'deck', 'graveyard', 'pitch', 'arsenal', 'banished', 'inPlay'];

export function findCard(s: BattleState, id: InstanceId): { zone: ZoneName; index: number; card: CardInstance } | null {
  for (const zone of CARD_ZONES) {
    const arr = s.player[zone];
    const index = arr.findIndex((c) => c.id === id);
    if (index >= 0) return { zone, index, card: arr[index] as CardInstance };
  }
  return null;
}

export function findEquipment(s: BattleState, id: InstanceId): EquipmentInstance | undefined {
  return s.player.equipment.find((q) => q.id === id);
}

export function cardDef(reg: Registry, defId: string): CardDef {
  const d = reg.cards.get(defId);
  if (!d) throw new Error(`Unknown card def ${defId}`);
  return d;
}

export function apCostOf(def: CardDef): number {
  return def.ap ?? (def.type === 'reaction' ? 0 : 1);
}

/** Card effects including keyword-appended effects (e.g. goAgain). */
export function effectsOfCard(reg: Registry, def: CardDef): EffectSpec[] {
  const extra: EffectSpec[] = [];
  for (const k of def.keywords ?? []) extra.push(...(reg.keywords.get(k)?.appendEffects ?? []));
  return [...def.effects, ...extra];
}

export function destinationAfterPlay(reg: Registry, def: CardDef): ZoneName {
  for (const k of def.keywords ?? []) if (reg.keywords.get(k)?.afterPlay === 'banished') return 'banished';
  return 'graveyard';
}

export function effectiveDefense(reg: Registry, eq: EquipmentInstance): number {
  const def = reg.equipment.get(eq.defId);
  return Math.max(0, (def?.defense ?? 0) + eq.defenseCounters);
}

export function makeEffectCtx(
  c: Ctx,
  p: { source: EntityId; target?: EntityId; origin?: Origin; trigger?: GameEvent },
): EffectCtx {
  return {
    reg: c.reg,
    state: c.state,
    events: c.events,
    frames: c.frames,
    source: p.source,
    target: p.target,
    origin: p.origin ?? { kind: 'system' },
    trigger: p.trigger,
  };
}

// ---------------------------------------------------------------------------
// Events + triggers
// ---------------------------------------------------------------------------

interface TriggerSource {
  owner: EntityId;
  stacks?: number;
  triggers: TriggerSpec[];
  origin: Origin;
}

function* triggerSources(c: Ctx, e: GameEvent): Generator<TriggerSource> {
  const { reg, state: s } = c;
  const entityStatuses = (id: EntityId, statuses: Record<string, number>): TriggerSource[] => {
    const out: TriggerSource[] = [];
    for (const [sid, stacks] of Object.entries(statuses)) {
      const def = reg.statuses.get(sid);
      if (def?.triggers?.length) out.push({ owner: id, stacks, triggers: def.triggers, origin: { kind: 'status', id: sid } });
    }
    return out;
  };
  yield* entityStatuses(PLAYER, s.player.statuses);
  for (const eq of s.player.equipment) {
    if (eq.destroyed) continue;
    const def = reg.equipment.get(eq.defId);
    if (def?.triggers?.length) yield { owner: PLAYER, triggers: def.triggers, origin: { kind: 'equipment', id: eq.id, defId: eq.defId } };
  }
  for (const en of s.enemies) {
    // Dead enemies only get to react to their own death.
    if (en.dead && !(e.type === 'entityDied' && e.entity === en.id)) continue;
    yield* entityStatuses(en.id, en.statuses);
    const def = reg.enemies.get(en.defId);
    if (def?.triggers?.length) yield { owner: en.id, triggers: def.triggers, origin: { kind: 'enemy', id: en.id, defId: en.defId } };
  }
}

function matches(e: GameEvent, match: Record<string, unknown>, owner: EntityId): boolean {
  const rec = e as unknown as Record<string, unknown>;
  for (const [k, want] of Object.entries(match)) {
    const expected = want === '$owner' ? owner : want;
    const got = rec[k];
    if (Array.isArray(expected)) {
      if (!expected.includes(got)) return false;
    } else if (got !== expected) return false;
  }
  return true;
}

/** Replace '$stacks' param values with a number (deep copy). */
function bindParams<T>(value: T, stacks: number | undefined): T {
  if (value === '$stacks') return (stacks ?? 0) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => bindParams(v, stacks)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = bindParams(v, stacks);
    return out as T;
  }
  return value;
}

function fireTriggers(c: Ctx, e: GameEvent): void {
  const batch: QueueItem[] = [];
  for (const src of triggerSources(c, e)) {
    for (const t of src.triggers) {
      if (t.on !== e.type) continue;
      if (t.match && !matches(e, t.match, src.owner)) continue;
      if (t.when && !evalCondition(c, t.when, { source: src.owner, trigger: e })) continue;
      for (const fx of t.effects) {
        batch.push({ kind: 'effect', effect: bindParams(fx, src.stacks), source: src.owner, origin: src.origin, trigger: e });
      }
    }
  }
  // Push reversed so the first trigger is on top and resolves first.
  for (let i = batch.length - 1; i >= 0; i--) c.state.queue.push(batch[i] as QueueItem);
}

/** Record an event and fire any triggers listening for it. */
export function emit(c: Ctx, e: GameEvent): void {
  c.events.push(e);
  c.frames?.push({ event: e, state: structuredClone(c.state) });
  fireTriggers(c, e);
}

// ---------------------------------------------------------------------------
// The effect stack
// ---------------------------------------------------------------------------

/** Push effects so that the FIRST one resolves first (stack = last-in, first-out). */
export function pushEffects(
  c: Ctx,
  effects: EffectSpec[],
  p: { source: EntityId; target?: EntityId; origin?: Origin; trigger?: GameEvent },
): void {
  for (let i = effects.length - 1; i >= 0; i--) {
    c.state.queue.push({
      kind: 'effect',
      effect: structuredClone(effects[i] as EffectSpec),
      source: p.source,
      target: p.target,
      origin: p.origin ?? { kind: 'system' },
      trigger: p.trigger,
    });
  }
}

// ---------------------------------------------------------------------------
// Conditions & targets
// ---------------------------------------------------------------------------

export function evalCondition(
  c: Ctx,
  spec: ConditionSpec,
  p: { source: EntityId; target?: EntityId; trigger?: GameEvent },
): boolean {
  const h = c.reg.conditions.get(spec.type);
  if (!h) throw new Error(`Unknown condition '${spec.type}'`);
  return h.test(makeEffectCtx(c, p), spec);
}

export function isHostile(ec: Ctx, spec: EffectSpec): boolean {
  const h = ec.reg.effects.get(spec.op);
  if (!h) return false;
  return typeof h.hostile === 'function' ? h.hostile(spec, ec.reg) : !!h.hostile;
}

/** Resolve a target selector to living entity ids. */
export function resolveTargets(ec: EffectCtx, sel: TargetSel): EntityId[] {
  const s = ec.state;
  const alive = (id: EntityId | undefined): EntityId[] => (id && isAlive(s, id) ? [id] : []);
  const ev = ec.trigger as unknown as Record<string, unknown> | undefined;
  switch (sel) {
    case 'self': return alive(ec.source);
    case 'player': return alive(PLAYER);
    case 'target': return alive(ec.target);
    case 'allEnemies': return livingEnemies(s).map((e) => e.id);
    case 'randomEnemy': {
      const live = livingEnemies(s);
      return live.length ? [randomPick(s, live).id] : [];
    }
    case 'eventFrom': return alive(ev?.from as EntityId | undefined);
    case 'eventTo': return alive(ev?.to as EntityId | undefined);
  }
}

/** Targets for an effect: its explicit `to`, or the op's default. */
export function targetsFor(ec: EffectCtx, spec: EffectSpec): EntityId[] {
  const sel: TargetSel =
    spec.to ?? (isHostile(ec, spec) ? (ec.source === PLAYER ? 'target' : 'player') : 'self');
  return resolveTargets(ec, sel);
}

// ---------------------------------------------------------------------------
// Resources / AP
// ---------------------------------------------------------------------------

export function gainResources(c: Ctx, n: number): void {
  if (n === 0) return;
  c.state.player.resources += n;
  emit(c, { type: 'resourcesChanged', delta: n, total: c.state.player.resources });
}

export function gainAP(c: Ctx, n: number): void {
  if (n === 0) return;
  c.state.player.ap += n;
  emit(c, { type: 'apChanged', delta: n, total: c.state.player.ap });
}

// ---------------------------------------------------------------------------
// Cards and zones
// ---------------------------------------------------------------------------

export function moveCard(
  c: Ctx,
  cardId: InstanceId,
  to: ZoneName,
  reason: MoveReason,
  opts: { bottom?: boolean } = {},
): void {
  const s = c.state;
  const found = findCard(s, cardId);
  if (!found) throw new Error(`moveCard: card ${cardId} not found`);
  s.player[found.zone].splice(found.index, 1);
  if (to === 'deck' && !opts.bottom) s.player.deck.unshift(found.card);
  else s.player[to].push(found.card);
  // A card that leaves the hand can no longer be a selected defender.
  if (s.combat) s.combat.selected = s.combat.selected.filter((id) => id !== cardId);
  emit(c, { type: 'cardMoved', card: cardId, defId: found.card.defId, from: found.zone, to, reason });
}

export function drawCards(c: Ctx, n: number): void {
  const s = c.state;
  for (let i = 0; i < n; i++) {
    if (s.player.deck.length === 0) {
      if (!s.rules.reshuffleGraveyard || s.player.graveyard.length === 0) return;
      const ids = shuffleInPlace(s, s.player.graveyard.map((x) => x.id));
      for (const id of ids) moveCard(c, id, 'deck', 'reshuffle', { bottom: true });
      emit(c, { type: 'shuffled', zone: 'deck' });
    }
    const top = s.player.deck[0];
    if (!top) return;
    moveCard(c, top.id, 'hand', 'draw');
  }
}

// ---------------------------------------------------------------------------
// Damage, block, healing, statuses
// ---------------------------------------------------------------------------

function applyDamageMods(c: Ctx, stage: 'damageDealt' | 'damageTaken', value: number, info: DamageInfo): number {
  const ent = getEntity(c.state, stage === 'damageDealt' ? info.from : info.to);
  let add = 0;
  let mult = 1;
  for (const [sid, stacks] of Object.entries(ent.statuses)) {
    const mod: DamageMod | undefined = c.reg.statuses.get(sid)?.modify?.[stage];
    if (!mod) continue;
    if (mod.add) add += mod.add(stacks, info);
    if (mod.mult) mult *= mod.mult(stacks, info);
  }
  return Math.max(0, Math.floor((value + add) * mult));
}

/** Damage after the attacker's statuses (might, weak...). Used for previews and attack declaration. */
export function modifiedDealt(c: Ctx, amount: number, info: DamageInfo): number {
  return applyDamageMods(c, 'damageDealt', amount, info);
}

export interface DealDamageOpts {
  /** Posture cannot guard this hit (it still flinches). */
  unguardable?: boolean;
  from: EntityId;
  to: EntityId;
  amount: number;
  kind: DamageKind;
  /** Amount already includes attacker modifiers. */
  skipDealt?: boolean;
  /** Skip the target's modifiers (vulnerable...). */
  skipTaken?: boolean;
  /** Pierce block. */
  ignoreBlock?: boolean;
  /** Flat reduction applied after attacker mods and before target mods (defense). */
  reduction?: number;
}

/** Full damage pipeline. Returns HP actually lost. */
export function dealDamage(c: Ctx, o: DealDamageOpts): number {
  const info: DamageInfo = { from: o.from, to: o.to, kind: o.kind };
  let amount = o.skipDealt ? o.amount : applyDamageMods(c, 'damageDealt', o.amount, info);
  const reduced = Math.min(amount, o.reduction ?? 0);
  amount -= reduced;
  if (!o.skipTaken) amount = applyDamageMods(c, 'damageTaken', amount, info);
  const target = getEntity(c.state, o.to);
  const blocked = o.ignoreBlock ? 0 : Math.min(target.block, amount);
  target.block -= blocked;
  const guarded = o.to === PLAYER ? 0 : postureHit(c, target as EnemyState, o, amount, amount - blocked);
  const hpLost = Math.min(target.hp, amount - blocked - guarded);
  target.hp -= hpLost;
  emit(c, { type: 'damage', from: o.from, to: o.to, kind: o.kind, amount, reduced, blocked, guarded, hpLost });
  if (target.hp <= 0) markDead(c, o.to);
  return hpLost;
}

/**
 * A hit from the player lands on an enemy with Posture. It drains at least `flinch`, more if the
 * enemy chooses to guard (each point spent absorbs `absorb` damage). Returns the damage absorbed.
 * Only direct attacks count: poison and other `effect` damage does not shake an enemy.
 */
function postureHit(c: Ctx, e: EnemyState, o: DealDamageOpts, amount: number, remaining: number): number {
  const p = e.posture;
  const def = c.reg.enemies.get(e.defId);
  const pd = def?.posture;
  if (!p || !pd || p.locked || o.kind !== 'attack' || o.from !== PLAYER || amount <= 0 || p.value <= 0) return 0;
  const effective = def.intents.find((i) => i.id === effectiveIntentId(def, e));
  const points = o.unguardable ? 0 : guardPoints(pd, { posture: p.value, hp: e.hp, keep: intentCost(effective), damage: remaining });
  const guarded = Math.min(remaining, points * pd.absorb);
  changePosture(c, e, -Math.max(flinchOf(pd), points), 'hit', guarded);
  return guarded;
}

/** Change an enemy's Posture, clamped to [0, cap], emit it, and break the enemy if it reaches 0. */
export function changePosture(c: Ctx, e: EnemyState, delta: number, reason: PostureReason, guarded?: number): void {
  const p = e.posture;
  const pd = c.reg.enemies.get(e.defId)?.posture;
  if (!p || !pd) return;
  // Locked (recovering after a break): Posture cannot be moved by hits, drains or gains.
  if (p.locked && (reason === 'hit' || reason === 'drain' || reason === 'regain')) return;
  const cap = p.max;
  const next = Math.max(0, Math.min(cap, p.value + delta));
  const change = next - p.value;
  if (change === 0 && !guarded) return;
  p.value = next;
  emit(c, { type: 'posture', entity: e.id, delta: change, value: next, max: cap, reason, ...(guarded ? { guarded } : {}) });
  if (next === 0 && change < 0 && !p.broken) {
    p.broken = true;
    emit(c, { type: 'postureBroken', entity: e.id });
  }
}

function markDead(c: Ctx, id: EntityId): void {
  const ent = getEntity(c.state, id);
  ent.hp = 0;
  if (id !== PLAYER) {
    const en = ent as EnemyState;
    if (en.dead) return;
    en.dead = true;
    en.intent = null;
  }
  emit(c, { type: 'entityDied', entity: id });
}

export function gainBlock(c: Ctx, id: EntityId, amount: number): void {
  if (amount <= 0) return;
  const e: EntityBase = getEntity(c.state, id);
  e.block += amount;
  emit(c, { type: 'blockGained', entity: id, amount, total: e.block });
}

export function heal(c: Ctx, id: EntityId, amount: number): void {
  const e = getEntity(c.state, id);
  const gained = Math.max(0, Math.min(amount, e.maxHp - e.hp));
  if (gained <= 0) return;
  e.hp += gained;
  emit(c, { type: 'healed', entity: id, amount: gained });
}

export function addStatus(c: Ctx, id: EntityId, status: string, delta: number): void {
  if (delta === 0) return;
  const e = getEntity(c.state, id);
  const next = (e.statuses[status] ?? 0) + delta;
  if (next <= 0) delete e.statuses[status];
  else e.statuses[status] = next;
  emit(c, { type: 'statusChanged', entity: id, status, delta, stacks: Math.max(0, next) });
}

/**
 * Tick statuses at the end of `endingSide`'s turn. A status ticks then if it is on an entity
 * of that side and decays at 'ownerTurn' (default), or on the other side and decays at 'opponentTurn'.
 */
export function decayStatusesAtEndOf(c: Ctx, endingSide: Side): void {
  const entities: EntityBase[] = [c.state.player, ...c.state.enemies.filter((e) => !e.dead)];
  for (const e of entities) {
    const ownerSide: Side = e.id === PLAYER ? 'player' : 'enemy';
    for (const [sid, stacks] of Object.entries({ ...e.statuses })) {
      const def = c.reg.statuses.get(sid);
      const decay = def?.decay ?? 'none';
      if (decay === 'none') continue;
      const tickSide: Side = (def?.decayAt ?? 'ownerTurn') === 'ownerTurn' ? ownerSide : ownerSide === 'player' ? 'enemy' : 'player';
      if (tickSide !== endingSide) continue;
      addStatus(c, e.id, sid, decay === 'turn' ? -1 : -stacks);
    }
  }
}

export { nextRandom };
