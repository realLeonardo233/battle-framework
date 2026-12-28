/* Content validation. Runs once when the registry is built and reports EVERY
 * problem at once (unknown ids, typos in op names, targeting mistakes, functions
 * hiding inside effect data, ...) so content errors never surface mid-battle. */

import {
  EVENT_TYPES,
  type ConditionSpec,
  type EffectMode,
  type EffectSpec,
  type Registry,
  type TriggerSpec,
  type Validator,
} from './types';

const TARGET_SELS = ['target', 'self', 'player', 'allEnemies', 'randomEnemy', 'eventFrom', 'eventTo'];
const CARD_TYPES = ['attack', 'action', 'reaction'];

function checkPlain(value: unknown, path: string, errs: string[]): void {
  if (value === null || value === undefined) return;
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return;
    case 'number':
      if (!Number.isFinite(value)) errs.push(`${path} is ${value} (effects must be plain JSON data)`);
      return;
    case 'object': {
      if (Array.isArray(value)) {
        value.forEach((v, i) => checkPlain(v, `${path}[${i}]`, errs));
        return;
      }
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        errs.push(`${path} is a class instance (effects must be plain JSON data)`);
        return;
      }
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) checkPlain(v, `${path}.${k}`, errs);
      return;
    }
    default:
      errs.push(`${path} is a ${typeof value} (effects must be plain JSON data; put logic in a registered op)`);
  }
}

