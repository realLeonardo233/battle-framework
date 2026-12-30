# Battle framework

A headless, single-battle engine for a roguelike deckbuilder: play cards, pitch cards to pay costs, equip gear in slots, keep a card in the arsenal, fight enemies that telegraph their next move, then pick a reward. It has no graphics. It takes actions in and gives events out, so any UI (or a bot, or a test) can drive it.

The example content (cards, enemies, gear) is original placeholder content. Its numbers are untuned.

```bash
npm install
npm test                                  # all tests
npm run typecheck
npm run play -- --encounter goblin        # interactive terminal battle
npm run auto -- --encounter boss --seed 3 # a bot plays it
npm run play -- --list                    # encounters
npm run dev                               # browser UI at http://localhost:5173
npm run build                             # static build of the UI into dist/
```
Flags: `--seed <n>`, `--encounter <name>`, `--auto` / `--random` (bot), `--reactions` (turns on the defend reaction window and adds Parry cards), `--quiet`.

## The loop

```ts
import { createGameEngine, encounters, starterLoadout } from './src/content';

const engine = createGameEngine();                       // your content + the built-ins
let { state, events } = engine.start({
  seed: 1,
  loadout: starterLoadout(),
  enemies: [{ defId: 'goblin_raider' }],
  rewardTable: 'default',
});

while (!engine.outcome(state)) {
  const actions = engine.legalActions(state);            // everything the player may do right now
  ({ state, events } = engine.apply(state, actions[0])); // pure: returns a NEW state + events
}
const outcome = engine.outcome(state);                   // { result, hp, equipment, reward, turns }
const nextLoadout = engine.applyOutcome(loadout, outcome);
```

Three properties to rely on:

- **`apply` is pure.** It never mutates the state you pass in. Undo, replay, AI lookahead and save/load come free.
- **State is plain JSON** (no functions, Maps or Infinity). `JSON.stringify(state)` is a valid save game, even mid-decision.
- **It is deterministic.** The RNG lives in `state.rng`, so the same seed and the same actions always give the same battle.

`engine.legalActions(state)` is the single source of truth for what is allowed. Build your UI buttons from it, and a bad action throws `IllegalActionError`.

## Turn structure

`start` → player turn (draw up, gain AP, `main`) → end of turn (arsenal prompt, pitched cards go to the deck bottom, hand refills to `handSize`) → enemy turn (each living enemy runs its **telegraphed intent**, then picks the next one) → repeat. The battle ends at victory (then a reward prompt), defeat, or `rules.maxTurns`.

The engine runs on its own until it needs the player. That moment is `state.pending`:

| `pending.kind` | Meaning | Actions |
|---|---|---|
| `main` | Your turn | `play`, `activate`, `endTurn` |
| `pay` | A card costs more than you have floating | `pitch`, `cancel` |
| `defend` | An enemy attack is incoming | `toggleDefender`, `confirmDefense` |
| `arsenal` | End of turn, free arsenal slot | `setArsenal`, `skipArsenal` |
| `choose` | An effect asked a question (e.g. discard which?) | `choose` |
| `reward` | Victory (one screen at a time) | `pickReward`, `skipReward`, `cancel` (Back, on a follow-up screen) |

Costs are paid by pitching cards from hand; the pitch value becomes resources. Leftover resources float until end of turn. Every `pending` has an `actor` field (always `player` today), which is the seam for adding opponent decisions later.

## Adding content

Everything is data in a `ContentPack`. Registering it validates it and reports **all** mistakes at once (`ContentError`): unknown ops, statuses or intents, functions hidden inside effect data, duplicate ids, impossible reward tables.

### A card
```ts
// src/content/cards.ts
{ id: 'fireball', name: 'Fireball', type: 'attack', cost: 2, pitch: 1, defense: 0,
  rarity: 'rare', targeting: 'enemy',
  effects: [fx.damage(9), fx.status('burn', 2)] },
```
`pitchVariants({...})` in `content/helpers.ts` makes the three pitch strengths of one design (`strike_1/_2/_3`). Keywords such as `goAgain` and `exhaust` go in `keywords: [...]`. Rules text is generated from `effects`, so you never write card text by hand.

Effect builders (`fx`): `damage block heal loseHp draw discard gainAP gainResource status attack defenseBonus when custom`. Conditions (`cond`): `hpBelowPct hasStatus playedThisTurn handEmpty`.

