/* Terminal client for the battle engine.
 *
 *   npm run play                         interactive, Lone Goblin
 *   npm run play -- --encounter boss     pick a fight (see --list)
 *   npm run auto -- --seed 7             watch the greedy bot play
 *   npm run play -- --reactions          switch on the defense-reaction window (adds Parry cards)
 */

import * as readline from 'node:readline';
import { greedyBot, randomBot, playToEnd } from '../ai/bots';
import { createGameEngine, encounters, starterLoadout } from '../content';
import {
  cardLine,
  equipmentLine,
  describeIntent,
  intentLadder,
  formatEvent,
  makeRng,
  type Action,
  type BattleState,
  type Engine,
  type GameEvent,
} from '../engine';
import { cardDef, effectiveDefense, findCard, findEquipment } from '../engine/ops';

interface Args {
  seed: number;
  encounter: string;
  auto: boolean;
  random: boolean;
  reactions: boolean;
  first: boolean;
  second: boolean;
  quiet: boolean;
  list: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { seed: Math.floor(Math.random() * 100000), encounter: 'goblin', auto: false, random: false, reactions: false, first: false, second: false, quiet: false, list: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--seed') a.seed = Number(argv[++i]);
    else if (k === '--encounter') a.encounter = String(argv[++i]);
    else if (k === '--auto') a.auto = true;
    else if (k === '--random') (a.auto = true), (a.random = true);
    else if (k === '--reactions') a.reactions = true;
    else if (k === '--first') a.first = true;
    else if (k === '--second') a.second = true;
    else if (k === '--quiet') a.quiet = true;
    else if (k === '--list') a.list = true;
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error(`Unknown argument ${k} (try --help)`);
  }
  return a;
}

const HELP = `Usage: play [--encounter <name>] [--seed <n>] [--auto | --random] [--reactions] [--first | --second] [--quiet] [--list]
  --encounter  ${Object.keys(encounters).join(' | ')}
  --auto       let the greedy bot play (--random: random bot)
  --reactions  enable the 'defend' reaction window and add Parry cards to your deck
  --first      go first without being asked (default for --auto)
  --second     go second: the enemy opens, you defend with your starting hand (without --first/--second you are asked)
  --quiet      with --auto: print only the result`;

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function statusText(engine: Engine, statuses: Record<string, number>): string {
  const parts = Object.entries(statuses).map(([id, n]) => `${engine.reg.statuses.get(id)?.name ?? id} ${n}`);
  return parts.length ? ` {${parts.join(', ')}}` : '';
}

function printBoard(engine: Engine, s: BattleState): void {
  const { reg } = engine;
  const p = s.player;
  const line = '-'.repeat(72);
  console.log(`\n${line}`);
  console.log(`Turn ${s.turn}   You: HP ${p.hp}/${p.maxHp}${p.block > 0 ? `  Block ${p.block}` : ''}  AP ${p.ap}  Resources ${p.resources}${statusText(engine, p.statuses)}`);
  console.log('Equipment:');
  for (const q of p.equipment) {
    const d = reg.equipment.get(q.defId)!;
    console.log(`  ${equipmentLine(reg, d, q)}`);
  }
  if (!p.equipment.length) console.log('  (none)');
  console.log('Hand:');
  for (const ci of p.hand) console.log(`  ${cardLine(reg, cardDef(reg, ci.defId))}`);
  if (!p.hand.length) console.log('  (empty)');
  console.log('Arsenal:');
  for (const ci of p.arsenal) console.log(`  ${cardLine(reg, cardDef(reg, ci.defId))}`);
  if (!p.arsenal.length) console.log('  (empty)');
  console.log(`  [${p.arsenal.length}/${s.rules.arsenalSize} slots]   Deck ${p.deck.length}  Graveyard ${p.graveyard.length}  Pitch ${p.pitch.length}  Banished ${p.banished.length}`);
  console.log('Enemies:');
  for (const e of s.enemies) {
    if (e.dead) console.log(`  ${e.id} ${e.name}  (defeated)`);
    else if (e.posture) {
      const p = e.posture;
      const tag = p.broken ? '  [BROKEN: skips its move]' : '';
      const ladder = intentLadder(reg, e)
        .map((r) => `${r.current ? '>' : ' '} ${r.intent.name} (${r.cost > 0 ? `needs ${r.cost}` : 'free'})${r.affordable ? '' : ' x'}`)
        .join('\n        ');
      console.log(`  ${e.id} ${e.name}  HP ${e.hp}/${e.maxHp}  Block ${e.block}  Posture ${p.value}/${p.max}${tag}${statusText(engine, e.statuses)}\n      next: ${describeIntent(reg, s, e)}\n      ladder:\n        ${ladder}`);
    } else console.log(`  ${e.id} ${e.name}  HP ${e.hp}/${e.maxHp}  Block ${e.block}${statusText(engine, e.statuses)}\n      next: ${describeIntent(reg, s, e)}`);
  }
  if (s.combat) {
    const sel = s.combat.selected.reduce((n, id) => {
      const c = findCard(s, id);
      if (c) return n + (cardDef(reg, c.card.defId).defense ?? 0);
      const q = findEquipment(s, id);
      return n + (q ? effectiveDefense(reg, q) : 0);
    }, s.combat.bonusDefense);
    const who = s.enemies.find((e) => e.id === s.combat?.attackerId)?.name ?? s.combat.attackerId;
    console.log(`\n>> ${who} attacks for ${s.combat.power}. Defense committed: ${sel}${s.combat.maxCardDefenders !== null ? `  (max ${s.combat.maxCardDefenders} card defenders)` : ''}`);
  }
  console.log(line);
}