export function validateRegistry(reg: Registry): string[] {
  const problems: string[] = [];

  const makeValidator = (where: string, mode: EffectMode): Validator => {
    const v: Validator = {
      reg,
      where,
      mode,
      error: (msg) => problems.push(`${where}: ${msg}`),
      effects: (list, m) => {
        if (list === undefined) return;
        const useMode = m ?? mode;
        if (!Array.isArray(list)) return v.error('effects must be an array');
        list.forEach((spec, i) => checkEffect(spec, `${where}.effects[${i}]`, useMode));
      },
      condition: (spec) => checkCondition(spec, where, mode),
    };
    return v;
  };

  function checkCondition(spec: ConditionSpec | undefined, where: string, mode: EffectMode): void {
    if (!spec || typeof spec.type !== 'string') {
      problems.push(`${where}: condition needs a 'type'`);
      return;
    }
    const h = reg.conditions.get(spec.type);
    if (!h) {
      problems.push(`${where}: unknown condition '${spec.type}'`);
      return;
    }
    const errs: string[] = [];
    checkPlain(spec, `${where}.cond`, errs);
    problems.push(...errs.map((e) => `${where}: ${e}`));
    h.validate?.(spec, makeValidator(`${where}.cond(${spec.type})`, mode));
  }

  function checkEffect(spec: EffectSpec, where: string, mode: EffectMode): void {
    if (!spec || typeof spec.op !== 'string') {
      problems.push(`${where}: effect needs an 'op' string`);
      return;
    }
    const w = `${where} (${spec.op})`;
    const h = reg.effects.get(spec.op);
    if (!h) {
      problems.push(`${w}: unknown effect op '${spec.op}'`);
      return;
    }
    const errs: string[] = [];
    checkPlain(spec, w, errs);
    problems.push(...errs);

    if (spec.to !== undefined && !TARGET_SELS.includes(spec.to)) {
      problems.push(`${w}: unknown target '${spec.to}' (use ${TARGET_SELS.join(' | ')})`);
    }
    const hostile = typeof h.hostile === 'function' ? h.hostile(spec, reg) : !!h.hostile;
    const to: string | undefined =
      spec.to ?? (hostile ? (mode.source === 'player' ? 'target' : mode.source === 'enemy' ? 'player' : undefined) : 'self');
    if (to === undefined) {
      problems.push(`${w}: needs an explicit 'to' here (the owner could be the player or an enemy)`);
    } else if (to === 'target' && !mode.hasTarget) {
      problems.push(`${w}: aims at 'target' but nothing is targeted. Set targeting: 'enemy' or use an explicit 'to'`);
    }
    h.validate?.(spec, makeValidator(w, mode));
  }

  function checkTriggers(triggers: TriggerSpec[] | undefined, where: string): void {
    triggers?.forEach((t, i) => {
      const w = `${where}.triggers[${i}]`;
      if (!(EVENT_TYPES as readonly string[]).includes(t.on)) problems.push(`${w}: unknown event '${t.on}'`);
      const mode: EffectMode = { source: 'either', hasTarget: false };
      if (t.when) checkCondition(t.when, w, mode);
      if (!Array.isArray(t.effects) || t.effects.length === 0) problems.push(`${w}: needs at least one effect`);
      else t.effects.forEach((e, j) => checkEffect(e, `${w}.effects[${j}]`, mode));
    });
  }

  const int = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

  // Cards ------------------------------------------------------------------
  for (const d of reg.cards.values()) {
    const w = `card '${d.id}'`;
    if (!CARD_TYPES.includes(d.type)) problems.push(`${w}: unknown type '${d.type}'`);
    if (!int(d.cost) || d.cost < 0) problems.push(`${w}: cost must be an integer >= 0`);
    if (!int(d.pitch) || d.pitch < 0) problems.push(`${w}: pitch must be an integer >= 0`);
    if (d.defense !== undefined && (!int(d.defense) || d.defense < 0)) problems.push(`${w}: defense must be an integer >= 0`);
    if (d.ap !== undefined && (!int(d.ap) || d.ap < 0)) problems.push(`${w}: ap must be an integer >= 0`);
    for (const k of d.keywords ?? []) if (!reg.keywords.has(k)) problems.push(`${w}: unknown keyword '${k}'`);
    if (d.type === 'reaction' && !d.window) problems.push(`${w}: reaction cards need a 'window'`);
    if (d.type !== 'reaction' && d.window) problems.push(`${w}: only reaction cards use 'window'`);
    const mode: EffectMode = { source: 'player', hasTarget: d.targeting === 'enemy' };
    d.effects.forEach((e, i) => checkEffect(e, `${w}.effects[${i}]`, mode));
    if (d.playable) checkCondition(d.playable, w, mode);
  }

  // Equipment --------------------------------------------------------------
  for (const d of reg.equipment.values()) {
    const w = `equipment '${d.id}'`;
    if (!d.slots?.length) problems.push(`${w}: needs at least one slot`);
    if (d.defense !== undefined && (!int(d.defense) || d.defense < 0)) problems.push(`${w}: defense must be an integer >= 0`);
    d.abilities?.forEach((a, i) => {
      const aw = `${w}.abilities[${i}] '${a.name}'`;
      if (!int(a.cost) || a.cost < 0) problems.push(`${aw}: cost must be an integer >= 0`);
      if (!int(a.ap) || a.ap < 0) problems.push(`${aw}: ap must be an integer >= 0`);
      const mode: EffectMode = { source: 'player', hasTarget: a.targeting === 'enemy' };
      a.effects.forEach((e, j) => checkEffect(e, `${aw}.effects[${j}]`, mode));
      if (a.playable) checkCondition(a.playable, aw, mode);
    });
    checkTriggers(d.triggers, w);
  }

  // Statuses ---------------------------------------------------------------
  for (const d of reg.statuses.values()) checkTriggers(d.triggers, `status '${d.id}'`);

  // Enemies ----------------------------------------------------------------
  for (const d of reg.enemies.values()) {
    const w = `enemy '${d.id}'`;
    if (!(d.maxHp > 0)) problems.push(`${w}: maxHp must be > 0`);
    if (!d.intents.length) problems.push(`${w}: needs at least one intent`);
    const ids = new Set<string>();
    for (const it of d.intents) {
      if (ids.has(it.id)) problems.push(`${w}: duplicate intent id '${it.id}'`);
      ids.add(it.id);
      const mode: EffectMode = { source: 'enemy', hasTarget: false };
      it.actions.forEach((e, i) => checkEffect(e, `${w}.intents['${it.id}'].actions[${i}]`, mode));
    }
    const known = (id: string, what: string) => {
      if (!ids.has(id)) problems.push(`${w}: ${what} references unknown intent '${id}'`);
    };
    // Posture: definition, then every intent's cost and fallback ladder.
    const pd = d.posture;
    if (pd) {
      if (!int(pd.max) || pd.max < 1) problems.push(`${w}: posture.max must be an integer >= 1`);
      if (!(pd.absorb > 0)) problems.push(`${w}: posture.absorb must be > 0`);
      if (pd.flinch !== undefined && !(pd.flinch >= 0)) problems.push(`${w}: posture.flinch must be >= 0`);
      if (pd.recovery !== undefined && !ids.has(pd.recovery)) problems.push(`${w}: posture.recovery references unknown intent '${pd.recovery}'`);
      if (!(typeof pd.guard === 'function' || pd.guard === 'never' || pd.guard === 'greedy' || pd.guard === 'thrifty')) problems.push(`${w}: posture.guard must be 'never', 'greedy', 'thrifty' or a function`);
    }
    for (const it of d.intents) {
      const iw = `${w}.intents['${it.id}']`;
      const cost = it.cost ?? 0;
      if (!int(cost) || cost < 0) problems.push(`${iw}: cost must be an integer >= 0`);
      if (!pd) {
        if (cost > 0 || it.fallback) problems.push(`${iw}: cost/fallback only work on an enemy with 'posture'`);
        continue;
      }
      if (cost > pd.max) problems.push(`${iw}: cost ${cost} is more than the enemy can ever have`);
      if (cost > 0 && !it.fallback) problems.push(`${iw}: cost > 0 needs a 'fallback' intent for when the enemy cannot pay`);
      if (it.fallback && !ids.has(it.fallback)) problems.push(`${iw}: fallback references unknown intent '${it.fallback}'`);
      // Walk the ladder: it must end in an intent that costs nothing, without looping.
      const seen = new Set<string>();
      let cur: typeof it | undefined = it;
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (!cur.fallback) break;
        cur = d.intents.find((x) => x.id === cur?.fallback);
      }
      if (cur && seen.has(cur.id) && cur.fallback) problems.push(`${iw}: fallback chain loops`);
      else if (cur && (cur.cost ?? 0) > 0) problems.push(`${iw}: fallback chain must end in an intent with cost 0`);
    }
    for (const id of d.opening ?? []) known(id, 'opening');
    const p = d.pattern;
    if (p.type === 'cycle') {
      if (!p.order.length) problems.push(`${w}: cycle pattern needs at least one intent`);
      p.order.forEach((id) => known(id, 'cycle pattern'));
    } else if (p.type === 'weighted') {
      const entries = Object.entries(p.weights);
      if (!entries.some(([, wt]) => wt > 0)) problems.push(`${w}: weighted pattern needs a positive weight`);
      entries.forEach(([id]) => known(id, 'weighted pattern'));
    } else if (p.type === 'custom') {
      if (!reg.intentPickers.has(p.picker)) problems.push(`${w}: unknown intent picker '${p.picker}'`);
    } else {
      problems.push(`${w}: unknown pattern type`);
    }
    for (const sid of Object.keys(d.statuses ?? {})) if (!reg.statuses.has(sid)) problems.push(`${w}: unknown starting status '${sid}'`);
    checkTriggers(d.triggers, w);
  }

  // Reward tables ----------------------------------------------------------
  for (const t of reg.rewardTables.values()) {
    const w = `reward table '${t.id}'`;
    if (t.stages && (t.picks !== undefined || t.entries)) problems.push(`${w}: use either 'stages' or the single-screen shorthand (picks/entries), not both`);
    const stages = t.stages ?? [{ picks: t.picks, entries: t.entries ?? [], allowSkip: t.allowSkip, fixed: false }];
    if (!stages.length) problems.push(`${w}: needs at least one stage`);
    stages.forEach((st, si) => {
      const sw = t.stages ? `${w}.stages[${si}]` : w;
      if (!st.fixed && (!int(st.picks) || (st.picks as number) < 1)) problems.push(`${sw}: picks must be an integer >= 1`);
      if (!st.entries.length) problems.push(`${sw}: needs entries`);
      st.entries.forEach((e, i) => {
        const ew = `${sw}.entries[${i}]`;
        if (!(e.weight > 0)) problems.push(`${ew}: weight must be > 0`);
        if (!reg.rewardKinds.has(e.kind)) problems.push(`${ew}: unknown reward kind '${e.kind}'`);
        const source = e.kind === 'card' ? reg.cards : e.kind === 'equipment' ? reg.equipment : undefined;
        for (const id of e.ids ?? []) if (source && !source.has(id)) problems.push(`${ew}: unknown ${e.kind} '${id}'`);
        for (const k of ['percentOfMax', 'percentOfLost'] as const) {
          const v = e[k];
          if (v !== undefined && !(typeof v === 'number' && v > 0 && v <= 1)) problems.push(`${ew}: ${k} must be a number in (0, 1]`);
        }
      });
    });
  }

  return problems;
}
