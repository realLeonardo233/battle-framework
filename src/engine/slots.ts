import type { EquipmentDef, EquipmentLoadout, Registry, Rules } from './types';

/**
 * Equipment zones.
 *
 * `rules.slots` is a list of zones; a name may repeat, so ['weapon', 'weapon'] is two weapon zones.
 * An item fills every zone it lists (`slots: ['weapon', 'weapon']` is a two-hander).
 * `def.subtype` + `rules.subtypeLimits` cap how many items of one kind may be worn at once
 * (the default allows one 'offhand', so a shield and a buckler cannot both be worn).
 */

function count(items: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of items) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
}

/** Problems with wearing exactly these items together (empty = fine). */
export function fitProblems(defs: EquipmentDef[], rules: Rules): string[] {
  const out: string[] = [];
  const cap = count(rules.slots);
  const used = count(defs.flatMap((d) => d.slots));
  for (const [slot, n] of used) {
    if (!cap.has(slot)) out.push(`unknown slot '${slot}'`);
    else if (n > cap.get(slot)!) out.push(`slot '${slot}' needs ${n} but there ${cap.get(slot) === 1 ? 'is only 1' : `are only ${cap.get(slot)}`} (${defs.filter((d) => d.slots.includes(slot)).map((d) => d.id).join(', ')})`);
  }
  const sub = count(defs.flatMap((d) => (d.subtype ? [d.subtype] : [])));
  for (const [t, n] of sub) {
    const limit = rules.subtypeLimits[t];
    if (limit !== undefined && n > limit) out.push(`at most ${limit} '${t}' item${limit === 1 ? '' : 's'} may be worn (${defs.filter((d) => d.subtype === t).map((d) => d.id).join(', ')})`);
  }
  return out;
}

/**
 * Every minimal set of worn items that could be discarded to make room for `def`, as lists of
 * def ids. [[]] means it fits as is; more than one entry means the player has a real choice.
 * Destroyed items still occupy their zone until replaced, so they count here.
 * Returns [] when `def` can never fit (a zone that does not exist, a two-hander in a one-weapon rule set).
 */
export function equipPlans(reg: Registry, rules: Rules, worn: EquipmentLoadout[], def: EquipmentDef): string[][] {
  const defs = worn.map((w) => reg.equipment.get(w.defId)).filter((d): d is EquipmentDef => !!d);
  const n = defs.length;
  const valid: number[] = []; // bitmasks of items to drop
  const bits = (m: number) => {
    let c = 0;
    for (; m; m &= m - 1) c++;
    return c;
  };
  const masks = Array.from({ length: 1 << n }, (_, i) => i).sort((a, b) => bits(a) - bits(b));
  for (const m of masks) {
    if (valid.some((v) => (v & m) === v)) continue; // a smaller valid set already covers it
    const keep = defs.filter((_, i) => !(m & (1 << i)));
    if (fitProblems([...keep, def], rules).length === 0) valid.push(m);
  }
  const seen = new Set<string>();
  const plans: string[][] = [];
  for (const m of valid) {
    const ids = defs.filter((_, i) => m & (1 << i)).map((d) => d.id); // in the order worn
    const key = [...ids].sort().join('|');
    if (!seen.has(key)) {
      seen.add(key);
      plans.push(ids);
    }
  }
  return plans;
}

/** `weapon`, `weapon x2`, with the subtype after: `weapon (offhand)`. */
export function slotLabel(def: EquipmentDef): string {
  const c = count(def.slots);
  const slots = [...c].map(([s, k]) => (k > 1 ? `${s} x${k}` : s)).join('+');
  return def.subtype ? `${slots} (${def.subtype})` : slots;
}