function labelAction(engine: Engine, s: BattleState, a: Action): string {
  const { reg } = engine;
  const cardName = (id: string) => reg.cards.get((findCard(s, id) as { card: { defId: string } }).card.defId)!.name;
  const enemyName = (id?: string) => (id ? ` -> ${s.enemies.find((e) => e.id === id)?.name ?? id} (${id})` : '');
  switch (a.type) {
    case 'play': {
      const d = cardDef(reg, (findCard(s, a.cardId) as { card: { defId: string } }).card.defId);
      return `Play ${d.name} (cost ${d.cost})${a.from === 'arsenal' ? ' [from arsenal]' : ''}${enemyName(a.targetId)}${d.type === 'reaction' ? ' [reaction]' : ''}`;
    }
    case 'activate': {
      const q = findEquipment(s, a.equipmentId)!;
      const d = reg.equipment.get(q.defId)!;
      const ab = d.abilities![a.index]!;
      return `Use ${d.name}: ${ab.name} (cost ${ab.cost})${enemyName(a.targetId)}`;
    }
    case 'endTurn': return 'End turn';
    case 'pitch': {
      const d = cardDef(reg, (findCard(s, a.cardId) as { card: { defId: string } }).card.defId);
      return `Pitch ${d.name} (+${d.pitch} resource)`;
    }
    case 'cancel': return s.pending?.kind === 'reward' ? 'Back' : 'Cancel';
    case 'toggleDefender': {
      const on = s.combat?.selected.includes(a.id) ? '[x]' : '[ ]';
      const c = findCard(s, a.id);
      if (c) return `${on} Defend with ${cardName(a.id)} (def ${cardDef(reg, c.card.defId).defense})`;
      const q = findEquipment(s, a.id)!;
      return `${on} Defend with ${reg.equipment.get(q.defId)!.name} (def ${effectiveDefense(reg, q)})`;
    }
    case 'confirmDefense': return 'Confirm defense';
    case 'setArsenal': return `Put ${cardName(a.cardId)} in the arsenal`;
    case 'skipArsenal': return 'Do not set an arsenal card';
    case 'choose': {
      const p = s.pending;
      return p?.kind === 'choose' ? `${p.request.options.find((o) => o.id === a.optionId)?.label} (${a.optionId})` : a.optionId;
    }
    case 'pickReward': {
      const p = s.pending;
      return p?.kind === 'reward' ? engine.rewardLabel(p.options[a.index]!) : `reward ${a.index}`;
    }
    case 'skipReward': return 'Skip the reward';
    case 'chooseInitiative': return a.initiative === 'player' ? 'Go first (attack right away)' : 'Go second (defend and observe)';
  }
}

