/* =============================================================================
 * Core types for the battle engine.
 *
 * Two kinds of data live here:
 *
 *  1. DEFINITIONS (CardDef, EquipmentDef, EnemyDef, StatusDef, ...)
 *     Static content. Lives in the Registry. May contain functions.
 *
 *  2. STATE (BattleState and everything inside it)
 *     Plain JSON only: no functions, Maps, classes or Infinity. That is what
 *     makes states cloneable (structuredClone), saveable (JSON), replayable and
 *     searchable (AI). State only ever stores *ids* of definitions.
 * ============================================================================= */

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

export type EntityId = string; // 'player' or an enemy instance id: 'e1', 'e2', ...
export const PLAYER: EntityId = 'player';
export type Side = 'player' | 'enemy';
export type InstanceId = string; // card instance 'c12', equipment instance 'q3'

export type ZoneName = 'hand' | 'deck' | 'graveyard' | 'pitch' | 'arsenal' | 'banished' | 'inPlay';
export type CardType = 'attack' | 'action' | 'reaction';
export type Rarity = 'starter' | 'common' | 'uncommon' | 'rare';
export type DamageKind = 'attack' | 'effect';

/** Windows in which reaction cards may be played. Add new windows here. */
export type ReactionWindow = 'defend';

// ---------------------------------------------------------------------------
// Effects, conditions, triggers  (all plain data, so they can sit on the stack)
// ---------------------------------------------------------------------------

/** `{ op: 'damage', amount: 4, to: 'allEnemies' }`. Builders live in effects/fx.ts. */
export interface EffectSpec {
  op: string;
  [param: string]: any;
}

/** `{ type: 'hpBelowPct', who: 'target', pct: 0.5 }` */
export interface ConditionSpec {
  type: string;
  [param: string]: any;
}

/**
 * Who an effect applies to.
 *  - target      the enemy the player chose when playing the card
 *  - self        whoever is the source of the effect
 *  - player      the player
 *  - allEnemies  every living enemy (the "enemy side")
 *  - randomEnemy one random living enemy
 *  - eventFrom / eventTo   the `from` / `to` of the event that fired a trigger
 */
export type TargetSel = 'target' | 'self' | 'player' | 'allEnemies' | 'randomEnemy' | 'eventFrom' | 'eventTo';

export interface TriggerSpec {
  /** Event type to listen for. */
  on: EventType;
  /** Shallow field match against the event. `'$owner'` means "the entity that owns this trigger". */
  match?: Record<string, unknown>;
  /** Extra condition, evaluated when the event fires. */
  when?: ConditionSpec;
  /** Pushed on the stack when it fires. `'$stacks'` params become the owner's status stacks. */
  effects: EffectSpec[];
  text?: string;
}

// ---------------------------------------------------------------------------
// Events: the engine's *output*. A UI plays these back to animate.
// ---------------------------------------------------------------------------