### An enemy
```ts
{ id: 'slime', name: 'Slime', maxHp: 30,
  intents: [
    { id: 'splat', name: 'Splat', actions: [fx.attack(6)] },
    { id: 'ooze',  name: 'Ooze',  actions: [fx.block(5), fx.status('weak', 1)] },
  ],
  pattern: { type: 'weighted', weights: { splat: 3, ooze: 1 }, maxRepeat: 2 } }
```
Patterns: `cycle` (fixed order, optional `opening`), `weighted` (with `maxRepeat`), `custom` (a named function in `pack.intentPickers`, for bosses that react to HP or state). `fx.attack(power, { hits, maxCardDefenders })` opens the defend decision once per hit.

### Equipment
**What happens to gear:** equipping something into an occupied slot permanently discards the old item (there is no inventory). Gear that wears out is marked `destroyed`: it stays in the loadout, occupying its slot and doing nothing, until a new item in that slot replaces it. `applyOutcome` carries wear between battles, and `describeEquipment(reg, def, instance)` shows current (worn) defense.

```ts
{ id: 'buckler', name: 'Buckler', slots: ['weapon'], subtype: 'offhand', defense: 2, wear: 'counter' }
```
`slots` lists every zone it fills, one entry per zone. There are two `weapon` zones (`rules.slots` may repeat a name), so a one-hander lists `['weapon']` and a two-hander `['weapon', 'weapon']`. `subtype` plus `rules.subtypeLimits` caps a kind of item (`offhand: 1` means one shield or buckler, never two). When a new item does not fit, the reward screen asks what to replace if there is more than one way to make room (`equipPlans`). Defending with it wears it (`counter`, default: loses 1 defense each use; `breakOnBlock`; `none`). `abilities` add activated weapon attacks (`perTurn` limits), and `triggers` react to events. Slot names live in `rules.slots`.

### A status
```ts
{ id: 'burn', name: 'Burn', debuff: true, decay: 'turn',
  text: 'Lose 1 HP per stack at end of turn.',
  triggers: [{ on: 'turnEnd', match: { entity: '$owner' }, effects: [fx.loseHp('$stacks', 'self')] }] }
```
Statuses can also change damage declaratively: `modify: { damageDealt: { add, mult }, damageTaken: { mult } }`, combined as `floor((base + Σadd) × Πmult)`. `decay: 'turn'` loses one stack per turn. **`decayAt`** says whose turn end ticks it: `'ownerTurn'` (default) or `'opponentTurn'`. Vulnerable uses `'opponentTurn'` so it lasts through the attacks it is meant to affect. Inside trigger effects, `'$stacks'` is the stack count and `'$owner'` the holder.

### A brand-new effect, condition, keyword, reward kind
These need a few lines of code, not engine changes. `test/extensibility.test.ts` is a working example of each:
```ts
effects: {
  siphon: {
    hostile: true,
    describe: (p) => `Deal ${p.amount}, gain that much Block.`,
    validate: (p, v) => { if (typeof p.amount !== 'number') v.error("needs 'amount'"); },
    run(ec, p) {
      const lost = dealDamage(ec, { from: ec.source, to: ec.target!, amount: p.amount, kind: 'effect' });
      gainBlock(ec, ec.source, lost);
    },
  },
},
```
Use it as `fx.custom('siphon', { amount: 4 })`. A handler may also implement `needsChoice` to pause and ask the player. The helpers `dealDamage`, `gainBlock`, `heal`, `addStatus`, `drawCards`, `moveCard`, `emit`, `resolveTargets` are exported from `src/engine`. Always go through them so damage modifiers, triggers and animation events keep working.

### Rewards
A reward table is a list of **screens** (`stages`). Each pick is applied before the next screen is rolled, so later screens see earlier picks (a card you just won can be retuned on screen 2).

```ts
{ id: 'default', stages: [
  { picks: 3, entries: [{ weight: 6, kind: 'card', rarity: ['common'] }, { weight: 2, kind: 'equipment', rarity: ['common'] }] },
  { fixed: true, allowSkip: true, entries: [{ weight: 1, kind: 'heal', percentOfMax: 0.25 }, { weight: 1, kind: 'retune' }] },
]}
```
A stage rolls `picks` weighted entries, or with `fixed: true` offers every entry once. `allowSkip` defaults to true. A screen with nothing to offer (healing at full HP, retuning a deck with no variants) is skipped silently; if no screens are left the battle simply ends. The single-screen shorthand `{ id, picks, entries, allowSkip }` still works.

Built-in kinds:
- `card`, `equipment`, `maxHp`.
- `heal`: `amount` (flat), `percentOfMax`, or `percentOfLost` (a fraction of the HP you are missing). Never offers more than you are missing, and is not offered at full HP.
- `retune`: moves one card in the deck to the neighbouring pitch strength of the same design. Cards that are the same design share a `family` (`pitchVariants` sets it for you), and a move only goes one step (pitch 1 <-> 2 <-> 3). Picking Retune opens a follow-up screen listing every concrete move (`{ kind: 'retune', from, to }`) with Back (`cancel`). The whole deck counts, including cards played or discarded this battle.