function promptHeader(s: BattleState): string {
  const p = s.pending;
  switch (p?.kind) {
    case 'main': return 'Your action:';
    case 'pay': return `Pay the cost (need ${p.cost}, have ${s.player.resources}). Pitch a card:`;
    case 'defend': return 'Choose defenders (toggle), then confirm:';
    case 'initiative': return 'Who goes first?';
    case 'arsenal': return 'End of turn: put a card in your arsenal?';
    case 'choose': return `${p.request.prompt}:`;
    case 'reward': return p.back ? 'Choose which card to retune:' : p.stages > 1 ? `Victory! Reward ${p.stage + 1} of ${p.stages}:` : 'Victory! Choose a reward:';
    default: return '';
  }
}

function printEvents(engine: Engine, s: BattleState, events: GameEvent[]): void {
  for (const e of events) {
    const t = formatEvent(engine.reg, s, e);
    if (t) console.log(t);
  }
}

function summary(engine: Engine, s: BattleState): void {
  const o = engine.outcome(s)!;
  console.log(`\nResult: ${o.result.toUpperCase()}${o.reason ? ` (${o.reason})` : ''} in ${o.turns} turn${o.turns === 1 ? '' : 's'}. HP left: ${o.hp}.`);
  const worn = o.equipment.filter((q) => q.defenseCounters < 0 || q.destroyed);
  for (const q of worn) console.log(`  ${engine.reg.equipment.get(q.defId)!.name}: ${q.destroyed ? 'destroyed' : `${q.defenseCounters} defense`}`);
  for (const r of o.rewards) console.log(`  Reward: ${engine.rewardLabel(r)}`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return void console.log(HELP);
  if (args.list) {
    for (const [id, e] of Object.entries(encounters)) console.log(`${id.padEnd(8)} ${e.name}: ${e.enemies.join(', ')}`);
    return;
  }
  const enc = encounters[args.encounter];
  if (!enc) throw new Error(`Unknown encounter '${args.encounter}'. Try --list.`);

  const engine = createGameEngine();
  const loadout = starterLoadout();
  if (args.reactions) loadout.deck.push('parry_2', 'parry_2');
  let { state, events } = engine.start({
    seed: args.seed,
    loadout,
    enemies: enc.enemies,
    rewardTable: enc.rewardTable,
    initiative: args.second ? 'enemy' : args.first || args.auto ? 'player' : 'choose',
    rules: args.reactions ? { reactionWindows: ['defend'] } : undefined,
  });
  console.log(`${enc.name}  (seed ${args.seed})`);

  if (args.auto) {
    const bot = args.random ? randomBot : greedyBot;
    if (!args.quiet) printEvents(engine, state, events);
    const run = playToEnd(engine, state, bot, makeRng(args.seed), (_a, evs, st) => {
      if (!args.quiet) printEvents(engine, st, evs);
    });
    summary(engine, run.state);
    return;
  }

  const rl = readline.createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (): Promise<string | null> => {
    process.stdout.write('> ');
    const r = await lines.next();
    return r.done ? null : r.value;
  };
  printEvents(engine, state, events);

  while (!engine.outcome(state)) {
    printBoard(engine, state);
    const acts = engine.legalActions(state);
    console.log(promptHeader(state));
    acts.forEach((a, i) => {
      console.log(`  ${String(i + 1).padStart(2)}) ${labelAction(engine, state, a)}`);
      if (a.type === 'pickReward' && state.pending?.kind === 'reward') {
        for (const d of engine.rewardDetail(state.pending.options[a.index]!, state.player.equipment, state.rules)) console.log(`        ${d}`);
      }
    });
    const input = await ask();
    if (input === null || input.trim().toLowerCase() === 'q') {
      console.log('\nBye.');
      rl.close();
      return;
    }
    const nums = input.trim().split(/[\s,]+/).map(Number);
    const picks = nums.map((n) => acts[n - 1]);
    // "1 3" toggles several defenders at once; every other decision takes one number.
    const multi = nums.length > 1 && picks.every((a) => a?.type === 'toggleDefender');
    if (!picks.length || picks.some((a) => !a) || (nums.length > 1 && !multi)) {
      console.log('Enter the number of an action (or q to quit).' + (state.pending?.kind === 'defend' ? ' Several defenders at once: "1 3".' : ''));
      continue;
    }
    console.log('');
    for (const chosen of picks as Action[]) {
      const r = engine.apply(state, chosen);
      state = r.state;
      printEvents(engine, state, r.events);
    }
  }
  summary(engine, state);
  rl.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