export const EVENT_TYPES = [
  'battleStart', 'turnStart', 'turnEnd',
  'cardMoved', 'cardPlayed', 'abilityActivated',
  'resourcesChanged', 'apChanged',
  'damage', 'blockGained', 'healed', 'statusChanged',
  'intentSet', 'enemyActs',
  'posture', 'postureBroken', 'intentSkipped', 'intentDowngraded',
  'attackDeclared', 'defenseCommitted', 'attackResolved',
  'equipmentWorn', 'equipmentBroken',
  'entityDied', 'shuffled',
  'rewardOffered', 'rewardChosen', 'battleEnd',
  'custom',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export type MoveReason =
  | 'draw' | 'play' | 'resolve' | 'pitch' | 'defend' | 'discard'
  | 'arsenal' | 'cleanup' | 'reshuffle' | 'exhaust';

export type GameEvent =
  | { type: 'battleStart' }
  | { type: 'turnStart'; side: Side; turn: number }
  | { type: 'turnEnd'; entity: EntityId }
  | { type: 'cardMoved'; card: InstanceId; defId: string; from: ZoneName; to: ZoneName; reason: MoveReason }
  | { type: 'cardPlayed'; card: InstanceId; defId: string; cardType: CardType; from: 'hand' | 'arsenal'; target?: EntityId }
  | { type: 'abilityActivated'; equipment: InstanceId; defId: string; index: number; target?: EntityId }
  | { type: 'resourcesChanged'; delta: number; total: number }
  | { type: 'apChanged'; delta: number; total: number }
  | { type: 'damage'; from: EntityId; to: EntityId; kind: DamageKind; amount: number; reduced: number; blocked: number; /** Absorbed by the target's Posture guard (after block). */ guarded: number; hpLost: number }
  | { type: 'blockGained'; entity: EntityId; amount: number; total: number }
  | { type: 'healed'; entity: EntityId; amount: number }
  | { type: 'statusChanged'; entity: EntityId; status: string; delta: number; stacks: number }
  | { type: 'intentSet'; enemy: EntityId; intent: string | null }
  | { type: 'enemyActs'; enemy: EntityId; intent: string }
  /** An enemy's Posture changed. `value`/`max` are after the change. */
  | { type: 'posture'; entity: EntityId; delta: number; value: number; max: number; reason: PostureReason; /** Damage the guard absorbed (reason 'hit'). */ guarded?: number }
  /** Posture hit 0: the enemy's next intent will not happen. */
  | { type: 'postureBroken'; entity: EntityId }
  /** A broken enemy's turn came and its intent was lost. */
  | { type: 'intentSkipped'; enemy: EntityId; intent: string }
  /** The planned intent cost more Posture than the enemy had, so it fell back down its ladder. */
  | { type: 'intentDowngraded'; enemy: EntityId; from: string; to: string }
  | { type: 'attackDeclared'; attacker: EntityId; power: number }
  | { type: 'defenseCommitted'; cards: InstanceId[]; equipment: InstanceId[]; total: number }
  | { type: 'attackResolved'; attacker: EntityId; power: number; defense: number; hpLost: number }
  | { type: 'equipmentWorn'; equipment: InstanceId; defId: string; defenseCounters: number }
  | { type: 'equipmentBroken'; equipment: InstanceId; defId: string }
  | { type: 'entityDied'; entity: EntityId }
  | { type: 'shuffled'; zone: 'deck' }
  | { type: 'rewardOffered'; options: RewardOption[]; stage: number }
  | { type: 'rewardChosen'; option: RewardOption | null; stage: number }
  | { type: 'battleEnd'; result: 'victory' | 'defeat'; reason?: string }
  | { type: 'custom'; name: string; data?: unknown };

// Compile-time guard: EVENT_TYPES and the GameEvent union must list the same types.
type _EventsMissingFromList = Exclude<GameEvent['type'], EventType>;
type _EventsMissingFromUnion = Exclude<EventType, GameEvent['type']>;
const _eventListsMatch: [_EventsMissingFromList, _EventsMissingFromUnion] extends [never, never] ? true : never = true;
void _eventListsMatch;

// ---------------------------------------------------------------------------
// Rules (per-battle switches)
// ---------------------------------------------------------------------------

export interface Rules {
  /** Equipment zones. A name may repeat: ['weapon', 'weapon'] is two weapon zones. Equipment declares which zones it fills. */
  slots: string[];
  /** Most items of one `EquipmentDef.subtype` that may be worn at once. Unlisted subtypes are unlimited. */
  subtypeLimits: Record<string, number>;
  arsenalSize: number;
  apPerTurn: number;
  /** When the deck runs out, shuffle the graveyard back in. */
  reshuffleGraveyard: boolean;
  arsenalCanDefend: boolean;
  /** Order pitched cards go to the bottom of the deck at end of turn. */
  pitchOrder: 'pitched' | 'random';
  /** Reaction windows that are switched on. Empty = no reaction/priority layer at all. */
  reactionWindows: ReactionWindow[];
  /** Safety valve: battle is lost if it reaches this turn. */
  maxTurns: number;
  /**
   * When the player goes first, enemies' Posture is refilled at the start of the enemy's first turn
   * (and a break is undone), so the opening attack can set up or leak damage but cannot cancel
   * the enemy's first move. Has no effect when the enemy goes first.
   */
  firstTurnPostureReset: boolean;
}

export const defaultRules: Rules = {
  slots: ['head', 'chest', 'arms', 'legs', 'weapon', 'weapon'],
  subtypeLimits: { offhand: 1 },
  arsenalSize: 1,
  apPerTurn: 1,
  reshuffleGraveyard: true,
  arsenalCanDefend: true,
  pitchOrder: 'pitched',
  reactionWindows: [],
  maxTurns: 40,
  firstTurnPostureReset: true,
};

// ---------------------------------------------------------------------------
// Definitions (content)
// ---------------------------------------------------------------------------

export interface CardDef {
  id: string;
  /** Cards that are the same design in different pitch strengths share a family (see pitchVariants). Reward 'retune' moves between them. */
  family?: string;
  name: string;
  type: CardType;
  rarity?: Rarity;
  /** Resources to pay when played (paid by pitching cards from hand). */
  cost: number;
  /** Resources gained when this card is pitched. 0 = cannot be pitched. */
  pitch: number;
  /** Defense value when committed as a defender. */
  defense?: number;
  /** Action points to play. Default 1 (attack/action), 0 (reaction). */
  ap?: number;
  /** 'enemy' = player picks one living enemy when playing. Default 'none'. */
  targeting?: 'none' | 'enemy';
  keywords?: string[];
  effects: EffectSpec[];
  tags?: string[];
  /** Required for type 'reaction': the window it may be played in. */
  window?: ReactionWindow;
  /** Extra condition that must hold for the card to be playable. */
  playable?: ConditionSpec;
  /** Overrides the auto-generated rules text. */
  text?: string;
}

export interface AbilityDef {
  name: string;
  cost: number;
  ap: number;
  targeting?: 'none' | 'enemy';
  effects: EffectSpec[];
  /** Max activations per turn (default unlimited). */
  perTurn?: number;
  playable?: ConditionSpec;
  text?: string;
}

export interface EquipmentDef {
  id: string;
  name: string;
  rarity?: Rarity;
  /** Zones filled, one entry per zone. A two-hander lists ['weapon', 'weapon']. */
  slots: string[];
  /** Kind of item, capped by `rules.subtypeLimits` (e.g. 'offhand': one shield or buckler, never two). */
  subtype?: string;
  /** Defense value when committed as a defender. */
  defense?: number;
  /**
   * What blocking does to it. Default 'counter'.
   *  'none'         nothing
   *  'counter'      -1 permanent defense counter per block; destroyed at 0 defense
   *  'breakOnBlock' destroyed after one block
   */
  wear?: 'none' | 'counter' | 'breakOnBlock';
  abilities?: AbilityDef[];
  triggers?: TriggerSpec[];
  tags?: string[];
  text?: string;
}

export interface DamageInfo {
  from: EntityId;
  to: EntityId;
  kind: DamageKind;
}

/** Final = floor((base + sum(add)) * product(mult)). Order-independent. */
export interface DamageMod {
  add?: (stacks: number, info: DamageInfo) => number;
  mult?: (stacks: number, info: DamageInfo) => number;
}

export interface StatusDef {
  id: string;
  name: string;
  text?: string;
  debuff?: boolean;
  /** When it ticks: 'turn' = lose 1 stack, 'clear' = removed, 'none' = permanent. */
  decay?: 'none' | 'turn' | 'clear';
  /**
   * Whose turn END triggers the decay. Default 'ownerTurn' (right for things the owner *does*:
   * weak, might, poison). Use 'opponentTurn' for things that matter while the owner is being
   * attacked (vulnerable): they must survive until the opponent has had their turn.
   */
  decayAt?: 'ownerTurn' | 'opponentTurn';
  modify?: { damageDealt?: DamageMod; damageTaken?: DamageMod };
  triggers?: TriggerSpec[];
}

export interface IntentDef {
  id: string;
  name: string;
  /** Effects run with the enemy as source. Hostile effects default to targeting the player. */
  actions: EffectSpec[];
  /** Posture the enemy must have to do this (a threshold, not spent). Default 0. Needs `EnemyDef.posture`. */
  cost?: number;
  /** The next rung down when the enemy cannot afford this one. Required when `cost` > 0. */
  fallback?: string;
}

export type PostureReason = 'hit' | 'regain' | 'drain' | 'refill';

/** What a guard decision sees: one hit about to land on the enemy. */
export interface GuardCtx {
  /** Damage left after block, before guarding. */
  damage: number;
  hp: number;
  posture: number;
  /** Posture the enemy needs to hold to keep its current best move. */
  keep: number;
  /** Damage absorbed per Posture point spent. */
  absorb: number;
}

/**
 * Posture is an enemy's stand-in for a hand of cards: it pays for its best moves and for guarding.
 * Every hit drains at least `flinch`; guarding drains more but absorbs damage. At 0 the enemy is
 * broken and loses its next intent; at the end of that turn Posture refills as usual.
 */
export interface PostureDef {
  max: number;
  /** Damage absorbed by each Posture point spent guarding. */
  absorb: number;
  /**
   * 'never': only flinches. 'greedy': guards as much of each hit as it can.
   * 'thrifty': never spends below what its current best move needs.
   * Or a function returning how many points to spend.
   */
  guard: 'never' | 'greedy' | 'thrifty' | ((g: GuardCtx) => number);
  /** Only guard hits of at least this much. */
  minHit?: number;
  /** Posture every damaging hit drains, guarding or not. Default 1. */
  flinch?: number;
}

export type PatternDef =
  | { type: 'cycle'; order: string[] }
  | { type: 'weighted'; weights: Record<string, number>; maxRepeat?: number }
  /** Name of a function in ContentPack.intentPickers. Use for phases, conditions, bosses. */
  | { type: 'custom'; picker: string };

export interface EnemyDef {
  id: string;
  name: string;
  maxHp: number;
  intents: IntentDef[];
  pattern: PatternDef;
  /** Forced first intents, in order, before `pattern` takes over. */
  opening?: string[];
  /** Omit for an enemy with no Posture (it never guards, flinches or breaks; intent costs are ignored). */
  posture?: PostureDef;
  statuses?: Record<string, number>;
  triggers?: TriggerSpec[];
  tags?: string[];
}

export interface PickCtx {
  state: BattleState;
  enemy: EnemyState;
  def: EnemyDef;
  random(): number;
}
export type IntentPicker = (pc: PickCtx) => string;

// Rewards ------------------------------------------------------------------

/** `{ kind: 'card', defId: 'strike_1' }`, `{ kind: 'heal', amount: 10 }`, ... */
export interface RewardOption {
  kind: string;
  [k: string]: any;
}

export interface RewardEntry {
  weight: number;
  kind: string;
  /** Restrict to these definition ids. */
  ids?: string[];
  rarity?: Rarity[];
  tags?: string[];
  excludeTags?: string[];
  amount?: number;
  /** Heal: fraction of max HP (0.25 = 25%). */
  percentOfMax?: number;
  /** Heal: fraction of the HP the player has lost. */
  percentOfLost?: number;
}

/** One reward screen: pick one of `picks` options rolled from `entries`. */
export interface RewardStageDef {
  picks?: number;
  entries: RewardEntry[];
  allowSkip?: boolean;
  /** Offer every entry once, in order, instead of rolling `picks` weighted ones. */
  fixed?: boolean;
}

/**
 * A reward table is a list of screens ("stages"), taken in order; each stage's pick is applied
 * before the next stage is rolled, so later stages see the earlier picks.
 * Single-screen shorthand: put `picks`/`entries`/`allowSkip` directly on the table.
 */
export interface RewardTableDef {
  id: string;
  stages?: RewardStageDef[];
  picks?: number;
  entries?: RewardEntry[];
  allowSkip?: boolean;
}

export interface RewardKindDef {
  id: string;
  label(opt: RewardOption, reg: Registry): string;
  /** Optional detail lines for a UI (card text, what a piece of gear replaces...). `equipment` is what the player wears now. */
  describe?(opt: RewardOption, reg: Registry, equipment: EquipmentLoadout[], rules: Rules): string[];
  /**
   * All options this entry could produce; the generator picks randomly among them.
   * `loadout` is the run as it would be right now (this battle's HP and deck, with earlier reward stages applied).
   * Return [] when the option makes no sense (e.g. healing at full HP).
   */
  candidates(entry: RewardEntry, reg: Registry, rules: Rules, loadout: Loadout): RewardOption[];
  /** If set, picking this option opens a follow-up screen with these options (with Back). */
  expand?(opt: RewardOption, reg: Registry, loadout: Loadout, rules: Rules): RewardOption[];
  apply(loadout: Loadout, opt: RewardOption, reg: Registry): Loadout;
}

export interface KeywordDef {
  id: string;
  label: string;
  text: string;
  /** Effects appended after the card's own effects. */
  appendEffects?: EffectSpec[];
  /** Where the card goes after resolving (default graveyard). */
  afterPlay?: 'banished';
}

// ---------------------------------------------------------------------------
// Effect handlers
// ---------------------------------------------------------------------------

export interface ChoiceRequest {
  prompt: string;
  options: { id: string; label: string }[];
}

export type Origin = { kind: string; id?: string; defId?: string };

export interface Ctx {
  reg: Registry;
  state: BattleState; // mutable working copy
  events: GameEvent[];
  /** When set, `emit` records a snapshot of the state with every event. */
  frames?: Frame[];
}

export interface EffectCtx extends Ctx {
  source: EntityId;
  target?: EntityId;
  origin: Origin;
  /** Set when this effect was fired by a trigger. */
  trigger?: GameEvent;
}

export interface DescribeCtx {
  reg: Registry;
  /** Adjust a damage number for previews (statuses etc.). Identity when no preview. */
  dmg(amount: number): number;
}

export interface EffectMode {
  /** Who runs the effects: decides the default target of hostile ops. */
  source: 'player' | 'enemy' | 'either';
  /** Whether a primary target (`'target'`) exists here. */
  hasTarget: boolean;
}

export interface Validator {
  reg: Registry;
  where: string;
  mode: EffectMode;
  error(msg: string): void;
  effects(list: EffectSpec[] | undefined, mode?: EffectMode): void;
  condition(spec: ConditionSpec | undefined): void;
}

export interface EffectHandler<P = any> {
  /** Hostile ops default to the enemy of their source; others default to `self`. */
  hostile?: boolean | ((p: P, reg: Registry) => boolean);
  describe?(p: P, d: DescribeCtx): string;
  validate?(p: P, v: Validator): void;
  /** Return a request to pause and ask the player. Called only while no choice has been made yet. */
  needsChoice?(ec: EffectCtx, p: P): ChoiceRequest | null;
  run(ec: EffectCtx, p: P, choice?: string): void;
}

export interface ConditionHandler<P = any> {
  test(ec: EffectCtx, p: P): boolean;
  describe?(p: P): string;
  validate?(p: P, v: Validator): void;
}

// ---------------------------------------------------------------------------
// Content pack + registry
// ---------------------------------------------------------------------------

export interface ContentPack {
  cards?: CardDef[];
  equipment?: EquipmentDef[];
  enemies?: EnemyDef[];
  statuses?: StatusDef[];
  rewardTables?: RewardTableDef[];
  keywords?: KeywordDef[];
  rewardKinds?: RewardKindDef[];
  effects?: Record<string, EffectHandler>;
  conditions?: Record<string, ConditionHandler>;
  intentPickers?: Record<string, IntentPicker>;
}

export interface Registry {
  cards: Map<string, CardDef>;
  equipment: Map<string, EquipmentDef>;
  enemies: Map<string, EnemyDef>;
  statuses: Map<string, StatusDef>;
  rewardTables: Map<string, RewardTableDef>;
  keywords: Map<string, KeywordDef>;
  rewardKinds: Map<string, RewardKindDef>;
  effects: Map<string, EffectHandler>;
  conditions: Map<string, ConditionHandler>;
  intentPickers: Map<string, IntentPicker>;
}

// ---------------------------------------------------------------------------
// Loadout: what a run carries INTO a battle and takes OUT of it
// ---------------------------------------------------------------------------

export interface EquipmentLoadout {
  defId: string;
  /** 0 or negative. Added to the def's defense. */
  defenseCounters: number;
  destroyed: boolean;
}

export interface Loadout {
  name: string;
  maxHp: number;
  hp: number;
  /** Cards drawn up to at end of turn (FaB "intellect"). */
  handSize: number;
  deck: string[]; // CardDef ids
  equipment: EquipmentLoadout[];
}

export type EnemySpawn =
  | string
  | { defId: string; maxHp?: number; statuses?: Record<string, number> };

export interface BattleSetup {
  seed: number;
  loadout: Loadout;
  enemies: EnemySpawn[];
  rewardTable?: string;
  rules?: Partial<Rules>;
  /**
   * Who takes the first turn. 'player' (default): you draw your hand and act first. 'enemy': you draw
   * your hand, the battle opens with the enemy's turn, you defend, then draw back up to hand size.
   * 'choose': nothing is drawn yet; the battle waits for a `chooseInitiative` action, then draws.
   */
  initiative?: Initiative | 'choose';
}

export type Initiative = 'player' | 'enemy';

export interface BattleOutcome {
  result: 'victory' | 'defeat';
  reason?: string;
  hp: number;
  /** Same order as the input loadout. */
  equipment: EquipmentLoadout[];
  /** What was picked on each reward screen, in order (skipped screens are left out). Applied in order by applyOutcome. */
  rewards: RewardOption[];
  turns: number;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface CardInstance {
  id: InstanceId;
  defId: string;
}

export interface EquipmentInstance {
  id: InstanceId;
  defId: string;
  defenseCounters: number;
  destroyed: boolean;
}

export interface EntityBase {
  id: EntityId;
  hp: number;
  maxHp: number;
  block: number;
  statuses: Record<string, number>;
}

export interface TurnFlags {
  cardsPlayed: number;
  attacksPlayed: number;
  /** key: `${equipmentId}:${abilityIndex}` */
  abilityUses: Record<string, number>;
}

export interface PlayerState extends EntityBase {
  /** Index 0 is the top of the deck. */
  deck: CardInstance[];
  hand: CardInstance[];
  graveyard: CardInstance[];
  pitch: CardInstance[];
  arsenal: CardInstance[];
  banished: CardInstance[];
  inPlay: CardInstance[];
  equipment: EquipmentInstance[];
  ap: number;
  resources: number;
  handSize: number;
  turn: TurnFlags;
}

export interface EnemyState extends EntityBase {
  defId: string;
  name: string;
  dead: boolean;
  /** Telegraphed next action (IntentDef id), null when dead. */
  intent: string | null;
  intentHistory: string[];
  /** null for enemies without a PostureDef. */
  posture: PostureState | null;
}

export interface PostureState {
  value: number;
  /** Refills to this at the end of every enemy turn. */
  max: number;
  /** Posture hit 0 this round: the next intent is lost. */
  broken: boolean;
}

/** The attack currently being defended against. Lives outside `pending` so effects can see/modify it. */
export interface CombatState {
  attackerId: EntityId;
  power: number;
  /** Max cards (not equipment) that may defend. null = unlimited. */
  maxCardDefenders: number | null;
  bonusDefense: number;
  /** Selected defender ids (cards and equipment). */
  selected: InstanceId[];
}

export type PlayRef =
  | { kind: 'card'; cardId: InstanceId; from: 'hand' | 'arsenal' }
  | { kind: 'ability'; equipmentId: InstanceId; index: number };

/** What the engine is waiting on. `actor` is who must answer (always the player for now). */
export type Pending =
  | { kind: 'main'; actor: Side }
  | { kind: 'pay'; actor: Side; play: PlayRef; targetId?: EntityId; cost: number; pitched: boolean }
  | { kind: 'defend'; actor: Side }
  | { kind: 'arsenal'; actor: Side }
  /** Before anything is drawn: go first or second. Only when the battle is set up with initiative 'choose'. */
  | { kind: 'initiative'; actor: Side }
  | { kind: 'choose'; actor: Side; request: ChoiceRequest }
  | {
    kind: 'reward';
    actor: Side;
    options: RewardOption[];
    allowSkip: boolean;
    /** Which screen this is (0-based) and how many the table has. */
    stage: number;
    stages: number;
    /** Set while drilled into a follow-up screen: the screen `cancel` returns to. */
    back: { options: RewardOption[]; allowSkip: boolean } | null;
  };

export type QueueItem =
  | {
      kind: 'effect';
      effect: EffectSpec;
      source: EntityId;
      target?: EntityId;
      origin: Origin;
      trigger?: GameEvent;
      choice?: string;
    }
  | { kind: 'finishPlay'; cardId: InstanceId };

export type Phase =
  | 'start' | 'opening'
  | 'playerTurnStart' | 'playerMain' | 'playerTurnEnd' | 'playerArsenal' | 'playerCleanup'
  | 'enemyTurnStart' | 'enemyAct' | 'enemyTurnEnd' | 'enemyCleanup'
  | 'victory' | 'done';

export interface BattleState {
  version: 1;
  seed: number;
  rng: number;
  nextId: number;
  turn: number;
  phase: Phase;
  /** Who took the first turn; null while the player has yet to choose. */
  initiative: Initiative | null;
  /** True during the enemy's opening turn when it goes first (the turn counter does not advance after it). */
  opening: boolean;
  enemyIdx: number;
  rules: Rules;
  rewardTable: string;
  player: PlayerState;
  enemies: EnemyState[];
  /** The effect stack. The END of the array is the top. */
  queue: QueueItem[];
  pending: Pending | null;
  /** Decisions interrupted by a nested one (e.g. a reaction played during `defend`). */
  suspended: { pending: Pending; depth: number }[];
  combat: CombatState | null;
  result: 'victory' | 'defeat' | null;
  endReason: string | null;
  rewards: { stage: number; chosen: RewardOption[] } | null;
}

// ---------------------------------------------------------------------------
// Actions: the engine's *input*
// ---------------------------------------------------------------------------

export type Action =
  // pending: main (or a reaction window)
  | { type: 'play'; cardId: InstanceId; from?: 'hand' | 'arsenal'; targetId?: EntityId }
  | { type: 'activate'; equipmentId: InstanceId; index: number; targetId?: EntityId }
  | { type: 'endTurn' }
  // pending: pay
  | { type: 'pitch'; cardId: InstanceId }
  | { type: 'cancel' }
  // pending: defend
  | { type: 'toggleDefender'; id: InstanceId }
  | { type: 'confirmDefense' }
  // pending: initiative
  | { type: 'chooseInitiative'; initiative: Initiative }
  // pending: arsenal
  | { type: 'setArsenal'; cardId: InstanceId }
  | { type: 'skipArsenal' }
  // pending: choose
  | { type: 'choose'; optionId: string }
  // pending: reward
  | { type: 'pickReward'; index: number }
  | { type: 'skipReward' };

/** The world right after one event happened. Only produced when asked for (see ApplyOptions). */
export interface Frame {
  event: GameEvent;
  state: BattleState;
}

export interface ApplyOptions {
  /**
   * Also return one snapshot per event, so a UI can replay a multi-step result (an enemy turn)
   * one event at a time with the board as it was at that moment. Costs a state clone per event.
   * Frames are for display only: mid-resolution states may show a stale `pending`.
   */
  frames?: boolean;
}

export interface StepResult {
  state: BattleState;
  events: GameEvent[];
  /** Present only with `{ frames: true }`; frames[i] belongs to events[i]. */
  frames?: Frame[];
}

export class IllegalActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IllegalActionError';
  }
}

export class ContentError extends Error {
  constructor(public problems: string[]) {
    super(`Invalid content (${problems.length} problem${problems.length === 1 ? '' : 's'}):\n - ${problems.join('\n - ')}`);
    this.name = 'ContentError';
  }
}