A kind can opt in to a follow-up screen with `expand(opt, reg, loadout)`, to show detail with `describe(opt, reg, equipment)`, and to hide itself by returning `[]` from `candidates(entry, reg, rules, loadout)`. `loadout` is the run as it is right now. Add your own kinds with `pack.rewardKinds` (`gold` in the extensibility test).

`BattleOutcome.rewards` is the list of picks in order (skipped screens leave nothing); `applyOutcome` applies them in order. For UIs, `engine.rewardDetail(option, equipmentWorn)` returns the lines to show under an option: full card text, gear stats, which worn items a new piece would replace, or the before/after of a retune. Starter-rarity cards never drop. Reaction cards are only offered when their window is enabled.

## For your UI: the event stream

Every `apply` returns `events` in the order things happened: `cardMoved`, `damage` (with `amount`, `blocked`, `hpLost`), `statusChanged`, `intentSet`, `attackDeclared`, `defenseCommitted`, `equipmentWorn`, `entityDied`, `rewardOffered`, `battleEnd`, and so on (full list: `EVENT_TYPES` in `types.ts`, kept in sync with the type at compile time). Animate from events, then render `state` as the ground truth. `formatEvent(event, state, reg)` turns an event into log text. Descriptions come from `describeCard`, `describeEquipment`, `describeIntent`.

**Frames, for step-by-step playback.** `engine.apply(state, action, { frames: true })` also returns `frames: { event, state }[]`, one full board snapshot per event, so a UI can replay a long resolution (an enemy turn) one beat at a time instead of jumping to the end. It is opt-in because it clones the state per event. `src/ui/model.ts` has `planPlayback(frames)` that turns frames into timed steps.

## The browser UI (`src/ui`)

Vite + React, importing the engine and content directly (no server). The UI never decides what is legal: it calls `engine.legalActions(state)` and maps each action onto something clickable (`model.ts` has the small helpers: `playsFor`, `canPitch`, `previewDefense`, ...). Pure logic is in `model.ts` and is unit tested; components are thin.

```
App.tsx      menu <-> battle, carries the Loadout between fights (saved in localStorage)
Menu.tsx     pick an encounter, seed, deck and gear overview
Battle.tsx   board, prompt bar per decision kind, hand, arsenal, equipment, piles, log, result
Rewards.tsx  reward and retune screens (uses engine.rewardDetail)
useBattle.ts owns the real state and replays frames with floating numbers
parts.tsx    CardView, EquipmentView, HpBar, StatusChips
```
Keys: `E` end turn, `Enter` confirm defense, `Esc` cancel, `Space` skip the replay. New cards, enemies and gear need no UI work: they are drawn from their definitions.

## Between battles: the Loadout boundary

A battle takes a `Loadout` (`hp`, `maxHp`, `handSize`, `deck: string[]`, `equipment[]`) and returns a `BattleOutcome`. `engine.applyOutcome(loadout, outcome)` returns a **new** loadout with HP, equipment wear and the chosen reward folded in, and never edits the old one. Map, shops and events (your run layer) only ever touch the `Loadout`; the battle code does not need to know they exist.

## Posture: the enemy's stand-in for a hand of cards

Enemies have no hand, so Posture gives the player a reason to attack *how* as well as *how much*. Give an enemy `posture: { max, absorb, guard }` and a **ladder** of intents:

```ts
posture: { max: 3, absorb: 2, guard: 'thrifty' },   // flinch 1
intents: [
  { id: 'smash', cost: 2, fallback: 'stab', actions: [fx.attack(10)] },   // needs 2 Posture
  { id: 'stab',  cost: 1, fallback: 'jeer', actions: [fx.attack(6)] },
  { id: 'jeer',  actions: [fx.applyStatus('weak', 1)] },                   // free: the bottom rung
]
```

- **Cost is a threshold, not spent.** At the start of its move the enemy does the best rung of the chain it can afford (`intentDowngraded` event). The chain must end at cost 0.
- **Hits drain Posture.** Each player attack drains at least `flinch` (default 1), or more if the enemy guards: a guarded point absorbs `absorb` damage before HP. Order: damage modifiers, Block, guard, HP. Poison and other effect damage never flinch or get guarded.
- **Guard styles:** `'never'` (only flinches), `'greedy'` (spends all it needs), `'thrifty'` (never dips below the cost of its current move, and never spends its last point), or a function `(ctx) => points`. `minHit` ignores small hits. There is no survival instinct: policy is followed even when the hit would kill.
- **Break.** Posture reaching 0 breaks the enemy: its *next intent is lost* (not delayed; the cycle advances). Everything else in that turn still happens.
- **No recovery penalty.** Posture refills to max at the end of the broken turn, so a player who can break the enemy every turn gets to. Balance that with `max`, `absorb` and the guard style.
- **Effects:** `fx.gainPosture(n)` (enemy buffs itself) and `fx.drainPosture(n)` (a card that unbalances, usable for future Pierce or Disrupt cards). `DealDamageOpts.unguardable` skips guarding.
- **Events:** `posture`, `postureBroken`, `intentSkipped`, `intentDowngraded`. Helpers `intentLadder`, `effectiveIntentId` are exported for UIs.

## Going first or second

`BattleSetup.initiative` is `'player'` (default), `'enemy'`, or `'choose'`. With `'choose'` the battle starts with enemies and their intents in place but **nothing drawn**, waits for the action `{ type: 'chooseInitiative', initiative }` (pending kind `'initiative'`), then draws the opening hand and continues as below. The browser asks with a popup right after Start fight; the CLI asks unless you pass `--first` or `--second`.

- **Player first:** the battle opens on your turn and Posture works as usual, but enemies' Posture is refilled (and a break undone) when the enemy's first turn begins (`rules.firstTurnPostureReset`, default on). Your opening turn can set up or leak damage, but it cannot cancel the enemy's first move.
- **Enemy first:** the enemy takes the opening turn while you defend with your starting hand. After it you draw back up to hand size, then take turn 1 (the opening enemy turn does not use up a turn number).

## Bringing back reactions and priority

The layer is cut down but not removed.

- **Reactions are already there, switched off.** `rules.reactionWindows: ['defend']` (or the CLI flag `--reactions`) lets the player play `type: 'reaction'` cards with `window: 'defend'` while an attack is incoming. They use the same pay and resolve path as any card. A reaction played inside `defend` pushes the decision onto `state.suspended`; `settle()` restores it after the reaction resolves. A paid reaction nests a `pay` decision inside the `defend` one (`cancel` rolls it back), and all of it survives save/load.
- **The attack in flight lives in `state.combat`**, outside `pending`, so reaction effects can modify it (`fx.defenseBonus`). Enemy actions queued behind the attack wait until defense is done.
- **To add a window** (say `'enemyAttackDeclared'` or a reaction to your own cards): add the name to `ReactionWindow` in `types.ts`, then open it in `battle.ts` the way `defend` does, by pushing a pending decision with an actor, and list its legal reactions in `legalActions`.
- **To add true priority** (the enemy answering your play): decisions already carry an `actor`, and the effect queue is a real LIFO stack (`state.queue`, top = end of array). Let a window push a pending decision with `actor: 'enemy'` and have an enemy policy answer it the same way the bots answer the player's.

## Layout

```
src/engine/   types.ts (all the types, read this first), battle.ts (phases, legal actions),
              combat.ts (defense), effects.ts (built-in ops), ops.ts (helpers custom ops use),
              rewards.ts, validate.ts, registry.ts, describe.ts, rng.ts, index.ts
src/content/  your game: cards, enemies, equipment, statuses, rewards, hero, encounters
src/ai/       randomBot, greedyBot (also used by the fuzz tests)
src/cli/      the terminal client
src/ui/       the browser client (see above)
test/         helpers.ts has a tiny content pack with known numbers; use it for exact assertions
```

## Know before you build on it

- **The player has no block in the example content.** The engine still supports it (`fx.block` on the player, block from equipment triggers), and enemies use it, but no example card or gear grants it. Mitigation comes from defending with cards and equipment. Dedicated defenders are `Guard` and `Iron Skin`: `playable: cond.never()` cards that can only be pitched or used to defend (the `never` condition is built in). To bring player block back, add cards that use `fx.block`.
- **Balance is a placeholder.** With the greedy bot, the tutorial Goblin Scout is almost harmless and the boss almost never loses (~1% win). Tune it to taste.
- **Simplifications by design:** one player, no reaction or priority layer by default, enemy turns are fully scripted (no enemy hand), `rules.maxTurns` (40) ends stalled fights as defeats.
- **Tests** cover rules, defense, arsenal, enemies, statuses, rewards, choices, reactions, content validation, extensibility, and fuzz runs (288 bot-played battles with invariant checks after every action: card conservation, bounds, JSON round-trip, determinism, and that `legalActions` matches what `apply` accepts).
